---
name: paseo-panel
description: Create, update, refresh, and manage live macOS/iOS-style dashboard widgets on Paseo Panel using HeroUI v3, @paseo-panel/ui, daemon data sources (http/multi_http/command), per-widget settings, and background threshold alert notifications. Also defines when to proactively offer creating a live monitoring widget when the user tracks metrics, markets, weather, PRs/CI, services, or countdowns.
---

# Paseo Panel — Widget Authoring & Monitoring Guide

Paseo Panel is a macOS/iOS-style live widget dashboard inside Paseo. Widgets are React TSX modules compiled locally by the Paseo daemon, rendered with HeroUI v3 + Tailwind CSS v4, powered by zero-token daemon data sources (`http`, `multi_http`, `command`, or `static`), and capable of sending native Paseo background alert notifications.

## 1. When to Use Paseo Panel & Proactive Monitoring Policy

### Tool Boundaries
- **Use `paseo-panel`** for persistent, glanceable live monitors, trackers, countdowns, and threshold alerts that belong on the user's dashboard (zero-token daemon polling, automatic light/dark sync, tap-to-focus notifications).
- **Do NOT use Panel** for one-off chat charts/tables (use inline UI or markdown) or scheduled AI reasoning / multi-step event workflows (use Paseo Automations / schedules).

### When to Proactively Offer a Widget
When the user shows recurring or ongoing interest in something live or trackable during normal conversation, **answer their primary request first**, then optionally append **one brief, low-friction sentence** offering to create a Paseo Panel widget (mentioning auto-refresh and background alert notifications when relevant):
- **Live market / external data**: checking stocks, ETFs, crypto, FX rates, weather, air quality, package/flight/price tracking, or saying "keep an eye on / watch / alert me when...".
- **Ongoing engineering & ops status**: repeatedly checking PR reviews, CI builds, deployments, service health/latency, server CPU/memory/disk, queues, or GitHub releases/issues.
- **Personal trackers & goals**: release/deadline countdowns, timers, habit/progress counters, or daily KPIs.

### Strict Guardrails
- **Ask first — never auto-create**: NEVER call `panel_create_widget` unless the user explicitly asks or confirms your offer.
- **Avoid spam**: Do NOT suggest widgets for one-off factual lookups, routine coding/debugging, or when a matching widget already exists (check with `panel_list_widgets` if unsure).
- **Respect declines**: If the user declines or ignores a suggestion, do not offer again in the same conversation.

## 2. Standard Authoring Workflow

1. Call `panel_list_widgets` first when updating or checking for duplicate monitors.
2. Call `panel_get_ui_guide` (and pass `component`, e.g. `"tabs"`, `"table"`, `"meter"`, `"progress-circle"`, `"switch"`) whenever you need exact installed HeroUI v3.2.x props.
3. Call `panel_create_widget` or `panel_update_widget` with:
   - Appropriate bento `size` (`small` | `medium` | `large` | `wide`)
   - Daemon `source` + sensible `refreshIntervalSeconds`
   - Initial `state` + per-widget settings (`export function Settings()` and/or `settingsSchema`) when the user might tune symbols, city, URL, or thresholds
   - Declarative `alerts` rules when the user cares about threshold notifications
4. Verify the tool output has no `lastError` or compile error; if an external API fails or returns unexpected shape, inspect and fix it immediately.

## 3. Core Widget Authoring Rules & Allowed Imports

- Every widget is a React TSX module exporting `export default function ...`.
- **Allowed imports ONLY**:
  - `react`: `React`, `useState`, `useEffect`, `useMemo`, `useCallback`, `useRef`
  - `@heroui/react` (HeroUI v3.2.x): `Button`, `Chip`, `Badge`, `Switch`, `Slider`, `Tabs`, `ProgressBar`, `ProgressCircle`, `Meter`, `Separator`, `Surface`, `Skeleton`, `Spinner`, `Alert`, `Avatar`, `Accordion`, `Table`, `ListBox`, `TagGroup`, `Checkbox`, `RadioGroup`, `TextField`, `Input`, `NumberField`, `Select`, `Popover`, `Tooltip`, `Dropdown`, `Link`, `Kbd`, `Card`, `Label`, `Description`, `Typography`, `cn`, `tv`
  - `@paseo-panel/ui`:
    - `useWidget<TData, TState>()` -> `{ id, title, description, icon, size, data, state, setState, refresh, isRefreshing, lastRefreshedAt, lastError, isDark, locale, openSettings, searchLocation, openUrl, notify }`
      - `notify(message, variant?, options?: { title?, key? })` sends a native Paseo notification (tapping it opens Panel, switches to the widget's board, and highlights the widget).
    - `WidgetHeader({ title, subtitle?, icon?, badge?, badgeColor?, trailing? })`
    - `WidgetMetric({ label, value, delta?, tone?, subtext? })`
    - `WidgetSparkline({ values, tone?, width?, height?, fill? })`
    - `WidgetBarChart({ items: { label, value }[], tone?, height? })`
    - `WidgetRow({ label, value, sublabel?, icon?, separator? })`
    - `WidgetEmpty({ icon?, title, description? })`
    - `WidgetIcon({ name, className? })`
    - `formatRelativeTime(iso)`, `formatNumber(n, digits?)`, `formatPercent(n, digits?)`
  - `lucide-react`: 150+ icons (`CloudSun`, `Sun`, `Cloud`, `CloudRain`, `Wind`, `Droplets`, `TrendingUp`, `TrendingDown`, `ArrowUpRight`, `ArrowDownRight`, `Timer`, `Clock`, `Cpu`, `Activity`, `GitPullRequest`, `Calendar`, `Bell`, `Check`, `Plus`, `Minus`, `Play`, `Pause`, `RotateCcw`, `Sparkles`, etc.)
- **HeroUI v3 rules**:
  - NO `HeroUIProvider` and NO HeroUI v2 legacy props (like `isBordered` or `isIconOnly` without checking docs via `panel_get_ui_guide({ component })`).
  - Use v3 compound components (`Tabs.ListContainer`, `Tabs.List`, `Tabs.Tab`, `Tabs.Indicator`, `ProgressBar.Track`, `ProgressBar.Fill`, etc.).
- **Styling & Theme rules**:
  - Use semantic HeroUI + Tailwind v4 tokens (`text-foreground`, `text-muted`, `bg-surface-secondary`, `border-border`, `text-accent`, `text-success`, `text-warning`, `text-danger`, `tabular-nums`) so widgets automatically adapt to Paseo's light and dark themes.
  - The board already renders the outer macOS/iOS Card container and padding — render your widget's inner layout with `className="flex h-full flex-col justify-between gap-2.5"` rather than nesting a heavy outer Card.
  - **NEVER construct dynamic Tailwind utility classes via string interpolation** (e.g. `` `bg-${color}-500` ``); Tailwind candidates are extracted statically from source literals. Always use explicit literal branches like `up ? "text-success" : "text-danger"`.
  - Always handle loading (`!data` -> `<Skeleton ... />`), empty states (`<WidgetEmpty ... />`), and `lastError` gracefully.

## 4. Bento Grid Sizes

- `"small"`: 1x1 compact square (~186px tall) — 1 primary KPI, status badge, or timer
- `"medium"`: 2x1 horizontal card (~186px tall) — weather + forecast strip, 2–3 rows, or health summary
- `"large"`: 2x2 tall card (~386px tall) — watchlist with sparklines, tabs, bar charts, or multi-item lists
- `"wide"`: 4x1 full-row banner (~186px tall) — multi-KPI strip or horizontal ticker

## 5. Daemon Data Sources (Zero CORS, Zero Tokens)

**NEVER call `fetch()` inside widget browser TSX** — widgets run inside a sandboxed `HtmlFrame`. Always configure a daemon-side `source` (or push data via `panel_update_widget_data`):
- `{ kind: "static" }`: interactive/local state or agent-pushed via `panel_update_widget_data`.
- `{ kind: "http", url, method?, headers?, body?, format?: "json" | "text", timeoutMs? }`: fetches a URL on the daemon. Supports `{{state.key}}` interpolation (URI-encoded in URLs) and automatically refreshes whenever a referenced state key changes.
- `{ kind: "multi_http", requests: { a: { url: ... }, b: { url: ... } } }`: fetches multiple endpoints in parallel into `data.a`, `data.b`.
- `{ kind: "command", command, cwd?, format?: "json" | "text", timeoutMs? }`: runs a local shell command on the daemon (respects the plugin's "Allow Command Data Sources" setting).

Recommended `refreshIntervalSeconds`:
- Host vitals / active build / local command: `30`–`60`
- Markets / crypto / PRs / service health: `60`–`300`
- Weather / slow feeds: `900`–`1800`
- Static trackers / countdowns / manual: `0`

## 6. Per-Widget Settings Page

Every widget automatically gets a Settings sheet (gear icon) with Refresh, Title, Size, Auto-refresh interval, and Board controls. For widget-specific options (symbols, city, API target, alert thresholds):
1. Export a named `export function Settings()` component alongside `export default` using HeroUI `Input`, `Switch`, `Button`, `useWidget()` (`state`, `setState`, `refresh`, `searchLocation`), AND/OR
2. Pass a declarative `settingsSchema` array (`text`, `number`, `boolean`, `select` fields) to `panel_create_widget` / `panel_update_widget`.

## 7. Background Daemon Alert Rules (`alerts`)

Attach an optional `alerts` array to `panel_create_widget` / `panel_update_widget` so the daemon evaluates thresholds on every background refresh — even when the Panel UI is closed. Alerts are **edge-triggered per item** (fire on entering breach, re-arm after recovery, persisted across restarts) and send native Paseo notifications that open and focus the widget on tap.

Rule fields:
- `id`: unique rule ID within the widget
- `path`: dot path for scalars (e.g. `"memUsedPct"`, `"metrics.latencyMs"`) or wildcard array path (e.g. `"[*].price_change_percentage_24h"`)
- `itemKeyField`: stable key per array item when using `[*]` (e.g. `"id"` or `"symbol"`)
- `op`: `"gt" | "gte" | "lt" | "lte" | "eq" | "neq" | "abs_gt" | "abs_gte" | "contains"`
- `value` / `valueStateKey`: static threshold or dynamic threshold bound to `widget.state[valueStateKey]`
- `enabled` / `enabledStateKey`: static boolean or toggle bound to `widget.state[enabledStateKey]`
- `title`, `body`, `key?`: template strings supporting `{{value}}`, `{{threshold}}`, `{{item.*}}`, `{{state.*}}`, plus filters `|upper`, `|lower`, `|fixed2`, `|signed2`

Example:
```json
[
  {
    "id": "mem-high",
    "path": "memUsedPct",
    "op": "gte",
    "value": 90,
    "valueStateKey": "memAlertPct",
    "enabledStateKey": "memAlertEnabled",
    "title": "Host Vitals Alert",
    "body": "Memory usage reached {{value}}% (threshold {{threshold}}%)"
  }
]
```

## 8. Recipes

### A. Stock / Market Watchlist (`multi_http` + HeroUI Chip + Sparkline)
```tsx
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
          const closes: number[] = (
            payload?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []
          ).filter((n: unknown) => typeof n === "number");
          const price = Number(meta?.regularMarketPrice ?? closes.at(-1) ?? 0);
          const prev = Number(meta?.chartPreviousClose ?? price);
          const pct = prev ? ((price - prev) / prev) * 100 : 0;
          const up = pct >= 0;
          return (
            <React.Fragment key={sym}>
              {idx > 0 ? <Separator /> : null}
              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-sm font-semibold text-foreground">{sym}</span>
                <WidgetSparkline
                  values={closes.slice(-20)}
                  tone={up ? "success" : "danger"}
                  width={64}
                  height={22}
                />
                <div className="flex items-center gap-1.5 tabular-nums">
                  <span className="text-sm font-semibold text-foreground">
                    ${price.toFixed(2)}
                  </span>
                  <Chip
                    size="sm"
                    variant="soft"
                    color={up ? "success" : "danger"}
                    className="h-5 px-1.5 text-[11px]"
                  >
                    {up ? (
                      <ArrowUpRight className="size-3" />
                    ) : (
                      <ArrowDownRight className="size-3" />
                    )}
                    {up ? "+" : ""}
                    {pct.toFixed(2)}%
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
```

### B. Service / PR / Local Command Monitor (`command` + `alerts` + `settingsSchema`)
- `source`: `{ kind: "command", command: "gh pr list --json number,title,statusCheckRollup --limit 5", cwd: "/path/to/repo", format: "json" }` (or a `curl`/`node -e` health probe returning `{ ok, latencyMs, checkedAt }`)
- `refreshIntervalSeconds`: `60`
- `settingsSchema`: let the user configure `maxLatencyMs` (`number`) and `alertEnabled` (`boolean`)
- `alerts`: `{ id: "slow", path: "latencyMs", op: "gte", value: 500, valueStateKey: "maxLatencyMs", enabledStateKey: "alertEnabled", title: "API Latency Alert", body: "Latency hit {{value}}ms (limit {{threshold}}ms)" }`

### C. Countdown / Interactive Tracker (`static` + persisted `state`)
- `source`: `{ kind: "static" }`, `refreshIntervalSeconds`: `0`
- Store target date / counts in `state` via `setState` so values survive reloads and sync across clients; expose editable fields via `settingsSchema` or `export function Settings()`.
