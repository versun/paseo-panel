import fs from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ROOT } from "./compiler";

export const PANEL_SYSTEM_PROMPT = `[paseo-panel]
Paseo Panel is installed: a macOS/iOS-style live widget dashboard where you can create, update, refresh, and remove desktop widgets for the user using the \`panel_*\` tools.

Core widget authoring rules:
- Every widget is a React TSX module with a \`export default function ...\` component.
- Allowed imports ONLY: \`react\`, \`@heroui/react\` (HeroUI v3.2.x), \`@paseo-panel/ui\`, and \`lucide-react\`.
- HeroUI v3 rules: NO \`HeroUIProvider\`; use compound components (\`Tabs.ListContainer\`, \`Tabs.List\`, \`Tabs.Tab\`, \`Tabs.Indicator\`, \`ProgressBar.Track\`, \`ProgressBar.Fill\`, \`Chip\`, \`Button\`, \`Separator\`, \`Skeleton\`, \`Switch\`, \`Slider\`, \`Table\`, \`Alert\`, \`Avatar\`, etc.).
- Use semantic HeroUI + Tailwind v4 tokens (\`text-foreground\`, \`text-muted\`, \`bg-surface-secondary\`, \`border-border\`, \`text-accent\`, \`tabular-nums\`) so widgets automatically adapt to Paseo's light and dark themes.
- The board already renders the outer macOS/iOS Card container and padding — render your widget's inner layout with \`className="flex h-full flex-col justify-between gap-2.5"\` rather than nesting a heavy outer Card.
- Use \`useWidget<TData, TState>()\` from \`@paseo-panel/ui\` to read \`data\`, persisted \`state\`, \`setState\`, \`size\` (\`"small" | "medium" | "large" | "wide"\`), \`refresh\`, \`isRefreshing\`, \`lastRefreshedAt\`, \`lastError\`, \`openSettings\`, \`searchLocation\`, \`openUrl\`, and \`notify\`.
- Give configurable widgets their own Settings page: export a named \`export function Settings() { ... }\` React component alongside the default export (using HeroUI \`Input\`, \`Switch\`, \`Button\`, \`useWidget()\`, and \`searchLocation\` for city pickers) and/or pass a declarative \`settingsSchema\` array to \`panel_create_widget\` / \`panel_update_widget\`.
- For live data (weather, stocks, crypto, GitHub, system metrics, etc.), DO NOT call \`fetch()\` inside the widget browser code (the frame is sandboxed). Instead, pass a daemon \`source\` (\`http\`, \`multi_http\`, or \`command\`) and \`refreshIntervalSeconds\` to \`panel_create_widget\` / \`panel_update_widget\`, or push JSON via \`panel_update_widget_data\`. HTTP URLs support \`{{state.key}}\` interpolation and automatically re-fetch when a referenced state key changes.
- Call \`panel_get_ui_guide\` before writing complex widgets or pass \`component\` (e.g. \`"tabs"\`, \`"table"\`, \`"meter"\`, \`"switch"\`, \`"progress-circle"\`) to inspect the exact installed HeroUI v3 component docs.`;

export async function buildUiGuide(component?: string): Promise<string> {
  const docsRoot = path.join(PLUGIN_ROOT, "node_modules", "@heroui", "react", "docs");

  if (component && component.trim()) {
    const slug = component
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "");
    const compPath = path.join(docsRoot, "components", `${slug}.md`);
    try {
      const md = await fs.readFile(compPath, "utf8");
      return md.length > 14000 ? `${md.slice(0, 14000)}\n\n... (truncated)` : md;
    } catch {
      const entries = await fs
        .readdir(path.join(docsRoot, "components"))
        .catch(() => [] as string[]);
      const available = entries
        .filter((f) => f.endsWith(".md"))
        .map((f) => f.replace(/\.md$/, ""))
        .sort()
        .join(", ");
      return `Component doc "${slug}" not found. Available HeroUI v3 component docs:\n${available}`;
    }
  }

  let llmsIndex = "";
  try {
    const raw = await fs.readFile(path.join(docsRoot, "llms.txt"), "utf8");
    llmsIndex = raw.slice(0, 5000);
  } catch {
    llmsIndex = "(HeroUI local docs index unavailable)";
  }

  return `# Paseo Panel — Unified HeroUI v3 Widget Guide

## 1. Available Imports
- \`react\`: React, useState, useEffect, useMemo, useCallback, useRef
- \`@heroui/react\`: Full HeroUI v3.2.x library (Button, Chip, Badge, Switch, Slider, Tabs, ProgressBar, ProgressCircle, Meter, Separator, Surface, Skeleton, Spinner, Alert, Avatar, Accordion, Table, ListBox, TagGroup, Checkbox, RadioGroup, TextField, Input, NumberField, Select, Popover, Tooltip, Dropdown, Link, Kbd, Card, Label, Description, Typography, cn, tv)
- \`@paseo-panel/ui\`:
  - \`useWidget<TData, TState>()\` -> \`{ id, title, description, icon, size, data, state, setState, refresh, isRefreshing, lastRefreshedAt, lastError, isDark, locale, openSettings, searchLocation, openUrl, notify }\`
  - \`WidgetHeader({ title, subtitle?, icon?, badge?, badgeColor?, trailing? })\`
  - \`WidgetMetric({ label, value, delta?, tone?, subtext? })\`
  - \`WidgetSparkline({ values, tone?, width?, height?, fill? })\`
  - \`WidgetBarChart({ items: { label, value }[], tone?, height? })\`
  - \`WidgetRow({ label, value, sublabel?, icon?, separator? })\`
  - \`WidgetEmpty({ icon?, title, description? })\`
  - \`WidgetIcon({ name, className? })\`
  - \`formatRelativeTime(iso)\`, \`formatNumber(n, digits?)\`, \`formatPercent(n, digits?)\`
- \`lucide-react\`: 150+ common icons (CloudSun, Sun, Cloud, CloudRain, Wind, Droplets, TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight, Timer, Clock, Cpu, Activity, GitPullRequest, Calendar, Bell, Check, Plus, Minus, Play, Pause, RotateCcw, Sparkles, etc.)

## 2. Widget Sizes (macOS / iOS Grid)
- \`"small"\`: 1×1 compact square (~186px tall) — 1 primary metric or timer
- \`"medium"\`: 2×1 horizontal card (~186px tall) — weather + 5-day strip, 2–3 rows
- \`"large"\`: 2×2 tall card (~386px tall) — stock watchlist with sparklines, tabs, or charts
- \`"wide"\`: 4×1 full-row banner (~186px tall) — multi-KPI strip or horizontal ticker

## 3. Data Sources & Per-Widget Settings (Daemon-side, zero CORS)
- \`{ kind: "static" }\`: interactive/local or agent-pushed via \`panel_update_widget_data\`
- \`{ kind: "http", url, method?, headers?, body?, format?: "json" | "text" }\`: supports \`{{state.key}}\` URL interpolation and automatically refreshes when a referenced state key updates!
- \`{ kind: "multi_http", requests: { a: { url: ... }, b: { url: ... } } }\`: fetches multiple endpoints in parallel into \`data.a\`, \`data.b\`
- \`{ kind: "command", command, cwd?, format?: "json" | "text" }\`: runs a local shell command on the daemon
- **Per-Widget Settings Page**: Every widget has a gear icon that opens its Settings page (with Refresh, Title, Size, Auto-refresh interval, and Board controls built in). To add widget-specific settings (e.g., Weather city search, stock symbols, thresholds):
  1. Export a named \`export function Settings()\` component in your TSX module (uses \`useWidget()\`, \`setState\`, \`refresh\`, and \`searchLocation(query)\` for daemon-backed geocoding), AND/OR
  2. Pass \`settingsSchema\` (\`text\`, \`number\`, \`boolean\`, \`select\` fields) to \`panel_create_widget\` / \`panel_update_widget\`.

## 4. Stock Monitor Recipe (multi_http + HeroUI Tabs & Sparkline)
\`\`\`tsx
import React from "react";
import { Chip, Separator, Skeleton } from "@heroui/react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useWidget, WidgetHeader, WidgetSparkline } from "@paseo-panel/ui";

export default function StockWatchlist() {
  const { data } = useWidget<Record<string, any>>();
  const entries = data ? Object.entries(data) : [];
  if (!entries.length) return <Skeleton className="h-full w-full rounded-xl" />;

  return (
    <div className="flex h-full flex-col gap-2">
      <WidgetHeader title="Watchlist" subtitle="US Equities" icon="TrendingUp" />
      <div className="flex flex-1 flex-col justify-between">
        {entries.map(([sym, payload], idx) => {
          const meta = payload?.chart?.result?.[0]?.meta;
          const closes: number[] = (payload?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter((n: unknown) => typeof n === "number");
          const price = Number(meta?.regularMarketPrice ?? closes.at(-1) ?? 0);
          const prev = Number(meta?.chartPreviousClose ?? price);
          const pct = prev ? ((price - prev) / prev) * 100 : 0;
          const up = pct >= 0;
          return (
            <React.Fragment key={sym}>
              {idx > 0 ? <Separator /> : null}
              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-sm font-semibold text-foreground">{sym}</span>
                <WidgetSparkline values={closes.slice(-20)} tone={up ? "success" : "danger"} width={64} height={22} />
                <div className="flex items-center gap-1.5 tabular-nums">
                  <span className="text-sm font-semibold text-foreground">\${price.toFixed(2)}</span>
                  <Chip size="sm" variant="soft" color={up ? "success" : "danger"} className="h-5 px-1.5 text-[11px]">
                    {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                    {up ? "+" : ""}{pct.toFixed(2)}%
                  </Chip>
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
\`\`\`

## 5. HeroUI v3 Installed Docs Index (pass \`component\` arg to read any page)
${llmsIndex}
`;
}
