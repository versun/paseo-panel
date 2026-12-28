import type { PluginTheme } from "@getpaseo/plugin";
import {
  useRpc,
  useSubscription,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  HtmlFrame,
  Icon,
  Loading,
  useToast,
  type HtmlFrameErrorEvent,
  type HtmlFrameHandle,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { FrameToHostMessageSchema, type HostToFrameMessage } from "../shared/bridge";
import {
  deleteWidgetRpc,
  geocodeRpc,
  getBoardDocumentRpc,
  getSnapshotRpc,
  installStarterRpc,
  panelWatchSub,
  refreshAllRpc,
  refreshWidgetRpc,
  reorderWidgetsRpc,
  resizeWidgetRpc,
  setWidgetStateRpc,
  updateWidgetMetaRpc,
} from "../shared/rpc";
import type { PanelSnapshot } from "../shared/schema";
import { panelTranslations } from "./i18n";
import { buildThemeTokens } from "./themeBridge";
import { openExternal } from "./web";
import { WidgetInspectModal } from "./WidgetInspectModal";

interface PanelWorkspaceProps {
  theme: PluginTheme;
  compact: boolean;
  isWorkspacePanel?: boolean;
}

export function PanelWorkspace({
  theme,
  compact,
  isWorkspacePanel = false,
}: PanelWorkspaceProps) {
  const { t, locale } = useTranslation(panelTranslations);
  const toast = useToast();
  const queryClient = useQueryClient();

  const frameRef = useRef<HtmlFrameHandle>(null);
  const frameReadyRef = useRef(false);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [codeRevision, setCodeRevision] = useState<number>(0);

  const getSnapshot = useRpc(getSnapshotRpc);
  const getBoardDocument = useRpc(getBoardDocumentRpc);
  const refreshWidget = useRpc(refreshWidgetRpc);
  const refreshAll = useRpc(refreshAllRpc);
  const setWidgetState = useRpc(setWidgetStateRpc);
  const resizeWidget = useRpc(resizeWidgetRpc);
  const updateWidgetMeta = useRpc(updateWidgetMetaRpc);
  const geocode = useRpc(geocodeRpc);
  const reorderWidgets = useRpc(reorderWidgetsRpc);
  const deleteWidget = useRpc(deleteWidgetRpc);
  const installStarter = useRpc(installStarterRpc);

  const snapshotQuery = useQuery({
    queryKey: ["paseo-panel", "snapshot"],
    queryFn: () => getSnapshot({}),
  });

  // Track latest codeRevision so we only re-fetch the HTML shell when widget code changes
  const activeCodeRevision = Math.max(
    codeRevision,
    snapshotQuery.data?.codeRevision ?? 0,
  );

  const documentQuery = useQuery({
    queryKey: ["paseo-panel", "document", activeCodeRevision],
    queryFn: () => getBoardDocument({}),
    enabled: snapshotQuery.data !== undefined,
    placeholderData: (previousData) => previousData,
    staleTime: Number.POSITIVE_INFINITY,
  });

  useSubscription(panelWatchSub, {}, (event) => {
    setCodeRevision((prev) => Math.max(prev, event.codeRevision));
    void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    if (inspectId) {
      void queryClient.invalidateQueries({
        queryKey: ["paseo-panel", "widget-detail", inspectId],
      });
    }
  });

  const themeTokens = useMemo(() => buildThemeTokens(theme), [theme]);

  const postSync = useCallback(
    (snapshotOverride?: PanelSnapshot) => {
      const snapshot = snapshotOverride ?? snapshotQuery.data;
      if (!frameReadyRef.current || !snapshot) return;
      const payload: HostToFrameMessage = {
        type: "sync",
        snapshot,
        theme: themeTokens,
        locale: locale || "en",
        compact,
        isWorkspacePanel,
      };
      frameRef.current?.postMessage(payload);
    },
    [snapshotQuery.data, themeTokens, locale, compact, isWorkspacePanel],
  );

  const postSyncRef = useRef(postSync);
  postSyncRef.current = postSync;

  const syncAfterMutation = useCallback(
    async (invalidate: boolean) => {
      try {
        if (invalidate) {
          await queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
        }
      } finally {
        const latest = queryClient.getQueryData<PanelSnapshot>(["paseo-panel", "snapshot"]);
        postSyncRef.current(latest);
      }
    },
    [queryClient],
  );

  const showMutationError = useCallback(
    (err: unknown) => {
      toast.show(err instanceof Error ? err.message : String(err), { variant: "error" });
    },
    [toast],
  );

  const refreshWidgetMut = useMutation({
    mutationFn: refreshWidget,
    onSuccess(res) {
      if (!res.ok && res.error) {
        toast.show(t("toastRefreshFailed", { error: res.error }), { variant: "error" });
      }
    },
    onError: showMutationError,
    onSettled(_data, error, variables) {
      void syncAfterMutation(!error)
        .catch(() => {})
        .finally(() => {
          const msg: HostToFrameMessage = { type: "refresh_done", id: variables.id };
          frameRef.current?.postMessage(msg);
        });
    },
  });

  const refreshAllMut = useMutation({
    mutationFn: () => refreshAll({}),
    onSuccess(res) {
      if (res.failed > 0 && res.refreshed === 0) {
        toast.show(t("toastRefreshAllFailed", { failed: res.failed }), { variant: "error" });
      } else if (res.failed > 0) {
        toast.show(t("toastRefreshedPartial", { refreshed: res.refreshed, failed: res.failed }), {
          variant: "error",
        });
      } else {
        toast.show(t("toastRefreshedAll", { count: res.refreshed }), { variant: "success" });
      }
    },
    onError: showMutationError,
    onSettled(_data, error) {
      void syncAfterMutation(!error)
        .catch(() => {})
        .finally(() => {
          const msg: HostToFrameMessage = { type: "refresh_done" };
          frameRef.current?.postMessage(msg);
        });
    },
  });

  const setWidgetStateMut = useMutation({
    mutationFn: setWidgetState,
    onError: showMutationError,
  });
  const resizeWidgetMut = useMutation({
    mutationFn: resizeWidget,
    onSuccess() {
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const updateWidgetMetaMut = useMutation({
    mutationFn: updateWidgetMeta,
    onSuccess() {
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const reorderWidgetsMut = useMutation({
    mutationFn: reorderWidgets,
    onSuccess() {
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const deleteWidgetMut = useMutation({
    mutationFn: deleteWidget,
    onSuccess() {
      toast.show(t("toastDeleted"), { variant: "info" });
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const installStarterMut = useMutation({
    mutationFn: installStarter,
    onSuccess(res) {
      if (res.addedIds.length === 0) {
        toast.show(t("toastStarterAlreadyInstalled"), { variant: "info" });
      } else {
        toast.show(t("toastStarterInstalled"), { variant: "success" });
      }
    },
    onError: showMutationError,
    onSettled(_data, error) {
      void syncAfterMutation(!error)
        .catch(() => {})
        .finally(() => {
          const msg: HostToFrameMessage = { type: "install_done" };
          frameRef.current?.postMessage(msg);
        });
    },
  });

  // Reset ready flag when HTML document swaps
  const html = documentQuery.data?.html ?? "";
  useEffect(() => {
    frameReadyRef.current = false;
  }, [html]);

  useEffect(() => {
    postSync();
  }, [postSync]);

  const handleFrameMessage = useCallback(
    (raw: unknown) => {
      const parsed = FrameToHostMessageSchema.safeParse(raw);
      if (!parsed.success) return;
      const msg = parsed.data;
      switch (msg.type) {
        case "ready":
          frameReadyRef.current = true;
          postSync();
          break;
        case "refresh_widget":
          refreshWidgetMut.mutate({ id: msg.id });
          break;
        case "refresh_all":
          refreshAllMut.mutate();
          break;
        case "set_widget_state":
          setWidgetStateMut.mutate({ id: msg.id, state: msg.state });
          break;
        case "resize_widget":
          resizeWidgetMut.mutate({ id: msg.id, size: msg.size });
          break;
        case "update_widget_meta":
          updateWidgetMetaMut.mutate({
            id: msg.id,
            title: msg.title,
            board: msg.board,
            size: msg.size,
            refreshIntervalSeconds: msg.refreshIntervalSeconds,
          });
          break;
        case "geocode_request":
          void geocode({ query: msg.query, language: msg.language })
            .then((res) => {
              const reply: HostToFrameMessage = {
                type: "geocode_result",
                requestId: msg.requestId,
                results: res.results,
              };
              frameRef.current?.postMessage(reply);
            })
            .catch((err) => {
              const reply: HostToFrameMessage = {
                type: "geocode_result",
                requestId: msg.requestId,
                results: [],
                error: err instanceof Error ? err.message : String(err),
              };
              frameRef.current?.postMessage(reply);
            });
          break;
        case "reorder_widgets":
          reorderWidgetsMut.mutate({ orderedIds: msg.orderedIds });
          break;
        case "delete_widget":
          deleteWidgetMut.mutate({ id: msg.id });
          break;
        case "inspect_widget":
          setInspectId(msg.id);
          break;
        case "install_starter":
          installStarterMut.mutate({ templateId: msg.templateId });
          break;
        case "install_all_starters":
          installStarterMut.mutate({ all: true });
          break;
        case "open_url":
          if (/^https?:\/\//i.test(msg.url)) {
            void openExternal(msg.url).catch(() => {});
          }
          break;
        case "notify":
          toast.show(msg.message, { variant: msg.variant ?? "info" });
          break;
      }
    },
    [
      postSync,
      refreshWidgetMut,
      refreshAllMut,
      setWidgetStateMut,
      resizeWidgetMut,
      updateWidgetMetaMut,
      geocode,
      reorderWidgetsMut,
      deleteWidgetMut,
      installStarterMut,
      toast,
    ],
  );

  const handleFrameError = useCallback(
    (event: HtmlFrameErrorEvent) => {
      if (event.type === "script" || event.type === "load") {
        toast.show(event.message, { variant: "error" });
      }
    },
    [toast],
  );

  if (!HtmlFrame) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.surface0 }]}>
        <Icon name="LayoutGrid" size={28} color={theme.colors.foregroundMuted} />
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: theme.fontSize?.lg ?? 16,
            fontWeight: "600",
            marginTop: 12,
          }}
        >
          {t("fallbackTitle")}
        </Text>
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: theme.fontSize?.sm ?? 13,
            marginTop: 6,
            textAlign: "center",
          }}
        >
          {t("fallbackBody")}
        </Text>
      </View>
    );
  }

  if (documentQuery.isError || snapshotQuery.isError) {
    const errMsg =
      (documentQuery.error as Error | null)?.message ??
      (snapshotQuery.error as Error | null)?.message ??
      "Unknown error";
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.surface0 }]}>
        <Icon name="AlertTriangle" size={28} color={theme.colors.statusDanger} />
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: theme.fontSize?.lg ?? 16,
            fontWeight: "600",
            marginTop: 12,
          }}
        >
          {t("loadErrorTitle")}
        </Text>
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: theme.fontSize?.sm ?? 13,
            marginTop: 6,
            textAlign: "center",
          }}
        >
          {errMsg}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void snapshotQuery.refetch();
            if (snapshotQuery.data !== undefined) {
              void documentQuery.refetch();
            }
          }}
          style={[
            styles.retryBtn,
            { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
          ]}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 }}>
            {t("retry")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!html) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.surface0 }]}>
        <Loading />
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: theme.fontSize?.sm ?? 13,
            marginTop: 10,
          }}
        >
          {t("loadingPanel")}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.surface0 }]}>
      <HtmlFrame
        ref={frameRef}
        html={html}
        fill
        scrollEnabled
        onMessage={handleFrameMessage}
        onError={handleFrameError}
        testID="paseo-panel-frame"
      />
      <WidgetInspectModal
        widgetId={inspectId}
        theme={theme}
        onClose={() => setInspectId(null)}
        onRefresh={(id) => refreshWidgetMut.mutate({ id })}
        onDelete={(id) => deleteWidgetMut.mutate({ id })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  retryBtn: {
    marginTop: 14,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
});
