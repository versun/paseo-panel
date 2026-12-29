import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  deleteWidgetRpc,
  geocodeRpc,
  getBoardDocumentRpc,
  getSnapshotRpc,
  getWidgetDetailRpc,
  installStarterRpc,
  panelWatchSub,
  refreshAllRpc,
  refreshWidgetRpc,
  reorderWidgetsRpc,
  resizeWidgetRpc,
  sendNotificationRpc,
  sendTestNotificationRpc,
  setWidgetStateRpc,
  updateWidgetMetaRpc,
} from "./shared/rpc";
import { DEFAULT_PANEL_SETTINGS, panelSettings } from "./shared/settings";
import { compileWidgetTsx } from "./server/compiler";
import { installPanelAgentHook } from "./server/agent-tools";
import { PanelService } from "./server/service";

export default function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(panelSettings);
  const service = new PanelService({ notifications: server.notifications });

  const ready = (async () => {
    const state = await settingsHandle.read().catch(() => null);
    if (state?.status === "ready") {
      service.applySettings(state.values);
    } else {
      service.applySettings(DEFAULT_PANEL_SETTINGS);
    }
    await service.init();
    // Self-check pure-JS TSX transpiler inside the daemon bundle runtime
    await compileWidgetTsx("export default function _Check() { return null; }");
    const doc = await service.getBoardDocument();
    console.log(
      `[paseo-panel] Ready (${service.listWidgets().length} widgets, board HTML ${Math.round(doc.html.length / 1024)} KB)`,
    );
  })();

  ready.catch((err) => {
    console.error("[paseo-panel] Initialization failed:", err);
  });

  const stopSettingsSub = settingsHandle.subscribe((state) => {
    if (state.status === "ready") {
      service.applySettings(state.values);
    }
  });

  const stopAgentHook = installPanelAgentHook(server, service, ready);

  server.handle(getSnapshotRpc, async () => {
    await ready;
    return service.getSnapshot();
  });

  server.handle(getBoardDocumentRpc, async () => {
    await ready;
    return service.getBoardDocument();
  });

  server.handle(getWidgetDetailRpc, async ({ id }) => {
    await ready;
    return service.getWidget(id);
  });

  server.handle(refreshWidgetRpc, async ({ id }) => {
    await ready;
    const res = await service.refreshWidget(id);
    return {
      ok: res.ok,
      error: res.error,
      lastRefreshedAt: res.lastRefreshedAt,
    };
  });

  server.handle(refreshAllRpc, async () => {
    await ready;
    return service.refreshAll();
  });

  server.handle(setWidgetStateRpc, async ({ id, state }) => {
    await ready;
    const ok = await service.setWidgetState(id, state);
    return { ok };
  });

  server.handle(resizeWidgetRpc, async ({ id, size }) => {
    await ready;
    const ok = await service.resizeWidget(id, size);
    return { ok };
  });

  server.handle(updateWidgetMetaRpc, async (input) => {
    await ready;
    const ok = await service.updateWidgetMeta(input);
    return { ok };
  });

  server.handle(geocodeRpc, async ({ query, language }) => {
    await ready;
    const results = await service.searchLocations(query, language);
    return { results };
  });

  server.handle(reorderWidgetsRpc, async ({ orderedIds }) => {
    await ready;
    const ok = await service.reorderWidgets(orderedIds);
    return { ok };
  });

  server.handle(deleteWidgetRpc, async ({ id }) => {
    await ready;
    const ok = await service.deleteWidget(id);
    return { ok };
  });

  server.handle(installStarterRpc, async ({ templateId, all }) => {
    await ready;
    return service.installStarter({ templateId, all });
  });

  server.handle(sendNotificationRpc, async (input) => {
    await ready;
    return service.sendNotification(input);
  });

  server.handle(sendTestNotificationRpc, async (input) => {
    await ready;
    return service.sendTestNotification(input);
  });

  server.handle(panelWatchSub, async (_input, { push, signal }) => {
    await ready;
    const unsubscribe = service.subscribe((event) => {
      if (!signal.aborted) {
        push(event);
      }
    });
    const onAbort = () => unsubscribe();
    signal.addEventListener("abort", onAbort, { once: true });
    return () => {
      signal.removeEventListener("abort", onAbort);
      unsubscribe();
    };
  });

  return () => {
    stopAgentHook();
    stopSettingsSub();
    service.dispose();
  };
}
