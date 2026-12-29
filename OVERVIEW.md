# Paseo Panel

Paseo Panel adds a macOS and iOS style widget dashboard to Paseo where any coding agent can create, update, refresh, and manage live desktop widgets built with a unified HeroUI v3 component system.

Widgets support four bento grid sizes (`small`, `medium`, `large`, and `wide`), drag-to-reorder and drag-to-resize layout editing, multiple boards, per-widget settings pages, persisted interactive state, background threshold alerts, and automatic light/dark theme synchronization with Paseo.

## How it works

Widgets are React TSX modules authored with `@heroui/react`, `@paseo-panel/ui`, `lucide-react`, and Tailwind CSS v4. When an agent creates or updates a widget, the Paseo daemon transpiles the TSX with TypeScript, compiles only the referenced Tailwind v4 and `@heroui/styles` CSS locally, persists the widget record, and renders the board inside Paseo's isolated `HtmlFrame` on desktop, web, iOS, and Android.

During plugin installation, the declared build commands install locked production dependencies from `package-lock.json` (`npm ci --omit=dev --ignore-scripts`) and bundle the local browser runtime (`runtime/`) into `server/assets/runtime-bundle.json` with esbuild. No external CDN connections are used to render the widget UI runtime.

All widget definitions, compiled outputs, cached data snapshots, alert states, and interactive UI state are persisted atomically to `$PASEO_HOME/plugin-data/paseo-panel/widgets.json` on the daemon host.

## Setup

- **Requirements:** Paseo `>= 0.22.4` with daemon plugins enabled, Node.js `>= 22.18.0`, and `npm` available on the daemon host PATH for the initial build step. Works across Paseo desktop, web, iOS, and Android clients.
- **No core API keys required:** The dashboard runtime and built-in starter widgets require no API keys. Individual HTTP widgets can be configured with custom headers or endpoints as needed.
- **Starter widgets (optional):** From an empty board or the Starters picker, you can add sample widgets for Weather, Market Pulse, Focus Timer, and Host Vitals.

## Capabilities, settings, and data access

- **Surfaces and shortcuts:** Adds a full-page Panel screen, sidebar entry, workspace and Explorer panel tab, Command Center actions, top-bar settings modal, and the `/panel` slash command.
- **Agent integration:** Attaches `panel_*` tools (`panel_list_widgets`, `panel_get_widget`, `panel_create_widget`, `panel_update_widget`, `panel_update_widget_data`, `panel_refresh_widget`, `panel_delete_widget`, and `panel_get_ui_guide`) plus concise system prompt guidance and optional proactive monitoring suggestions to interactive agent sessions. Ships a single-source-of-truth Agent Skill (`skills/paseo-panel/SKILL.md`) that also backs `panel_get_ui_guide` along with local HeroUI v3 component docs.
- **Data sources and background alerts:** Supports `static`, `http`, `multi_http`, and `command` daemon-side data sources with configurable polling intervals, `{{state.*}}` URL/header/body interpolation, and edge-triggered background alert rules delivered via Paseo native notifications (tapping a notification focuses and highlights the target widget).
- **Host settings:** Under **Settings > Plugins > Panel** (or the Panel top-bar settings icon), you can independently toggle Paseo notifications (with a Test Notification action), agent tools, agent prompt guidance, proactive monitoring suggestions, command data sources, and the default refresh interval.
- **Where data goes:**
  - **Agent providers:** When agent tools or prompt guidance are enabled, the injected panel instructions and any `panel_*` tool inputs and outputs (including widget TSX code, state, and cached data snapshots) are sent to the active agent's configured AI provider, like any other Paseo agent tool.
  - **Network requests:** Daemon-side `http` and `multi_http` widgets send requests to their configured HTTP/HTTPS URLs. The optional Weather starter and city search query Open-Meteo (`api.open-meteo.com` and `geocoding-api.open-meteo.com`, falling back to a built-in city list when offline), and the optional Market Pulse starter queries CoinGecko (`api.coingecko.com`).
  - **Local commands:** `command` data sources (such as the optional Host Vitals starter) execute shell commands on the daemon host via `/bin/sh -c` (macOS/Linux) or `cmd.exe /c` (Windows) under the daemon user's OS permissions, with a configurable timeout (default 10 seconds, max 30 seconds) and a 2 MB output cap. Disable **Allow Command Data Sources** in settings to block all command widgets.
- **Permissions and limits:**
  - Panel RPCs, live subscriptions, and host settings require Owner-level `daemon.manage` permission.
  - Background polling and alert evaluation run only while the Paseo daemon is online.
  - Widget TSX imports are restricted to `react`, `@heroui/react`, `@paseo-panel/ui`, and `lucide-react`; widgets render inside Paseo's isolated `HtmlFrame` and fetch live data through daemon sources rather than browser `fetch()`.
