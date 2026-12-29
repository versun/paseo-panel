# paseo-panel

**English** | [中文](README.zh-CN.md)

macOS and iOS style widget dashboard plugin for [Paseo](https://paseo.sh) where any coding agent can build, update, and monitor live HeroUI v3 widgets.

<p align="center">
  <img src="assets/panel-dashboard.png" alt="Paseo Panel bento dashboard with Weather, Market Pulse, Focus Timer, and Host Vitals HeroUI v3 widgets" width="49%" />
  <img src="assets/widget-settings.png" alt="Per-widget settings sheet with city search, presets, and layout and refresh controls" width="49%" />
</p>

## Install

Requires Paseo `>= 0.22.4` with daemon plugins enabled, Node.js `>= 22.18.0`, and `npm` available on the daemon host:

```bash
paseo plugin add git:versun/paseo-panel
```

## What's included

| Area | Capabilities |
| --- | --- |
| **Bento dashboard** | Four Apple-style tile sizes (`small`, `medium`, `large`, `wide`), multi-board tabs, drag-to-reorder and drag-to-resize editing, and automatic light/dark theme sync with Paseo. |
| **HeroUI v3 runtime** | Local TypeScript TSX transpilation and dynamic Tailwind v4 + `@heroui/styles` compilation rendered inside Paseo's isolated `HtmlFrame` across desktop, web, iOS, and Android with zero external CDN dependencies. |
| **Daemon data sources** | Zero-token background polling for `static`, `http`, `multi_http`, and `command` sources with `{{state.*}}` interpolation, per-widget refresh intervals, and configurable command execution toggle. |
| **Per-widget settings** | Dedicated widget settings sheet supporting both custom `export function Settings()` components and declarative `settingsSchema` fields, plus daemon-assisted city geocoding. |
| **Background alerts** | Declarative scalar and array-wildcard threshold rules (`gt`, `gte`, `lt`, `lte`, `eq`, `neq`, `abs_gt`, `abs_gte`, `contains`) with edge-triggered Paseo notifications and tap-to-focus widget highlighting. |
| **Agent tools & skill** | Attaches `panel_*` tools, concise prompt guidance, optional proactive monitoring suggestions, and a bundled single-source-of-truth Agent Skill (`skills/paseo-panel/SKILL.md`) with on-demand HeroUI v3.2.x docs via `panel_get_ui_guide`. |
| **Starter widgets** | Optional one-click starters for Weather (Open-Meteo), Market Pulse (CoinGecko + 24h alerts), Focus Timer, and Host Vitals (local system metrics + memory alert). |
| **Local storage** | Atomic JSON persistence under `$PASEO_HOME/plugin-data/paseo-panel/widgets.json`. |

See [OVERVIEW.md](OVERVIEW.md) for full details on setup, settings, data access, permissions, and limits.

## Development

```bash
npm install
npm run build:runtime
npm run check   # typecheck + architecture/manifest invariants + vitest suite
```

Layout:
- `index.server.ts` / `server/` — daemon service, TSX/Tailwind compiler, data fetcher, alert engine, notifications, and `panel_*` agent tools
- `index.client.tsx` / `client/` — cross-platform React Native host UI, web-only helper (`client/web.ts`), and i18n (`en` / `zh-CN`)
- `runtime/` — isolated HeroUI v3 browser board runtime and `@paseo-panel/ui` widget SDK
- `shared/` — Zod schemas, RPC/settings contracts, layout math, bridge protocol, and starter widget templates
- `skills/paseo-panel/SKILL.md` — single-source Agent Skill also served by `panel_get_ui_guide`
- `assets/` — plugin icon (`icon.png`) and localized screenshots (`en` and `zh-CN`)

## License

[MIT](LICENSE)
