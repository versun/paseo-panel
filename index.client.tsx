import type {
  PluginClientContext,
  PluginScreenProps,
  PluginSidebarItemProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { panelTranslations as tr } from "./client/i18n";
import { PanelSettingsScreen } from "./client/PanelSettingsScreen";
import { PanelWorkspace } from "./client/PanelWorkspace";

export default function contribute(client: PluginClientContext) {
  function PanelScreen({ theme, layout, params }: PluginScreenProps) {
    const focusWidgetId =
      typeof params.widgetId === "string" && params.widgetId ? params.widgetId : undefined;
    const focusBoard =
      typeof params.board === "string" && params.board ? params.board : undefined;
    const focusNonce =
      typeof params.focusNonce === "string" && params.focusNonce ? params.focusNonce : undefined;
    return (
      <PanelWorkspace
        theme={theme}
        compact={layout.compact}
        focusWidgetId={focusWidgetId}
        focusBoard={focusBoard}
        focusNonce={focusNonce}
      />
    );
  }

  function PanelSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
    return (
      <SidebarRow
        icon="LayoutGrid"
        active={currentScreen?.screenId === "panel"}
        onPress={() => openScreen({ screenId: "panel" })}
      />
    );
  }

  function PanelWorkspaceTab({ theme, layout }: PluginWorkspacePanelProps) {
    return <PanelWorkspace theme={theme} compact={layout.compact} isWorkspacePanel />;
  }

  const cleanups = [
    client.addScreen({
      id: "panel",
      title: tr.message("screenTitle"),
      Component: PanelScreen,
    }),
    client.addSidebarHeaderItem({
      id: "panel",
      title: tr.message("pluginTitle"),
      Component: PanelSidebarItem,
    }),
    client.addWorkspacePanel({
      id: "panel-tab",
      title: tr.message("panelTitle"),
      icon: "LayoutGrid",
      locations: ["workspace", "explorer"],
      minWidth: 360,
      Component: PanelWorkspaceTab,
    }),
    client.addSettingsScreen({
      id: "settings",
      title: tr.message("settingsTitle"),
      icon: "LayoutGrid",
      Component: PanelSettingsScreen,
    }),
    client.addAction({
      id: "open",
      title: tr.message("actionOpenPanel"),
      icon: "LayoutGrid",
      context: "global",
      run({ openScreen }) {
        openScreen({ screenId: "panel" });
      },
    }),
    client.addAction({
      id: "open.panel",
      title: tr.message("actionOpenWorkspacePanel"),
      icon: "LayoutGrid",
      context: "workspace",
      run({ workspaceLayout }) {
        workspaceLayout.open({ panelId: "panel-tab" });
      },
    }),
    client.addCommandCenterItem({
      id: "open-panel",
      action: "open",
      keywords: ["panel", "widget", "widgets", "dashboard", "heroui", "组件", "面板"],
    }),
    client.addCommandCenterItem({
      id: "open-panel-tab",
      action: "open.panel",
      keywords: ["panel", "widget", "explorer", "dashboard", "组件", "面板"],
    }),
    client.addCommandCenterItem({
      id: "open-panel-settings",
      title: tr.message("actionOpenSettings"),
      icon: "Settings",
      context: "global",
      keywords: ["panel", "widget", "settings", "heroui", "设置"],
      onSelect({ openSettings }) {
        openSettings("settings");
      },
    }),
    client.addSlashCommand({
      name: "panel",
      description: tr.message("slashDescription"),
      argumentHint: tr.message("slashHint"),
      context: "agent",
      async onSubmit({ args, openScreen, paseo, agent }) {
        const trimmed = args.trim();
        if (!trimmed) {
          openScreen({ screenId: "panel" });
          return;
        }
        await paseo.agents.ref(agent.id).send(
          `Create or update a Paseo Panel HeroUI widget for this request using the \`panel_*\` tools (call \`panel_get_ui_guide\` first if needed):\n\n${trimmed}`,
        );
      },
    }),
    ...(typeof client.onNotificationOpen === "function"
      ? [
          client.onNotificationOpen(({ event, openScreen }) => {
            const data = event.data ?? {};
            const widgetId =
              typeof data.widgetId === "string" && data.widgetId ? data.widgetId : undefined;
            const board =
              typeof data.board === "string" && data.board ? data.board : undefined;
            const params: Record<string, string> = {
              focusNonce: event.notificationId || String(Date.now()),
            };
            if (widgetId) params.widgetId = widgetId;
            if (board) params.board = board;
            openScreen({ screenId: "panel", params });
          }),
        ]
      : []),
  ];

  return () => {
    for (const stop of cleanups) stop();
  };
}
