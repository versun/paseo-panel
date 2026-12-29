import { z } from "zod";
import {
  LocationSearchResultSchema,
  PanelSnapshotSchema,
  StarterTemplateIdSchema,
  WidgetSizeSchema,
} from "./schema";

export const PanelThemeTokensSchema = z.object({
  isDark: z.boolean(),
  background: z.string(),
  surface0: z.string(),
  surface1: z.string(),
  surface2: z.string(),
  foreground: z.string(),
  foregroundMuted: z.string(),
  border: z.string(),
  accent: z.string(),
  danger: z.string().optional(),
  success: z.string().optional(),
  warning: z.string().optional(),
});
export type PanelThemeTokens = z.infer<typeof PanelThemeTokensSchema>;

export const HostToFrameMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sync"),
    snapshot: PanelSnapshotSchema,
    theme: PanelThemeTokensSchema,
    locale: z.string(),
    compact: z.boolean(),
    isWorkspacePanel: z.boolean(),
  }),
  z.object({
    type: z.literal("geocode_result"),
    requestId: z.string(),
    results: z.array(LocationSearchResultSchema),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("refresh_done"),
    id: z.string().optional(),
  }),
  z.object({
    type: z.literal("install_done"),
  }),
  z.object({
    type: z.literal("focus_widget"),
    widgetId: z.string().min(1),
    board: z.string().optional(),
    nonce: z.string().optional(),
  }),
]);
export type HostToFrameMessage = z.infer<typeof HostToFrameMessageSchema>;

export const FrameToHostMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("refresh_widget"), id: z.string() }),
  z.object({ type: z.literal("refresh_all") }),
  z.object({
    type: z.literal("set_widget_state"),
    id: z.string(),
    state: z.record(z.string(), z.unknown()),
  }),
  z.object({
    type: z.literal("resize_widget"),
    id: z.string(),
    size: WidgetSizeSchema,
  }),
  z.object({
    type: z.literal("update_widget_meta"),
    id: z.string(),
    title: z.string().min(1).max(80).optional(),
    board: z.string().min(1).max(40).optional(),
    size: WidgetSizeSchema.optional(),
    refreshIntervalSeconds: z.number().int().min(0).max(86400).optional(),
  }),
  z.object({
    type: z.literal("geocode_request"),
    requestId: z.string(),
    query: z.string().min(1).max(120),
    language: z.string().max(16).optional(),
  }),
  z.object({
    type: z.literal("reorder_widgets"),
    orderedIds: z.array(z.string()),
  }),
  z.object({ type: z.literal("delete_widget"), id: z.string() }),
  z.object({ type: z.literal("inspect_widget"), id: z.string() }),
  z.object({ type: z.literal("open_settings") }),
  z.object({
    type: z.literal("install_starter"),
    templateId: StarterTemplateIdSchema,
  }),
  z.object({ type: z.literal("install_all_starters") }),
  z.object({ type: z.literal("open_url"), url: z.string().url() }),
  z.object({
    type: z.literal("notify"),
    message: z.string(),
    variant: z.enum(["info", "success", "error"]).optional(),
    widgetId: z.string().optional(),
    title: z.string().optional(),
    key: z.string().optional(),
  }),
]);
export type FrameToHostMessage = z.infer<typeof FrameToHostMessageSchema>;
