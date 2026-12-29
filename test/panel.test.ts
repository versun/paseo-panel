import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  PluginNotifications,
  PluginNotificationSendInput,
  PluginServerContext,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { isThemeDark } from "../client/themeBridge";
import { installPanelAgentHook } from "../server/agent-tools";
import {
  compileWidgetTsx,
  extractTailwindCandidates,
  TailwindCssCompiler,
} from "../server/compiler";
import { fetchWidgetDataSource, interpolateStateTemplate, searchLocations } from "../server/fetcher";
import { evaluateWidgetAlerts, readDataPath } from "../server/notifications";
import { PanelService } from "../server/service";
import { PanelStorage } from "../server/storage";
import {
  buildPanelSystemPrompt,
  buildUiGuide,
  loadPanelSkillBody,
  PANEL_SKILL_PATH,
  stripFrontmatter,
} from "../server/ui-guide";
import { FrameToHostMessageSchema } from "../shared/bridge";
import { computeResizePreview, getWidgetGridSpan, PANEL_GRID_AUTO_FLOW } from "../shared/layout";
import { sendNotificationRpc } from "../shared/rpc";
import { DEFAULT_PANEL_SETTINGS, PanelSettingsSchema } from "../shared/settings";
import { findUpgradeableStarter, getStarterWidget, STARTER_WIDGETS } from "../shared/starters";

const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paseo-panel-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("compileWidgetTsx & TailwindCssCompiler", () => {
  it("compiles a valid HeroUI v3 TSX widget and extracts Tailwind candidates", async () => {
    const code = `
      import React from "react";
      import { Card, Chip } from "@heroui/react";
      import { CloudSun } from "lucide-react";
      import { useWidget } from "@paseo-panel/ui";

      export default function WeatherMini() {
        const { data } = useWidget<{ temp?: number }>();
        return (
          <div className="flex h-full items-center justify-between text-emerald-500">
            <CloudSun className="size-5" />
            <Chip color="success">{data?.temp ?? 22}°</Chip>
          </div>
        );
      }
    `;
    const result = await compileWidgetTsx(code);
    expect(result.compiledCode).toContain("@heroui/react");
    expect(result.compiledCode).toContain("@paseo-panel/ui");
    expect(result.candidates).toContain("text-emerald-500");
    expect(result.candidates).toContain("justify-between");
  });

  it("compiles all 4 built-in starter widgets cleanly with Settings exports", async () => {
    for (const starter of STARTER_WIDGETS) {
      const compiled = await compileWidgetTsx(starter.code);
      expect(compiled.compiledCode.length).toBeGreaterThan(50);
      expect(compiled.compiledCode).toContain("exports.Settings");
    }
  });

  it("rejects unsupported module imports", async () => {
    const bad = `
      import axios from "axios";
      export default function Bad() { return <div>{String(axios)}</div>; }
    `;
    await expect(compileWidgetTsx(bad)).rejects.toThrow(/Unsupported import\(s\): axios/);
  });

  it("rejects missing default export", async () => {
    const bad = `export function NamedOnly() { return <div>hi</div>; }`;
    await expect(compileWidgetTsx(bad)).rejects.toThrow(/default export/i);
  });

  it("compiles dynamic Tailwind v4 + @heroui/styles CSS", async () => {
    const tw = new TailwindCssCompiler();
    const css = await tw.buildCss(["bg-surface", "text-foreground", "text-emerald-500", "rounded-[22px]"]);
    expect(css).toContain(".bg-surface");
    expect(css).toContain(".text-emerald-500");
    expect(css).toContain(".card");
  });
});

describe("fetcher & template interpolation", () => {
  it("interpolates {{state.*}} values with optional URI encoding", () => {
    const out = interpolateStateTemplate(
      "https://api.example.com/weather?city={{state.city}}&lat={{state.coords.lat}}",
      { city: "San Francisco", coords: { lat: 37.77 } },
      true,
    );
    expect(out).toBe("https://api.example.com/weather?city=San%20Francisco&lat=37.77");
  });

  it("executes command data source and respects allowCommands flag", async () => {
    const res = await fetchWidgetDataSource(
      {
        kind: "command",
        command: `node -e 'console.log(JSON.stringify({ ok: true, count: 42 }))'`,
        format: "json",
        timeoutMs: 5000,
      },
      { allowCommands: true },
    );
    expect(res.changed).toBe(true);
    expect(res.data).toEqual({ ok: true, count: 42 });

    await expect(
      fetchWidgetDataSource(
        {
          kind: "command",
          command: "echo hi",
          format: "text",
          timeoutMs: 5000,
        },
        { allowCommands: false },
      ),
    ).rejects.toThrow(/disabled/i);
  });
});

describe("PanelService lifecycle, persistence & HTML document builder", () => {
  it("persists widgets atomically, tracks revisions, and renders a self-contained HTML board", async () => {
    const dir = await makeTempDir();
    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();

    const initialRev = service.getSnapshot().codeRevision;
    const created = await service.createWidget({
      title: "KPI Counter",
      size: "small",
      icon: "Activity",
      code: `
        import React from "react";
        import { Chip } from "@heroui/react";
        import { useWidget } from "@paseo-panel/ui";
        export default function Kpi() {
          const { data } = useWidget<{ count?: number }>();
          return <div className="p-2 text-amber-400"><Chip>{data?.count ?? 0}</Chip></div>;
        }
      `,
      data: { count: 7 },
    });

    expect(created.id).toBe("kpi-counter");
    const afterCreate = service.getSnapshot();
    expect(afterCreate.codeRevision).toBe(initialRev + 1);
    expect(afterCreate.widgets).toHaveLength(1);

    // Data update bumps dataRevision without bumping codeRevision
    await service.updateWidgetData(created.id, { count: 99 });
    const afterData = service.getSnapshot();
    expect(afterData.codeRevision).toBe(afterCreate.codeRevision);
    expect(afterData.dataRevision).toBe(afterCreate.dataRevision + 1);
    expect((afterData.widgets[0].data as { count: number }).count).toBe(99);

    // Resize & state update preserve codeRevision
    await service.resizeWidget(created.id, "large");
    await service.setWidgetState(created.id, { pinned: true });
    expect(service.getSnapshot().codeRevision).toBe(afterCreate.codeRevision);
    expect(service.getWidget(created.id)?.size).toBe("large");
    expect(service.getWidget(created.id)?.state).toEqual({ pinned: true });

    // Build HTML board document
    const doc = await service.getBoardDocument();
    expect(doc.html).toContain("window.__PASEO_PANEL_WIDGETS__");
    expect(doc.html).toContain('"kpi-counter"');
    expect(doc.html).toContain(".text-amber-400");
    expect(doc.html).toContain(".card");
    expect(doc.html).not.toContain("eval(");

    service.dispose();

    // Reload from disk with fresh service instance
    const reloaded = new PanelService({ storage: new PanelStorage(dir) });
    await reloaded.init();
    expect(reloaded.listWidgets()).toHaveLength(1);
    expect(reloaded.getWidget("kpi-counter")?.size).toBe("large");
    expect((reloaded.getWidget("kpi-counter")?.data as { count: number }).count).toBe(99);
    reloaded.dispose();
  });

  it("updates widget meta & settingsSchema without bumping codeRevision and upgrades legacy v1 weather starter", async () => {
    const dir = await makeTempDir();
    const now = new Date().toISOString();
    // Seed a legacy v1 weather widget (hardcoded Tokyo, no Settings export)
    await fs.writeFile(
      path.join(dir, "widgets.json"),
      JSON.stringify({
        version: 1,
        widgets: [
          {
            id: "weather-now",
            title: "Weather",
            icon: "CloudSun",
            board: "main",
            size: "small",
            order: 2,
            code: `export default function WeatherWidget() { return null; }`,
            compiledCode: "",
            compiledCss: "",
            source: {
              kind: "http",
              url: "https://api.open-meteo.com/v1/forecast?latitude=35.6762&longitude=139.6503&current=temperature_2m",
              method: "GET",
              format: "json",
              timeoutMs: 10000,
            },
            refreshIntervalSeconds: 900,
            state: { unit: "F" },
            lastRefreshedAt: null,
            lastError: null,
            compileError: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
      "utf8",
    );

    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();

    // Legacy starter should be upgraded with Settings export and templated lat/lon while preserving user size/unit
    const upgraded = service.getWidget("weather-now");
    expect(upgraded).not.toBeNull();
    expect(upgraded?.code).toContain("export function Settings()");
    expect(upgraded?.size).toBe("small");
    expect(upgraded?.order).toBe(2);
    expect(upgraded?.state.unit).toBe("F");
    expect(upgraded?.state.city).toBe("Tokyo");
    expect(upgraded?.state.latitude).toBe(35.6762);
    expect(upgraded?.source.kind === "http" && upgraded.source.url).toContain("{{state.latitude}}");

    const revBeforeMeta = service.getSnapshot().codeRevision;
    const ok = await service.updateWidgetMeta({
      id: "weather-now",
      title: "Shanghai Weather",
      board: "work",
      size: "wide",
      refreshIntervalSeconds: 300,
    });
    expect(ok).toBe(true);
    expect(service.getSnapshot().codeRevision).toBe(revBeforeMeta);
    const afterMeta = service.getWidget("weather-now");
    expect(afterMeta?.title).toBe("Shanghai Weather");
    expect(afterMeta?.board).toBe("work");
    expect(afterMeta?.size).toBe("wide");
    expect(afterMeta?.refreshIntervalSeconds).toBe(300);

    // Create a widget with declarative settingsSchema
    const withSchema = await service.createWidget({
      title: "Custom Sensor",
      code: `export default function Sensor() { return null; }`,
      settingsSchema: [
        { key: "city", label: "City", type: "text", placeholder: "Shanghai" },
        { key: "alertThreshold", label: "Alert Threshold", type: "number", min: 0, max: 100, unit: "%" },
        { key: "compact", label: "Compact Mode", type: "boolean" },
        {
          key: "mode",
          label: "Mode",
          type: "select",
          options: [
            { label: "Auto", value: "auto" },
            { label: "Manual", value: "manual" },
          ],
        },
      ],
      state: { city: "Shanghai", alertThreshold: 80, compact: false, mode: "auto" },
    });
    expect(withSchema.settingsSchema).toHaveLength(4);
    const live = service.getSnapshot().widgets.find((w) => w.id === withSchema.id);
    expect(live?.settingsSchema).toHaveLength(4);

    service.dispose();
  });

  it("geocodes cities with graceful fallback", async () => {
    const controller = new AbortController();
    controller.abort(); // Force fallback path for deterministic offline test
    const hits = await searchLocations("上海", "zh-CN", controller.signal);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].name).toBe("Shanghai");
    expect(hits[0].latitude).toBeCloseTo(31.23, 1);
  });
});

describe("buildUiGuide & theme detection", () => {
  it("loads local HeroUI v3 component docs on demand", async () => {
    const overview = await buildUiGuide();
    expect(overview).toContain("@heroui/react");
    expect(overview).toContain("useWidget");

    const tabsDoc = await buildUiGuide("tabs");
    expect(tabsDoc).toContain("# Tabs");
    expect(tabsDoc).toContain("Tabs.ListContainer");
  });

  it("detects dark and light Paseo themes accurately", () => {
    const makeTheme = (surface0: string, foreground: string) =>
      ({
        colors: {
          surface0,
          surface1: surface0,
          surface2: surface0,
          border: "#333",
          foreground,
          foregroundMuted: "#888",
          accent: "#3b82f6",
          accentForeground: "#fff",
          statusSuccess: "#22c55e",
          statusWarning: "#f59e0b",
          statusDanger: "#ef4444",
        },
      }) as const;

    expect(isThemeDark(makeTheme("#111113", "#fafafa"))).toBe(true);
    expect(isThemeDark(makeTheme("#f8f9fa", "#18181b"))).toBe(false);
    expect(isThemeDark(makeTheme("oklch(12% 0.005 285)", "#fff"))).toBe(true);
    expect(isThemeDark(makeTheme("oklch(0.97 0 0)", "#111"))).toBe(false);
  });

  it("extracts Tailwind arbitrary values cleanly", () => {
    const tokens = extractTailwindCandidates(`className="rounded-[24px] bg-surface-secondary/70 md:col-span-4"`);
    expect(tokens).toEqual(
      expect.arrayContaining(["rounded-[24px]", "bg-surface-secondary/70", "md:col-span-4"]),
    );
  });

  it("extracts Tailwind classes from single-line and multi-line template literals with ternaries", () => {
    const src = `
      const a = <Icon className={\`size-3.5 \${isRefreshing ? "animate-spin text-emerald-500" : "text-rose-500"}\`} />;
      const b = <Card className={\`relative flex rounded-[22px]
        \${isDragging ? "border-accent ring-2" : "border-border/80"}\`} />;
    `;
    const tokens = extractTailwindCandidates(src);
    expect(tokens).toEqual(
      expect.arrayContaining([
        "size-3.5",
        "animate-spin",
        "text-emerald-500",
        "text-rose-500",
        "relative",
        "rounded-[22px]",
        "border-accent",
        "ring-2",
        "border-border/80",
      ]),
    );
  });
});

describe("PanelService concurrency, auto-refresh & retry backoff regressions", () => {
  it("preserves both widgets when created concurrently with async data sources", async () => {
    const dir = await makeTempDir();
    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();

    const [w1, w2] = await Promise.all([
      service.createWidget({
        id: "concurrent-a",
        title: "Concurrent A",
        code: `export default function A() { return null; }`,
        source: {
          kind: "command",
          command: `node -e 'setTimeout(() => console.log(JSON.stringify({ v: 1 })), 60)'`,
          format: "json",
          timeoutMs: 5000,
        },
      }),
      service.createWidget({
        id: "concurrent-b",
        title: "Concurrent B",
        code: `export default function B() { return null; }`,
        source: {
          kind: "command",
          command: `node -e 'setTimeout(() => console.log(JSON.stringify({ v: 2 })), 30)'`,
          format: "json",
          timeoutMs: 5000,
        },
      }),
    ]);

    expect(service.listWidgets().map((w) => w.id).sort()).toEqual(["concurrent-a", "concurrent-b"]);
    expect(w1.order).not.toBe(w2.order);
    expect(service.getWidget("concurrent-a")?.data).toEqual({ v: 1 });
    expect(service.getWidget("concurrent-b")?.data).toEqual({ v: 2 });
    service.dispose();
  });

  it("auto-refreshes HTTP source when updateWidget changes a referenced {{state.*}} key", async () => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ city: url.searchParams.get("city") }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    const dir = await makeTempDir();
    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();

    try {
      const created = await service.createWidget({
        id: "city-weather",
        title: "City Weather",
        code: `export default function W() { return null; }`,
        state: { city: "Tokyo" },
        source: {
          kind: "http",
          url: `http://127.0.0.1:${port}/weather?city={{state.city}}`,
          method: "GET",
          format: "json",
          timeoutMs: 5000,
        },
      });
      expect(created.data).toEqual({ city: "Tokyo" });

      const updated = await service.updateWidget({
        id: "city-weather",
        state: { city: "Shanghai" },
      });
      expect(updated.data).toEqual({ city: "Shanghai" });
    } finally {
      service.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("respects refreshIntervalSeconds after an initial fetch failure instead of hammering every 10s", async () => {
    vi.useFakeTimers();
    try {
      let hits = 0;
      const server = http.createServer((_req, res) => {
        hits += 1;
        res.writeHead(500);
        res.end("boom");
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;

      const dir = await makeTempDir();
      const service = new PanelService({ storage: new PanelStorage(dir) });
      await service.init();

      try {
        // Real fetch runs during createWidget; temporarily avoid fake-timer deadlock on socket I/O
        vi.useRealTimers();
        const created = await service.createWidget({
          id: "failing-http",
          title: "Failing HTTP",
          code: `export default function F() { return null; }`,
          refreshIntervalSeconds: 300,
          source: {
            kind: "http",
            url: `http://127.0.0.1:${port}/fail`,
            method: "GET",
            format: "json",
            timeoutMs: 5000,
          },
        });
        expect(created.lastRefreshedAt).toBeNull();
        expect(created.lastError).toContain("500");
        expect(hits).toBe(1);

        // Advance past several 10s poll ticks (< 300s): should NOT retry yet
        service.dispose();
        const service2 = new PanelService({ storage: new PanelStorage(dir) });
        await service2.init();
        // Trigger one failing refresh to record lastRefreshAttemptAt
        await service2.refreshWidget("failing-http");
        expect(hits).toBe(2);

        // Manually invoke private poll behavior indirectly via fake timers on a fresh timer
        vi.useFakeTimers();
        (service2 as unknown as { pollTimer: ReturnType<typeof setInterval> | null }).pollTimer &&
          clearInterval((service2 as unknown as { pollTimer: ReturnType<typeof setInterval> }).pollTimer);
        (service2 as unknown as { pollTimer: ReturnType<typeof setInterval> | null }).pollTimer = null;
        (service2 as unknown as { startRefreshLoop(): void }).startRefreshLoop();

        await vi.advanceTimersByTimeAsync(60_000);
        expect(hits).toBe(2);
        service2.dispose();
      } finally {
        vi.useRealTimers();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("installStarter reports addedIds separately from already-installed starters", async () => {
    const dir = await makeTempDir();
    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();

    try {
      const first = await service.installStarter({ templateId: "pomodoro" });
      expect(first.installedIds).toEqual(["focus-timer"]);
      expect(first.addedIds).toEqual(["focus-timer"]);

      const second = await service.installStarter({ templateId: "pomodoro" });
      expect(second.installedIds).toEqual(["focus-timer"]);
      expect(second.addedIds).toEqual([]);
    } finally {
      service.dispose();
    }
  });

  it("host-vitals starter reports GiB memory and upgrades legacy os.freemem() command", async () => {
    const starter = getStarterWidget("system");
    expect(starter).toBeDefined();
    const res = await fetchWidgetDataSource(starter!.source, { allowCommands: true });
    expect(res.changed).toBe(true);
    const data = res.data as {
      memTotalGb: number;
      memUsedGb: number;
      memUsedPct: number;
    };
    const expectedTotalGiB = Number((os.totalmem() / 1024 ** 3).toFixed(1));
    expect(data.memTotalGb).toBe(expectedTotalGiB);
    expect(data.memUsedPct).toBeGreaterThanOrEqual(0);
    expect(data.memUsedPct).toBeLessThanOrEqual(100);

    const now = new Date().toISOString();
    const legacyRecord = {
      id: "host-vitals",
      title: "Host Vitals",
      board: "main",
      size: "small" as const,
      order: 0,
      code: starter!.code,
      compiledCode: "",
      compiledCss: "",
      source: {
        kind: "command" as const,
        command:
          'node -e \'const os=require("os");const total=os.totalmem();const free=os.freemem();console.log(JSON.stringify({memTotalGb:Number((total/1e9).toFixed(1))}))\'',
        format: "json" as const,
        timeoutMs: 5000,
      },
      refreshIntervalSeconds: 30,
      state: {},
      lastRefreshedAt: null,
      lastError: null,
      compileError: null,
      createdAt: now,
      updatedAt: now,
    };
    expect(findUpgradeableStarter(legacyRecord)?.id).toBe("host-vitals");
    expect(findUpgradeableStarter({ ...legacyRecord, source: starter!.source })).toBeUndefined();
  });
});

describe("mouse drag-to-resize position stability", () => {
  it("anchors resize preview to the widget's top-left corner across all target sizes and clamps viewport overflow", () => {
    const tileRect = { left: 268, top: 280, width: 239.5, height: 186 };
    const base = {
      tileRect,
      gridWidth: 1000,
      viewportWidth: 1100,
      gridCols: 4,
      rowHeight: 186,
      gridGap: 14,
    };

    const small = computeResizePreview({ ...base, clientX: tileRect.left + 210, clientY: tileRect.top + 170 });
    expect(small.previewSize).toBe("small");
    expect(small.originLeft).toBe(tileRect.left);
    expect(small.originTop).toBe(tileRect.top);

    const medium = computeResizePreview({ ...base, clientX: tileRect.left + 480, clientY: tileRect.top + 180 });
    expect(medium.previewSize).toBe("medium");
    expect(medium.originLeft).toBe(tileRect.left);
    expect(medium.originTop).toBe(tileRect.top);
    expect(medium.snappedWidth).toBeCloseTo(493, 0);
    expect(medium.snappedHeight).toBe(186);

    const large = computeResizePreview({ ...base, clientX: tileRect.left + 480, clientY: tileRect.top + 380 });
    expect(large.previewSize).toBe("large");
    expect(large.originLeft).toBe(tileRect.left);
    expect(large.originTop).toBe(tileRect.top);
    expect(large.snappedHeight).toBe(186 * 2 + 14);

    // Wide preview from column 2 clamps visual width inside the viewport instead of clipping off-screen
    const wide = computeResizePreview({ ...base, clientX: tileRect.left + 950, clientY: tileRect.top + 180 });
    expect(wide.previewSize).toBe("wide");
    expect(wide.originLeft).toBe(tileRect.left);
    expect(wide.originTop).toBe(tileRect.top);
    expect(wide.originLeft + wide.currentWidth).toBeLessThanOrEqual(base.viewportWidth - 8);
    expect(wide.originLeft + wide.snappedWidth).toBeLessThanOrEqual(base.viewportWidth - 8);

    expect(getWidgetGridSpan("wide", 2)).toEqual({ cols: 2, rows: 1 });
    expect(getWidgetGridSpan("wide", 4)).toEqual({ cols: 4, rows: 1 });
    expect(PANEL_GRID_AUTO_FLOW).toBe("row");
  });

  it("keeps grid tiles locked during mouse resize and avoids dense auto-flow reordering in runtime/board.tsx", async () => {
    const boardSource = await fs.readFile(path.resolve("runtime", "board.tsx"), "utf8");
    // Must not swap a tile's grid span live during drag-to-resize
    expect(boardSource).not.toContain("isResizing ? resizeVisual.previewSize : widget.size");
    // Must not use CSS grid dense backfilling that pulls later widgets ahead on resize
    expect(boardSource).not.toMatch(/gridAutoFlow:\s*["']dense["']/);
    expect(boardSource).toContain("gridAutoFlow: PANEL_GRID_AUTO_FLOW");
    // Must guard drag/resize mutual exclusion and re-anchor overlay on scroll
    expect(boardSource).toContain("activeInteractionRef");
    expect(boardSource).toContain('window.addEventListener("scroll", onScroll');
  });
});

describe("Paseo notifications & declarative daemon alert rules", () => {
  it("dispatches notifications with screen/widget open target, respects global switch, and handles all Paseo statuses", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const responses: Array<Awaited<ReturnType<PluginNotifications["send"]>>> = [
      { status: "sent", notificationId: "notif-1" },
      { status: "suppressed", reason: "focused" },
      { status: "deduplicated" },
      { status: "rate_limited" },
      { status: "sent", notificationId: "notif-2" },
    ];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return responses.shift() ?? { status: "sent", notificationId: "notif-fallback" };
      },
    };

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();

    try {
      const widget = await service.createWidget({
        id: "focus-demo",
        title: "Focus Timer",
        board: "work",
        code: `export default function F() { return null; }`,
      });

      const r1 = await service.sendNotification({
        widgetId: widget.id,
        body: "Focus session complete!",
        variant: "success",
        key: "focus:1",
      });
      expect(r1).toEqual({ status: "sent", notificationId: "notif-1" });
      expect(sentInputs[0]).toMatchObject({
        title: "Focus Timer",
        body: "Focus session complete!",
        key: "focus:1",
        open: {
          type: "screen",
          screenId: "panel",
          params: { widgetId: "focus-demo", board: "work" },
        },
        data: {
          kind: "widget",
          widgetId: "focus-demo",
          board: "work",
          variant: "success",
        },
      });

      const r2 = await service.sendNotification({ body: "suppressed case" });
      expect(r2).toEqual({ status: "suppressed", reason: "focused" });
      const r3 = await service.sendNotification({ body: "dedup case" });
      expect(r3).toEqual({ status: "deduplicated" });
      const r4 = await service.sendNotification({ body: "rate limited case" });
      expect(r4).toEqual({ status: "rate_limited" });

      // Test notification targets the first widget on the panel with a unique focusNonce
      const testRes = await service.sendTestNotification({
        title: "Panel Test",
        body: "Hello from settings",
      });
      expect(testRes).toEqual({ status: "sent", notificationId: "notif-2" });
      expect(sentInputs[4]?.open).toEqual({
        type: "screen",
        screenId: "panel",
        params: {
          widgetId: "focus-demo",
          board: "work",
          focusNonce: expect.any(String),
        },
      });
      const firstOpen = sentInputs[0]?.open;
      const testOpen = sentInputs[4]?.open;
      if (firstOpen?.type === "screen" && testOpen?.type === "screen") {
        expect(firstOpen.params?.focusNonce).toBeTruthy();
        expect(testOpen.params?.focusNonce).toBeTruthy();
        expect(testOpen.params?.focusNonce).not.toBe(firstOpen.params?.focusNonce);
      }

      // Global disable switch silently blocks all notifications without invoking Paseo
      service.applySettings({
        ...service.getSettings(),
        enableNotifications: false,
      });
      const disabledRes = await service.sendNotification({
        widgetId: widget.id,
        body: "Should not send",
      });
      expect(disabledRes).toEqual({ status: "disabled" });
      const disabledTestRes = await service.sendTestNotification();
      expect(disabledTestRes).toEqual({ status: "disabled" });
      expect(sentInputs).toHaveLength(5);
    } finally {
      service.dispose();
    }
  });

  it("evaluates scalar alerts with state-bound enable/threshold and persists edge-trigger state across restarts", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return { status: "sent", notificationId: `n-${sentInputs.length}` };
      },
    };

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();

    await service.createWidget({
      id: "vitals-alert",
      title: "Host Vitals",
      code: `export default function V() { return null; }`,
      state: { memAlertEnabled: false, memAlertPct: 90 },
      alerts: [
        {
          id: "memory-high",
          path: "memUsedPct",
          op: "gte",
          value: 90,
          valueStateKey: "memAlertPct",
          enabled: true,
          enabledStateKey: "memAlertEnabled",
          title: "Host Vitals · High Memory",
          body: "Memory {{value}}% >= {{threshold}}%",
        },
      ],
      data: { memUsedPct: 95 },
    });

    // Alert disabled by state -> no notification
    expect(sentInputs).toHaveLength(0);

    // Enable alert via state -> immediately breaches and fires once
    await service.setWidgetState("vitals-alert", { memAlertEnabled: true, memAlertPct: 90 });
    await new Promise((r) => setTimeout(r, 10));
    expect(sentInputs).toHaveLength(1);
    expect(sentInputs[0]?.body).toBe("Memory 95% >= 90%");

    // Repeated breach does not re-fire
    await service.updateWidgetData("vitals-alert", { memUsedPct: 97 });
    expect(sentInputs).toHaveLength(1);

    service.dispose();

    // Reload daemon service from disk: persisted alertStates prevents duplicate alert on restart
    const reloaded = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await reloaded.init();
    try {
      await reloaded.updateWidgetData("vitals-alert", { memUsedPct: 96 });
      expect(sentInputs).toHaveLength(1);

      // Drops below threshold -> re-arms without sending
      await reloaded.updateWidgetData("vitals-alert", { memUsedPct: 72 });
      expect(sentInputs).toHaveLength(1);

      // Breaches again -> fires second alert
      await reloaded.updateWidgetData("vitals-alert", { memUsedPct: 91 });
      expect(sentInputs).toHaveLength(2);
      expect(sentInputs[1]?.body).toBe("Memory 91% >= 90%");
    } finally {
      reloaded.dispose();
    }
  });

  it("tracks per-item independent edge triggering for array wildcard alerts (Market Pulse pattern)", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return { status: "sent", notificationId: `n-${sentInputs.length}` };
      },
    };

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();

    try {
      const marketStarter = getStarterWidget("stocks")!;
      await service.createWidget({
        id: "market-test",
        title: marketStarter.title,
        code: marketStarter.code,
        alerts: marketStarter.alerts,
        state: { ...marketStarter.initialState, alertEnabled: true, alertThresholdPct: 5 },
        data: [
          { id: "bitcoin", symbol: "btc", name: "Bitcoin", price_change_percentage_24h: 6.42 },
          { id: "ethereum", symbol: "eth", name: "Ethereum", price_change_percentage_24h: 1.2 },
        ],
      });

      // Only BTC exceeded ±5%
      expect(sentInputs).toHaveLength(1);
      expect(sentInputs[0]?.title).toBe("Market Pulse · BTC");
      expect(sentInputs[0]?.body).toContain("+6.42%");
      expect(sentInputs[0]?.key).toBe("market-pulse:bitcoin:24h");

      // Next refresh: BTC still >5%, ETH drops -5.8% -> only ETH fires
      await service.updateWidgetData("market-test", [
        { id: "bitcoin", symbol: "btc", name: "Bitcoin", price_change_percentage_24h: 7.1 },
        { id: "ethereum", symbol: "eth", name: "Ethereum", price_change_percentage_24h: -5.8 },
      ]);
      expect(sentInputs).toHaveLength(2);
      expect(sentInputs[1]?.title).toBe("Market Pulse · ETH");
      expect(sentInputs[1]?.body).toContain("-5.80%");

      // BTC cools down below 5%, ETH stays <-5% -> no alerts
      await service.updateWidgetData("market-test", [
        { id: "bitcoin", symbol: "btc", name: "Bitcoin", price_change_percentage_24h: 2.0 },
        { id: "ethereum", symbol: "eth", name: "Ethereum", price_change_percentage_24h: -6.1 },
      ]);
      expect(sentInputs).toHaveLength(2);

      // BTC spikes again -> BTC re-fires independently while ETH stays armed
      await service.updateWidgetData("market-test", [
        { id: "bitcoin", symbol: "btc", name: "Bitcoin", price_change_percentage_24h: 5.5 },
        { id: "ethereum", symbol: "eth", name: "Ethereum", price_change_percentage_24h: -6.3 },
      ]);
      expect(sentInputs).toHaveLength(3);
      expect(sentInputs[2]?.title).toBe("Market Pulse · BTC");
    } finally {
      service.dispose();
    }
  });

  it("auto-upgrades unmodified v2 market-pulse and host-vitals starters with alerts while preserving user state", async () => {
    const dir = await makeTempDir();
    const now = new Date().toISOString();
    await fs.writeFile(
      path.join(dir, "widgets.json"),
      JSON.stringify({
        version: 1,
        widgets: [
          {
            id: "market-pulse",
            title: "Market Pulse",
            icon: "TrendingUp",
            board: "main",
            size: "large",
            order: 0,
            code: `export default function MarketPulseWidget() { return null; }\nconst POPULAR_COINS = [];\nexport function Settings() { return <div>Refresh Quotes</div>; }`,
            compiledCode: "",
            compiledCss: "",
            source: getStarterWidget("stocks")!.source,
            refreshIntervalSeconds: 120,
            state: { currency: "cny", coins: "bitcoin,solana" },
            lastRefreshedAt: null,
            lastError: null,
            compileError: null,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "host-vitals",
            title: "Host Vitals",
            icon: "Cpu",
            board: "main",
            size: "small",
            order: 1,
            code: `export default function HostVitalsWidget() { return null; }\nexport function Settings() { return <div>Show Uptime Badge Sample Now</div>; }`,
            compiledCode: "",
            compiledCss: "",
            source: getStarterWidget("system")!.source,
            refreshIntervalSeconds: 30,
            state: { showHost: false, showUptime: true },
            lastRefreshedAt: null,
            lastError: null,
            compileError: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
      "utf8",
    );

    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();
    try {
      const market = service.getWidget("market-pulse");
      expect(market?.alerts).toHaveLength(1);
      expect(market?.state).toMatchObject({
        currency: "cny",
        coins: "bitcoin,solana",
        alertEnabled: false,
        alertThresholdPct: 5,
      });
      expect(market?.code).toContain("alertThresholdPct");
      expect(findUpgradeableStarter(market!)).toBeUndefined();

      const vitals = service.getWidget("host-vitals");
      expect(vitals?.alerts).toHaveLength(1);
      expect(vitals?.state).toMatchObject({
        showHost: false,
        showUptime: true,
        memAlertEnabled: false,
        memAlertPct: 90,
      });
      expect(vitals?.code).toContain("memAlertPct");
      expect(findUpgradeableStarter(vitals!)).toBeUndefined();
    } finally {
      service.dispose();
    }
  });

  it("removes in-app useToast from PanelWorkspace and PanelSettingsScreen", async () => {
    const workspaceSrc = await fs.readFile(path.resolve("client", "PanelWorkspace.tsx"), "utf8");
    const settingsSrc = await fs.readFile(path.resolve("client", "PanelSettingsScreen.tsx"), "utf8");
    expect(workspaceSrc).not.toContain("useToast");
    expect(settingsSrc).not.toContain("useToast");
  });

  it("ignores undefined values in neq/eq operators and blocks prototype property traversal in readDataPath", () => {
    expect(readDataPath({ a: 1 }, "toString")).toBeUndefined();
    expect(readDataPath({ a: 1 }, "constructor")).toBeUndefined();
    expect(readDataPath({ a: 1 }, "__proto__")).toBeUndefined();
    expect(readDataPath({ a: { b: 42 } }, "a.b")).toBe(42);

    const now = new Date().toISOString();
    const res = evaluateWidgetAlerts({
      id: "status-check",
      title: "Status",
      board: "main",
      size: "small",
      order: 0,
      code: "export default function S() { return null; }",
      compiledCode: "",
      compiledCss: "",
      source: { kind: "static" },
      alerts: [
        {
          id: "status-not-ok",
          path: "status",
          op: "neq",
          value: "ok",
          enabled: true,
          title: "Down",
          body: "Status changed to {{value}}",
        },
        {
          id: "proto-check",
          path: "constructor",
          op: "neq",
          value: "x",
          enabled: true,
          title: "Proto",
          body: "Proto",
        },
      ],
      refreshIntervalSeconds: 0,
      data: { other: "value" },
      state: {},
      lastRefreshedAt: null,
      lastError: null,
      compileError: null,
      createdAt: now,
      updatedAt: now,
    });
    expect(res.triggered).toHaveLength(0);
    expect(res.nextAlertStates).toEqual({});
  });

  it("does not arm new alert transitions while global notifications are disabled, and fires once re-enabled", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return { status: "sent", notificationId: `n-${sentInputs.length}` };
      },
    };

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();

    try {
      service.applySettings({
        ...service.getSettings(),
        enableNotifications: false,
      });

      await service.createWidget({
        id: "disabled-alert-test",
        title: "Mem",
        code: "export default function M() { return null; }",
        alerts: [
          {
            id: "mem-high",
            path: "memUsedPct",
            op: "gte",
            value: 90,
            enabled: true,
            title: "High Mem",
            body: "{{value}}%",
          },
        ],
        data: { memUsedPct: 95 },
      });

      expect(sentInputs).toHaveLength(0);
      expect(service.getWidget("disabled-alert-test")?.alertStates).toBeUndefined();

      // Re-enable notifications: next breached update must fire instead of being silently swallowed
      service.applySettings({
        ...service.getSettings(),
        enableNotifications: true,
      });
      await service.updateWidgetData("disabled-alert-test", { memUsedPct: 96 });
      expect(sentInputs).toHaveLength(1);
      expect(sentInputs[0]?.body).toBe("96%");

      // Disabling notifications while already armed still allows recovery to disarm
      service.applySettings({
        ...service.getSettings(),
        enableNotifications: false,
      });
      await service.updateWidgetData("disabled-alert-test", { memUsedPct: 60 });
      expect(service.getWidget("disabled-alert-test")?.alertStates).toEqual({});
    } finally {
      service.dispose();
    }
  });

  it("preserves existing custom alerts when auto-upgrading unmodified v2 starters", async () => {
    const dir = await makeTempDir();
    const now = new Date().toISOString();
    const customAlerts = [
      {
        id: "custom-mem-rule",
        path: "memUsedPct",
        op: "gte" as const,
        value: 75,
        enabled: true,
        title: "Custom Alert",
        body: "Custom {{value}}%",
      },
    ];
    await fs.writeFile(
      path.join(dir, "widgets.json"),
      JSON.stringify({
        version: 1,
        widgets: [
          {
            id: "host-vitals",
            title: "Host Vitals",
            icon: "Cpu",
            board: "main",
            size: "small",
            order: 0,
            code: `export default function HostVitalsWidget() { return null; }\nexport function Settings() { return <div>Show Uptime Badge Sample Now</div>; }`,
            compiledCode: "",
            compiledCss: "",
            source: getStarterWidget("system")!.source,
            alerts: customAlerts,
            refreshIntervalSeconds: 30,
            state: { showHost: true, showUptime: true },
            lastRefreshedAt: null,
            lastError: null,
            compileError: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
      "utf8",
    );

    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();
    try {
      const vitals = service.getWidget("host-vitals");
      expect(vitals?.alerts).toEqual(customAlerts);
    } finally {
      service.dispose();
    }
  });

  it("accepts long/empty optional notification RPC inputs cleanly and clamps them on dispatch", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return { status: "sent", notificationId: "n-clamp" };
      },
    };

    const longBody = "E".repeat(900);
    const parsed = sendNotificationRpc.input.safeParse({
      title: "",
      body: longBody,
      key: "",
      variant: "error",
    });
    expect(parsed.success).toBe(true);

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();
    try {
      const res = await service.sendNotification({
        title: "   ",
        body: longBody,
        key: "   ",
        variant: "error",
      });
      expect(res).toEqual({ status: "sent", notificationId: "n-clamp" });
      expect(sentInputs[0]?.title).toBe("Panel");
      expect(sentInputs[0]?.body.length).toBe(500);
      expect(sentInputs[0]?.key).toBeUndefined();
    } finally {
      service.dispose();
    }
  });

  it("falls back to widget.board when sendNotification receives an empty or whitespace board", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return { status: "sent", notificationId: `n-board-${sentInputs.length}` };
      },
    };

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();
    try {
      const widget = await service.createWidget({
        id: "board-fallback",
        title: "Board Fallback",
        board: "work",
        code: `export default function B() { return null; }`,
      });

      await service.sendNotification({
        widgetId: widget.id,
        board: "",
        body: "Empty board",
      });
      await service.sendNotification({
        widgetId: widget.id,
        board: "   ",
        body: "Whitespace board",
      });
      await service.sendNotification({
        widgetId: widget.id,
        board: "  ops  ",
        body: "Explicit board",
      });

      expect(sentInputs).toHaveLength(3);
      expect(sentInputs[0]?.open).toMatchObject({
        type: "screen",
        screenId: "panel",
        params: { widgetId: "board-fallback", board: "work" },
      });
      expect(sentInputs[0]?.data).toMatchObject({ board: "work" });
      expect(sentInputs[1]?.open).toMatchObject({
        type: "screen",
        screenId: "panel",
        params: { widgetId: "board-fallback", board: "work" },
      });
      expect(sentInputs[1]?.data).toMatchObject({ board: "work" });
      expect(sentInputs[2]?.open).toMatchObject({
        type: "screen",
        screenId: "panel",
        params: { widgetId: "board-fallback", board: "ops" },
      });
      expect(sentInputs[2]?.data).toMatchObject({ board: "ops" });
    } finally {
      service.dispose();
    }
  });

  it("normalizes widgetId in sendNotification for padded and whitespace-only inputs", async () => {
    const sentInputs: PluginNotificationSendInput[] = [];
    const mockNotifications: PluginNotifications = {
      async send(input) {
        sentInputs.push(input);
        return { status: "sent", notificationId: `n-widget-id-${sentInputs.length}` };
      },
    };

    const dir = await makeTempDir();
    const service = new PanelService({
      storage: new PanelStorage(dir),
      notifications: mockNotifications,
    });
    await service.init();
    try {
      const widget = await service.createWidget({
        id: "trimmed-widget",
        title: "Trimmed Widget",
        board: "ops",
        code: `export default function T() { return null; }`,
      });

      await service.sendNotification({
        widgetId: `  ${widget.id}  `,
        body: "Padded widgetId",
      });
      await service.sendNotification({
        widgetId: "   ",
        body: "Whitespace-only widgetId",
      });

      expect(sentInputs).toHaveLength(2);
      expect(sentInputs[0]).toMatchObject({
        title: "Trimmed Widget",
        body: "Padded widgetId",
        open: {
          type: "screen",
          screenId: "panel",
          params: { widgetId: "trimmed-widget", board: "ops" },
        },
        data: {
          kind: "widget",
          widgetId: "trimmed-widget",
          board: "ops",
        },
      });
      expect(sentInputs[1]).toMatchObject({
        title: "Panel",
        body: "Whitespace-only widgetId",
        open: {
          type: "screen",
          screenId: "panel",
        },
        data: {
          kind: "host",
        },
      });
      expect(sentInputs[1]?.data?.widgetId).toBeUndefined();
      if (sentInputs[1]?.open?.type === "screen") {
        expect(sentInputs[1].open.params).toBeUndefined();
      }
    } finally {
      service.dispose();
    }
  });

  it("guards client settings error precedence, focus cache race, inline error fallback, and starter NaN thresholds", async () => {
    const workspaceSrc = await fs.readFile(path.resolve("client", "PanelWorkspace.tsx"), "utf8");
    const settingsSrc = await fs.readFile(path.resolve("client", "PanelSettingsScreen.tsx"), "utf8");
    const startersSrc = await fs.readFile(path.resolve("shared", "starters.ts"), "utf8");

    expect(workspaceSrc).toContain("normalizeOptionalText");
    expect(workspaceSrc).toContain("snapshotQuery.isFetching");
    expect(workspaceSrc).toContain("documentQuery.isPlaceholderData");
    expect(workspaceSrc).toContain("setInlineError");
    expect(workspaceSrc).toContain("inlineErrorSeqRef");
    expect(workspaceSrc).toContain("clearInlineError");
    expect(workspaceSrc).toContain("inlineErrorSeqRef.current === seq");

    expect(settingsSrc).not.toContain("setSaveErrorText(settings.saveError");
    expect(settingsSrc).toContain("settings.saveError");
    expect(settingsSrc).toContain("testAttemptSeqRef");
    expect(settingsSrc).toContain("useEffect");
    expect(settingsSrc).toContain("notificationsEnabledRef.current = notificationsEnabled");
    expect(settingsSrc).toMatch(/onMutate\(\)\s*\{\s*const seq = \+\+testAttemptSeqRef\.current;\s*setTestResult\(null\);\s*setTestErrorText\(null\);/);
    expect(settingsSrc).toContain("error={values.enableNotifications ? testErrorText : null}");

    expect(startersSrc).toContain("Number.isFinite(rawThreshold)");
    expect(startersSrc).toContain("Number.isFinite(rawMemAlertPct)");
    expect(startersSrc).toMatch(
      /commitThreshold\s*=\s*\(\)\s*=>\s*\{\s*const trimmed = thresholdDraft\.trim\(\);\s*const parsed = trimmed \? Number\(trimmed\) : NaN;/,
    );
    expect(startersSrc).toMatch(
      /commitMemThreshold\s*=\s*\(\)\s*=>\s*\{\s*const trimmed = memDraft\.trim\(\);\s*const parsed = trimmed \? Number\(trimmed\) : NaN;/,
    );
  });
});

describe("single-source Agent Skill, slim prompt & proactive suggestions", () => {
  it("keeps skills/paseo-panel/SKILL.md valid and in sync with buildUiGuide()", async () => {
    const rawSkill = await fs.readFile(PANEL_SKILL_PATH, "utf8");
    expect(rawSkill).toMatch(/^---\r?\nname: paseo-panel\r?\ndescription: .+/);

    const expectedBody = stripFrontmatter(rawSkill);
    expect(expectedBody).toContain("# Paseo Panel — Widget Authoring & Monitoring Guide");
    expect(expectedBody).toContain("Ask first — never auto-create");
    expect(await loadPanelSkillBody()).toBe(expectedBody);

    const fullGuide = await buildUiGuide();
    expect(fullGuide.startsWith(expectedBody)).toBe(true);
    expect(fullGuide).toContain("## 9. HeroUI v3 Installed Docs Index");
  });

  it("defaults proactiveSuggestions to true and toggles prompt sections cleanly", () => {
    expect(DEFAULT_PANEL_SETTINGS.proactiveSuggestions).toBe(true);
    expect(PanelSettingsSchema.parse({}).proactiveSuggestions).toBe(true);

    const withProactive = buildPanelSystemPrompt({ proactiveSuggestions: true });
    const withoutProactive = buildPanelSystemPrompt({ proactiveSuggestions: false });

    expect(withProactive).toContain("[paseo-panel]");
    expect(withProactive).toContain("panel_get_ui_guide");
    expect(withProactive).toContain("Proactive monitoring suggestions:");
    expect(withProactive).toContain("NEVER call `panel_create_widget` unsolicited");

    expect(withoutProactive).toContain("[paseo-panel]");
    expect(withoutProactive).toContain("panel_get_ui_guide");
    expect(withoutProactive).not.toContain("Proactive monitoring suggestions:");
    expect(withoutProactive.length).toBeLessThan(1200);
    expect(withProactive.length).toBeLessThan(2000);
  });

  it("wires proactiveSuggestions in agent.open.before and suppresses it when tools are unavailable", async () => {
    const dir = await makeTempDir();
    const service = new PanelService({ storage: new PanelStorage(dir) });
    await service.init();

    type OpenBeforeHandler = (payload: {
      request: PluginSessionOpenRequest;
    }) => Promise<PluginSessionOpenRequest | undefined>;
    let capturedHandler: OpenBeforeHandler | null = null;
    const fakeServer = {
      addHook(name: string, handler: OpenBeforeHandler) {
        if (name === "agent.open.before") {
          capturedHandler = handler;
        }
        return () => {};
      },
    } as unknown as PluginServerContext;

    installPanelAgentHook(fakeServer, service, Promise.resolve());
    expect(capturedHandler).not.toBeNull();

    const makeRequest = (overrides?: Partial<PluginSessionOpenRequest>): PluginSessionOpenRequest => ({
      agentId: "agent-1",
      workspaceId: "ws-1",
      provider: "claude",
      cwd: dir,
      reason: "create",
      purpose: "interactive",
      title: null,
      background: false,
      labels: {},
      metadata: {},
      capabilities: {
        tools: true,
        disabledTools: [],
        appendSystemPrompt: true,
        mcpServers: true,
      },
      appendSystemPrompt: [],
      tools: [],
      env: {},
      mcpServers: {},
      ...overrides,
    });

    try {
      // 1. Default: tools + slim prompt + proactive suggestions
      const resDefault = await capturedHandler!({ request: makeRequest() });
      expect(resDefault?.tools.length).toBe(8);
      expect(resDefault?.appendSystemPrompt?.[0]).toContain("Proactive monitoring suggestions:");

      // 2. proactiveSuggestions disabled: still injects base prompt & tools, omits proactive section
      service.applySettings({ ...DEFAULT_PANEL_SETTINGS, proactiveSuggestions: false });
      const resQuiet = await capturedHandler!({ request: makeRequest() });
      expect(resQuiet?.tools.length).toBe(8);
      expect(resQuiet?.appendSystemPrompt?.[0]).toContain("[paseo-panel]");
      expect(resQuiet?.appendSystemPrompt?.[0]).not.toContain("Proactive monitoring suggestions:");

      // 3. Tools disabled in settings: suppresses proactive suggestions even if proactiveSuggestions=true
      service.applySettings({
        ...DEFAULT_PANEL_SETTINGS,
        enableAgentTools: false,
        proactiveSuggestions: true,
      });
      const resNoTools = await capturedHandler!({ request: makeRequest() });
      expect(resNoTools?.tools).toHaveLength(0);
      expect(resNoTools?.appendSystemPrompt?.[0]).not.toContain("Proactive monitoring suggestions:");

      // 4. Provider lacks tools capability: suppresses proactive suggestions
      service.applySettings({ ...DEFAULT_PANEL_SETTINGS });
      const resProviderNoTools = await capturedHandler!({
        request: makeRequest({
          capabilities: {
            tools: false,
            disabledTools: [],
            appendSystemPrompt: true,
            mcpServers: false,
          },
        }),
      });
      expect(resProviderNoTools?.tools).toHaveLength(0);
      expect(resProviderNoTools?.appendSystemPrompt?.[0]).not.toContain(
        "Proactive monitoring suggestions:",
      );

      // 5. Background agents are untouched
      const resBg = await capturedHandler!({ request: makeRequest({ background: true }) });
      expect(resBg).toBeUndefined();
    } finally {
      service.dispose();
    }
  });
});

describe("panel settings button bridge", () => {
  it("accepts open_settings frame message", () => {
    const parsed = FrameToHostMessageSchema.safeParse({ type: "open_settings" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ type: "open_settings" });
    }
  });
});
