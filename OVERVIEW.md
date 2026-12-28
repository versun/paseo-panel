# Paseo Panel

Paseo Panel adds a macOS and iOS style widget dashboard to Paseo where any coding agent can create, update, refresh, and manage live desktop widgets built with a unified HeroUI v3 component system.

## How it works

Widgets are React TSX modules authored with `@heroui/react`, `@paseo-panel/ui`, `lucide-react`, and Tailwind CSS v4. When an agent creates or updates a widget, the Paseo daemon compiles the TSX and Tailwind utilities locally, persists the widget to the daemon data directory, and renders the full widget grid inside Paseo's isolated `HtmlFrame` on desktop, web, iOS, and Android.

Widgets support four Apple-style bento grid sizes (`small`, `medium`, `large`, `wide`), multiple boards, persisted interactive widget state, and automatic light/dark theme synchronization with Paseo.

## Setup

Requires Paseo `>=0.22.4` and plugins enabled on the target daemon. No external API keys or CDN connections are required for the UI runtime. Individual widgets that use HTTP or command data sources run those requests on the daemon machine.

## Capabilities, settings, and data

- Adds a Panel screen, sidebar entry, workspace and Explorer panel tab, Command Center actions, and the `/panel` slash command.
- Attaches `panel_*` tools (`panel_list_widgets`, `panel_get_widget`, `panel_create_widget`, `panel_update_widget`, `panel_update_widget_data`, `panel_refresh_widget`, `panel_delete_widget`, and `panel_get_ui_guide`) and HeroUI widget instructions to interactive agent sessions when enabled in Settings.
- Supports `static`, `http`, `multi_http`, and `command` daemon-side data sources with configurable refresh intervals and `{{state.*}}` URL interpolation.
- Stores widget definitions, cached data snapshots, and widget state in `$PASEO_HOME/plugin-data/paseo-panel/widgets.json`.
- Command data sources can be enabled or disabled from Settings > Plugins > Panel.
