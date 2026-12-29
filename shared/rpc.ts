import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import {
  LocationSearchResultSchema,
  NotificationSendResultSchema,
  PanelSnapshotSchema,
  PanelWatchEventSchema,
  StarterTemplateIdSchema,
  WidgetRecordSchema,
  WidgetSizeSchema,
} from "./schema";

export const getSnapshotRpc = defineRpc({
  name: "panel.snapshot",
  input: z.object({}).default({}),
  output: PanelSnapshotSchema,
});

export const getBoardDocumentRpc = defineRpc({
  name: "panel.board_document",
  input: z.object({}).default({}),
  output: z.object({
    html: z.string(),
    codeRevision: z.number().int(),
    dataRevision: z.number().int(),
  }),
});

export const getWidgetDetailRpc = defineRpc({
  name: "panel.widget.get",
  input: z.object({ id: z.string().min(1) }),
  output: WidgetRecordSchema.nullable(),
});

export const refreshWidgetRpc = defineRpc({
  name: "panel.widget.refresh",
  input: z.object({ id: z.string().min(1) }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
    lastRefreshedAt: z.string().nullable(),
  }),
});

export const refreshAllRpc = defineRpc({
  name: "panel.refresh_all",
  input: z.object({}).default({}),
  output: z.object({
    refreshed: z.number().int(),
    failed: z.number().int(),
  }),
});

export const setWidgetStateRpc = defineRpc({
  name: "panel.widget.set_state",
  input: z.object({
    id: z.string().min(1),
    state: z.record(z.string(), z.unknown()),
  }),
  output: z.object({ ok: z.boolean() }),
});

export const resizeWidgetRpc = defineRpc({
  name: "panel.widget.resize",
  input: z.object({
    id: z.string().min(1),
    size: WidgetSizeSchema,
  }),
  output: z.object({ ok: z.boolean() }),
});

export const updateWidgetMetaRpc = defineRpc({
  name: "panel.widget.update_meta",
  input: z.object({
    id: z.string().min(1),
    title: z.string().min(1).max(80).optional(),
    board: z.string().min(1).max(40).optional(),
    size: WidgetSizeSchema.optional(),
    refreshIntervalSeconds: z.number().int().min(0).max(86400).optional(),
  }),
  output: z.object({ ok: z.boolean() }),
});

export const geocodeRpc = defineRpc({
  name: "panel.geocode",
  input: z.object({
    query: z.string().min(1).max(120),
    language: z.string().max(16).optional(),
  }),
  output: z.object({
    results: z.array(LocationSearchResultSchema),
  }),
});

export const reorderWidgetsRpc = defineRpc({
  name: "panel.widgets.reorder",
  input: z.object({
    orderedIds: z.array(z.string()),
  }),
  output: z.object({ ok: z.boolean() }),
});

export const deleteWidgetRpc = defineRpc({
  name: "panel.widget.delete",
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ ok: z.boolean() }),
});

export const installStarterRpc = defineRpc({
  name: "panel.starter.install",
  input: z.object({
    templateId: StarterTemplateIdSchema.optional(),
    all: z.boolean().optional(),
  }),
  output: z.object({
    installedIds: z.array(z.string()),
    addedIds: z.array(z.string()),
  }),
});

export const sendNotificationRpc = defineRpc({
  name: "panel.notify",
  input: z.object({
    title: z.string().max(240).optional(),
    body: z.string().min(1).max(2000),
    variant: z.enum(["info", "success", "error"]).optional(),
    widgetId: z.string().max(64).optional(),
    board: z.string().max(40).optional(),
    key: z.string().max(240).optional(),
  }),
  output: NotificationSendResultSchema,
});

export const sendTestNotificationRpc = defineRpc({
  name: "panel.notify_test",
  input: z
    .object({
      title: z.string().min(1).max(120).optional(),
      body: z.string().min(1).max(500).optional(),
    })
    .default({}),
  output: NotificationSendResultSchema,
});

export const panelWatchSub = defineSubscription({
  name: "panel.watch",
  input: z.object({}).default({}),
  event: PanelWatchEventSchema,
});
