import { z } from "zod";

export const WIDGET_SIZES = ["small", "medium", "large", "wide"] as const;
export const WidgetSizeSchema = z.enum(WIDGET_SIZES);
export type WidgetSize = z.infer<typeof WidgetSizeSchema>;

export const WidgetSettingFieldSchema = z.discriminatedUnion("type", [
  z.object({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(80),
    description: z.string().max(200).optional(),
    type: z.literal("text"),
    placeholder: z.string().max(120).optional(),
  }),
  z.object({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(80),
    description: z.string().max(200).optional(),
    type: z.literal("number"),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().optional(),
    unit: z.string().max(16).optional(),
  }),
  z.object({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(80),
    description: z.string().max(200).optional(),
    type: z.literal("boolean"),
  }),
  z.object({
    key: z.string().min(1).max(64),
    label: z.string().min(1).max(80),
    description: z.string().max(200).optional(),
    type: z.literal("select"),
    options: z
      .array(
        z.object({
          label: z.string().min(1).max(80),
          value: z.string().max(120),
        }),
      )
      .min(1),
  }),
]);
export type WidgetSettingField = z.infer<typeof WidgetSettingFieldSchema>;

export const LocationSearchResultSchema = z.object({
  name: z.string(),
  admin1: z.string().optional(),
  country: z.string().optional(),
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string().optional(),
});
export type LocationSearchResult = z.infer<typeof LocationSearchResultSchema>;

export const WidgetHttpRequestSchema = z.object({
  url: z.string().url(),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional().default("GET"),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
  format: z.enum(["json", "text"]).optional().default("json"),
  timeoutMs: z.number().int().min(1000).max(30000).optional().default(10000),
});
export type WidgetHttpRequest = z.infer<typeof WidgetHttpRequestSchema>;

export const WIDGET_ALERT_OPERATORS = [
  "gt",
  "gte",
  "lt",
  "lte",
  "eq",
  "neq",
  "abs_gt",
  "abs_gte",
  "contains",
] as const;
export const WidgetAlertOperatorSchema = z.enum(WIDGET_ALERT_OPERATORS);
export type WidgetAlertOperator = z.infer<typeof WidgetAlertOperatorSchema>;

export const WidgetAlertRuleSchema = z.object({
  id: z.string().min(1).max(64),
  path: z.string().min(1).max(160),
  itemKeyField: z.string().min(1).max(64).optional(),
  op: WidgetAlertOperatorSchema,
  value: z.union([z.number(), z.string(), z.boolean()]).optional(),
  valueStateKey: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional().default(true),
  enabledStateKey: z.string().min(1).max(64).optional(),
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(400),
  key: z.string().min(1).max(120).optional(),
});
export type WidgetAlertRule = z.infer<typeof WidgetAlertRuleSchema>;

export const NotificationSendStatusSchema = z.enum([
  "sent",
  "suppressed",
  "deduplicated",
  "rate_limited",
  "disabled",
  "unavailable",
]);
export type NotificationSendStatus = z.infer<typeof NotificationSendStatusSchema>;

export const NotificationSendResultSchema = z.object({
  status: NotificationSendStatusSchema,
  notificationId: z.string().optional(),
  reason: z.string().optional(),
});
export type NotificationSendResult = z.infer<typeof NotificationSendResultSchema>;

export const WidgetDataSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("static"),
  }),
  z.object({
    kind: z.literal("http"),
    url: z.string().url(),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional().default("GET"),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().optional(),
    format: z.enum(["json", "text"]).optional().default("json"),
    timeoutMs: z.number().int().min(1000).max(30000).optional().default(10000),
  }),
  z.object({
    kind: z.literal("multi_http"),
    requests: z.record(z.string(), WidgetHttpRequestSchema),
  }),
  z.object({
    kind: z.literal("command"),
    command: z.string().min(1).max(2000),
    cwd: z.string().optional(),
    format: z.enum(["json", "text"]).optional().default("json"),
    timeoutMs: z.number().int().min(1000).max(30000).optional().default(10000),
  }),
]);
export type WidgetDataSource = z.infer<typeof WidgetDataSourceSchema>;

export const WidgetRecordSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-_]*$/),
  title: z.string().min(1).max(80),
  description: z.string().max(240).optional(),
  icon: z.string().max(48).optional(),
  board: z.string().min(1).max(40).default("main"),
  size: WidgetSizeSchema.default("medium"),
  order: z.number().int().default(0),
  code: z.string().min(1),
  compiledCode: z.string().default(""),
  compiledCss: z.string().default(""),
  source: WidgetDataSourceSchema.default({ kind: "static" }),
  settingsSchema: z.array(WidgetSettingFieldSchema).optional(),
  alerts: z.array(WidgetAlertRuleSchema).optional(),
  alertStates: z.record(z.string(), z.boolean()).optional(),
  refreshIntervalSeconds: z.number().int().min(0).max(86400).default(0),
  data: z.unknown().optional(),
  state: z.record(z.string(), z.unknown()).default({}),
  lastRefreshedAt: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  compileError: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdByAgentId: z.string().optional(),
});
export type WidgetRecord = z.infer<typeof WidgetRecordSchema>;

export const WidgetLiveStateSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  icon: z.string().optional(),
  board: z.string(),
  size: WidgetSizeSchema,
  order: z.number().int(),
  sourceKind: z.enum(["static", "http", "multi_http", "command"]),
  settingsSchema: z.array(WidgetSettingFieldSchema).optional(),
  refreshIntervalSeconds: z.number().int(),
  data: z.unknown().optional(),
  state: z.record(z.string(), z.unknown()),
  lastRefreshedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  compileError: z.string().nullable(),
  updatedAt: z.string(),
});
export type WidgetLiveState = z.infer<typeof WidgetLiveStateSchema>;

export const PanelSnapshotSchema = z.object({
  codeRevision: z.number().int(),
  dataRevision: z.number().int(),
  boards: z.array(z.string()),
  widgets: z.array(WidgetLiveStateSchema),
});
export type PanelSnapshot = z.infer<typeof PanelSnapshotSchema>;

export const PanelWatchEventSchema = z.object({
  type: z.literal("updated"),
  reason: z.string(),
  codeRevision: z.number().int(),
  dataRevision: z.number().int(),
  timestamp: z.string(),
});
export type PanelWatchEvent = z.infer<typeof PanelWatchEventSchema>;

export const StarterTemplateIdSchema = z.enum([
  "weather",
  "stocks",
  "pomodoro",
  "system",
]);
export type StarterTemplateId = z.infer<typeof StarterTemplateIdSchema>;

export function slugifyWidgetId(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || `widget-${Date.now().toString(36)}`;
}

export function normalizeBoardName(board?: string): string {
  const trimmed = (board ?? "").trim();
  return trimmed.length > 0 ? trimmed.slice(0, 40) : "main";
}

export function toWidgetLiveState(record: WidgetRecord): WidgetLiveState {
  return {
    id: record.id,
    title: record.title,
    description: record.description,
    icon: record.icon,
    board: record.board,
    size: record.size,
    order: record.order,
    sourceKind: record.source.kind,
    settingsSchema: record.settingsSchema,
    refreshIntervalSeconds: record.refreshIntervalSeconds,
    data: record.data,
    state: record.state,
    lastRefreshedAt: record.lastRefreshedAt,
    lastError: record.lastError,
    compileError: record.compileError,
    updatedAt: record.updatedAt,
  };
}
