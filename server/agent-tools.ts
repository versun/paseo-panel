import {
  defineAgentTool,
  type AgentToolDefinition,
  type PluginServerContext,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  WidgetAlertRuleSchema,
  WidgetDataSourceSchema,
  WidgetSettingFieldSchema,
  WidgetSizeSchema,
} from "../shared/schema";
import type { PanelService } from "./service";
import { buildPanelSystemPrompt, buildUiGuide } from "./ui-guide";

export function createPanelAgentTools(
  service: PanelService,
  ready: Promise<void>,
): AgentToolDefinition[] {
  const listWidgets = defineAgentTool({
    name: "panel_list_widgets",
    title: "List Panel Widgets",
    description:
      "List all macOS/iOS-style widgets currently placed on the user's Paseo Panel, including id, title, board, size, source, last refresh time, and any error.",
    input: z.object({
      board: z.string().optional().describe("Optional board name filter (e.g. 'main')"),
    }),
    async execute({ board }) {
      await ready;
      const all = service.listWidgets();
      const filtered = board ? all.filter((w) => w.board === board) : all;
      const summary = filtered.map((w) => ({
        id: w.id,
        title: w.title,
        description: w.description,
        icon: w.icon,
        board: w.board,
        size: w.size,
        order: w.order,
        sourceKind: w.source.kind,
        refreshIntervalSeconds: w.refreshIntervalSeconds,
        lastRefreshedAt: w.lastRefreshedAt,
        lastError: w.lastError,
        compileError: w.compileError,
      }));
      return {
        text:
          summary.length === 0
            ? "The Paseo Panel currently has no widgets."
            : JSON.stringify(summary, null, 2),
        structuredContent: { count: summary.length, widgets: summary },
      };
    },
  });

  const getWidget = defineAgentTool({
    name: "panel_get_widget",
    title: "Get Panel Widget",
    description:
      "Read a single widget's full definition including its HeroUI React TSX code, data source, persisted state, and latest data snapshot.",
    input: z.object({
      id: z.string().min(1).describe("Widget ID"),
    }),
    async execute({ id }) {
      await ready;
      const w = service.getWidget(id);
      if (!w) {
        return { isError: true, text: `Widget "${id}" not found.` };
      }
      const result = {
        id: w.id,
        title: w.title,
        description: w.description,
        icon: w.icon,
        board: w.board,
        size: w.size,
        source: w.source,
        settingsSchema: w.settingsSchema,
        alerts: w.alerts,
        refreshIntervalSeconds: w.refreshIntervalSeconds,
        state: w.state,
        data: w.data,
        lastRefreshedAt: w.lastRefreshedAt,
        lastError: w.lastError,
        compileError: w.compileError,
        code: w.code,
      };
      return {
        text: JSON.stringify(result, null, 2),
        structuredContent: result,
      };
    },
  });

  const createWidget = defineAgentTool({
    name: "panel_create_widget",
    title: "Create Panel Widget",
    description:
      "Create and compile a live HeroUI v3 React TSX widget and place it on the Paseo Panel. Call `panel_get_ui_guide` first if you have not loaded the widget authoring guide in this session. Compiles TSX + Tailwind v4 immediately and fetches initial data if a daemon source (http, multi_http, or command) is configured.",
    input: z.object({
      id: z
        .string()
        .regex(/^[a-z0-9][a-z0-9-_]*$/)
        .optional()
        .describe("Optional URL-safe slug ID (auto-generated from title if omitted)"),
      title: z.string().min(1).max(80).describe("Widget display title"),
      description: z.string().max(240).optional().describe("Short widget description"),
      icon: z.string().max(48).optional().describe("Lucide icon name, e.g. CloudSun, TrendingUp"),
      board: z.string().max(40).optional().describe("Board tab name, defaults to 'main'"),
      size: WidgetSizeSchema.optional()
        .default("medium")
        .describe("Widget tile size: small (1x1), medium (2x1), large (2x2), wide (4x1)"),
      code: z
        .string()
        .min(1)
        .describe(
          "React TSX component source using @heroui/react, @paseo-panel/ui, lucide-react, and Tailwind v4 classes. Must export default function.",
        ),
      source: WidgetDataSourceSchema.optional().describe(
        "Optional daemon-side data source: static, http, multi_http, or command. Supports {{state.key}} interpolation in HTTP URLs.",
      ),
      settingsSchema: z
        .array(WidgetSettingFieldSchema)
        .optional()
        .describe(
          "Optional declarative settings fields (text, number, boolean, select) rendered in the widget's Settings page and bound to persisted widget state. You can also export a custom `export function Settings()` component from `code`.",
        ),
      alerts: z
        .array(WidgetAlertRuleSchema)
        .optional()
        .describe(
          "Optional daemon-evaluated background alert rules (edge-triggered per item). Supports scalar paths (e.g. 'memUsedPct') or array wildcard paths (e.g. '[*].price_change_percentage_24h' with itemKeyField: 'id'), operators (gt, gte, lt, lte, eq, neq, abs_gt, abs_gte, contains), static value or valueStateKey, optional enabledStateKey, and template strings ({{value}}, {{threshold}}, {{item.*}}, {{state.*}}).",
        ),
      refreshIntervalSeconds: z
        .number()
        .int()
        .min(0)
        .max(86400)
        .optional()
        .describe("Auto-refresh interval in seconds (0 = manual/static)"),
      data: z
        .unknown()
        .optional()
        .describe("Optional initial JSON data payload (for static or pre-populated widgets)"),
      state: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Optional initial persisted UI state (e.g. { city: 'Shanghai', unit: 'C' })"),
    }),
    async execute(input, { agent }) {
      await ready;
      const created = await service.createWidget({
        ...input,
        createdByAgentId: agent.id,
      });
      const status = created.lastError
        ? `Created widget "${created.id}" (${created.size}) on board "${created.board}", but initial data fetch reported an error: ${created.lastError}`
        : `Created widget "${created.id}" (${created.size}) on board "${created.board}".`;
      return {
        text: status,
        structuredContent: {
          id: created.id,
          title: created.title,
          board: created.board,
          size: created.size,
          lastRefreshedAt: created.lastRefreshedAt,
          lastError: created.lastError,
        },
      };
    },
  });

  const updateWidget = defineAgentTool({
    name: "panel_update_widget",
    title: "Update Panel Widget",
    description:
      "Update an existing widget's HeroUI TSX code, title, size, board, data source, settings, alerts, refresh interval, data, or persisted state. Call `panel_get_ui_guide` first before major UI edits.",
    input: z.object({
      id: z.string().min(1).describe("Widget ID to update"),
      title: z.string().min(1).max(80).optional(),
      description: z.string().max(240).optional(),
      icon: z.string().max(48).optional(),
      board: z.string().max(40).optional(),
      size: WidgetSizeSchema.optional(),
      code: z.string().min(1).optional(),
      source: WidgetDataSourceSchema.optional(),
      settingsSchema: z.array(WidgetSettingFieldSchema).optional(),
      alerts: z.array(WidgetAlertRuleSchema).optional(),
      refreshIntervalSeconds: z.number().int().min(0).max(86400).optional(),
      data: z.unknown().optional(),
      state: z.record(z.string(), z.unknown()).optional(),
    }),
    async execute(input) {
      await ready;
      const updated = await service.updateWidget(input);
      return {
        text: updated.lastError
          ? `Updated widget "${updated.id}", but data refresh reported: ${updated.lastError}`
          : `Updated widget "${updated.id}".`,
        structuredContent: {
          id: updated.id,
          title: updated.title,
          board: updated.board,
          size: updated.size,
          lastRefreshedAt: updated.lastRefreshedAt,
          lastError: updated.lastError,
        },
      };
    },
  });

  const updateWidgetData = defineAgentTool({
    name: "panel_update_widget_data",
    title: "Update Widget Data",
    description:
      "Push a fresh JSON/text data payload directly to a widget on the Paseo Panel without modifying its UI code.",
    input: z.object({
      id: z.string().min(1).describe("Widget ID"),
      data: z.unknown().describe("JSON-serializable data payload passed to useWidget().data"),
    }),
    async execute({ id, data }) {
      await ready;
      const updated = await service.updateWidgetData(id, data);
      return {
        text: `Updated data for widget "${updated.id}" at ${updated.lastRefreshedAt}.`,
        structuredContent: { id: updated.id, lastRefreshedAt: updated.lastRefreshedAt },
      };
    },
  });

  const refreshWidget = defineAgentTool({
    name: "panel_refresh_widget",
    title: "Refresh Widget Data",
    description:
      "Immediately run a widget's configured daemon data source (http, multi_http, or command) and return the result.",
    input: z.object({
      id: z.string().min(1).describe("Widget ID to refresh"),
    }),
    async execute({ id }, { signal }) {
      await ready;
      const res = await service.refreshWidget(id, signal);
      if (!res.ok) {
        return { isError: true, text: `Refresh failed for "${id}": ${res.error}` };
      }
      return {
        text: `Refreshed "${id}" at ${res.lastRefreshedAt}.`,
        structuredContent: res,
      };
    },
  });

  const deleteWidget = defineAgentTool({
    name: "panel_delete_widget",
    title: "Delete Panel Widget",
    description: "Remove a widget from the Paseo Panel.",
    input: z.object({
      id: z.string().min(1).describe("Widget ID to delete"),
    }),
    async execute({ id }) {
      await ready;
      const deleted = await service.deleteWidget(id);
      if (!deleted) {
        return { isError: true, text: `Widget "${id}" not found.` };
      }
      return {
        text: `Removed widget "${id}" from the Paseo Panel.`,
        structuredContent: { id, deleted: true },
      };
    },
  });

  const getUiGuide = defineAgentTool({
    name: "panel_get_ui_guide",
    title: "Get HeroUI Widget UI Guide",
    description:
      "Load the full Paseo Panel skill & HeroUI v3 widget authoring guide (proactive monitoring rules, @paseo-panel/ui SDK, data sources, Settings(), background alerts, and recipes) — or pass `component` (e.g. 'card', 'tabs', 'table', 'meter', 'progress-circle', 'switch') to read the exact installed HeroUI v3.2.x component documentation.",
    input: z.object({
      component: z
        .string()
        .optional()
        .describe("Optional HeroUI component slug, e.g. 'tabs', 'table', 'chip', 'progress-bar'"),
    }),
    async execute({ component }) {
      const guide = await buildUiGuide(component);
      return { text: guide };
    },
  });

  return [
    listWidgets,
    getWidget,
    createWidget,
    updateWidget,
    updateWidgetData,
    refreshWidget,
    deleteWidget,
    getUiGuide,
  ];
}

export function installPanelAgentHook(
  server: PluginServerContext,
  service: PanelService,
  ready: Promise<void>,
): () => void {
  const tools = createPanelAgentTools(service, ready);

  return server.addHook("agent.open.before", async ({ request }) => {
    if (request.background) return;
    const settings = service.getSettings();
    if (!settings.enableAgentTools && !settings.injectAgentInstructions) return;

    const attachTools = settings.enableAgentTools && request.capabilities.tools;
    const attachPrompt =
      settings.injectAgentInstructions && request.capabilities.appendSystemPrompt;

    if (!attachTools && !attachPrompt) return;

    const systemPrompt = attachPrompt
      ? buildPanelSystemPrompt({
          proactiveSuggestions: settings.proactiveSuggestions && attachTools,
        })
      : null;

    return {
      ...request,
      ...(attachTools ? { tools: [...request.tools, ...tools] } : {}),
      ...(systemPrompt
        ? {
            appendSystemPrompt: [...(request.appendSystemPrompt ?? []), systemPrompt],
          }
        : {}),
    };
  });
}
