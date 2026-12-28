import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isThemeDark } from "../client/themeBridge";
import {
  compileWidgetTsx,
  extractTailwindCandidates,
  TailwindCssCompiler,
} from "../server/compiler";
import { fetchWidgetDataSource, interpolateStateTemplate, searchLocations } from "../server/fetcher";
import { PanelService } from "../server/service";
import { PanelStorage } from "../server/storage";
import { buildUiGuide } from "../server/ui-guide";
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
