import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const PanelSettingsSchema = z.object({
  enableAgentTools: z.boolean().default(true),
  injectAgentInstructions: z.boolean().default(true),
  proactiveSuggestions: z.boolean().default(true),
  enableCommandSources: z.boolean().default(true),
  enableNotifications: z.boolean().default(true),
  defaultRefreshIntervalSeconds: z.number().int().min(0).max(86400).default(300),
});

export type PanelSettings = z.infer<typeof PanelSettingsSchema>;

export const DEFAULT_PANEL_SETTINGS: PanelSettings = PanelSettingsSchema.parse({});

export const panelSettings = defineSettings({
  id: "panel",
  scope: "host",
  version: 1,
  schema: PanelSettingsSchema,
});
