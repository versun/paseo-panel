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
  sendNotificationRpc,
  setWidgetStateRpc,
  updateWidgetMetaRpc,
} from "../shared/rpc";
import type { PanelSnapshot } from "../shared/schema";
import { panelTranslations } from "./i18n";
import { PanelSettingsModal } from "./PanelSettingsScreen";
import { buildThemeTokens } from "./themeBridge";
import { openExternal } from "./web";
import { WidgetInspectModal } from "./WidgetInspectModal";

interface PanelWorkspaceProps {
  theme: PluginTheme;
  compact: boolean;
  isWorkspacePanel?: boolean;
  focusWidgetId?: string;
  focusBoard?: string;
  focusNonce?: string;
}

function normalizeOptionalText(value: string | undefined, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLength) : undefined;
}

export function PanelWorkspace({
  theme,
  compact,
  isWorkspacePanel = false,
  focusWidgetId,
  focusBoard,
  focusNonce,
}: PanelWorkspaceProps) {
  const { t, locale } = useTranslation(panelTranslations);
  const queryClient = useQueryClient();

  const frameRef = useRef<HtmlFrameHandle>(null);
  const frameReadyRef = useRef(false);
  const lastSentFocusRef = useRef<string | null>(null);
  const inlineErrorSeqRef = useRef(0);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [codeRevision, setCodeRevision] = useState<number>(0);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const clearInlineError = useCallback(() => {
    inlineErrorSeqRef.current += 1;
    setInlineError(null);
  }, []);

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
  const sendNotification = useRpc(sendNotificationRpc);

  const notifyPaseo = useCallback(
    (input: {
      title?: string;
      body: string;
      variant?: "info" | "success" | "error";
      widgetId?: string;
      board?: string;
      key?: string;
    }) => {
      const title = normalizeOptionalText(input.title, 120);
      const rawBody = typeof input.body === "string" ? input.body.trim() : "";
      const body = (rawBody || title || "").slice(0, 500);
      if (!body) return;

      const payload = {
        title,
        body,
        variant: input.variant,
        widgetId: normalizeOptionalText(input.widgetId, 64),
        board: normalizeOptionalText(input.board, 40),
        key: normalizeOptionalText(input.key, 120),
      };

      if (input.variant !== "error") {
        clearInlineError();
      }
      const seq = input.variant === "error" ? ++inlineErrorSeqRef.current : 0;

      void sendNotification(payload)
        .then((res) => {
          if (input.variant === "error" && inlineErrorSeqRef.current === seq) {
            if (res.status !== "sent") {
              setInlineError(body);
            } else {
              setInlineError(null);
            }
          }
        })
        .catch(() => {
          if (input.variant === "error" && inlineErrorSeqRef.current === seq) {
            setInlineError(body);
          }
        });
    },
    [clearInlineError, sendNotification],
  );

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
      notifyPaseo({
        title: t("pluginTitle"),
        body: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    },
    [notifyPaseo, t],
  );

  const refreshWidgetMut = useMutation({
    mutationFn: refreshWidget,
    onSuccess(res, variables) {
      if (!res.ok && res.error) {
        notifyPaseo({
          body: t("toastRefreshFailed", { error: res.error }),
          variant: "error",
          widgetId: variables.id,
        });
      } else if (res.ok) {
        clearInlineError();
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
        notifyPaseo({
          title: t("pluginTitle"),
          body: t("toastRefreshAllFailed", { failed: res.failed }),
          variant: "error",
        });
      } else if (res.failed > 0) {
        notifyPaseo({
          title: t("pluginTitle"),
          body: t("toastRefreshedPartial", { refreshed: res.refreshed, failed: res.failed }),
          variant: "error",
        });
      } else {
        notifyPaseo({
          title: t("pluginTitle"),
          body: t("toastRefreshedAll", { count: res.refreshed }),
          variant: "success",
        });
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
    onSuccess() {
      clearInlineError();
    },
    onError: showMutationError,
  });
  const resizeWidgetMut = useMutation({
    mutationFn: resizeWidget,
    onSuccess() {
      clearInlineError();
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const updateWidgetMetaMut = useMutation({
    mutationFn: updateWidgetMeta,
    onSuccess() {
      clearInlineError();
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const reorderWidgetsMut = useMutation({
    mutationFn: reorderWidgets,
    onSuccess() {
      clearInlineError();
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const deleteWidgetMut = useMutation({
    mutationFn: deleteWidget,
    onSuccess() {
      notifyPaseo({
        title: t("pluginTitle"),
        body: t("toastDeleted"),
        variant: "info",
      });
      void queryClient.invalidateQueries({ queryKey: ["paseo-panel", "snapshot"] });
    },
    onError: showMutationError,
  });
  const installStarterMut = useMutation({
    mutationFn: installStarter,
    onSuccess(res) {
      const targetWidgetId = res.addedIds[0] ?? res.installedIds[0];
      if (res.addedIds.length === 0) {
        notifyPaseo({
          title: t("pluginTitle"),
          body: t("toastStarterAlreadyInstalled"),
          variant: "info",
          widgetId: targetWidgetId,
        });
      } else {
        notifyPaseo({
          title: t("pluginTitle"),
          body: t("toastStarterInstalled"),
          variant: "success",
          widgetId: targetWidgetId,
        });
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

  const postPendingFocus = useCallback(() => {
    if (!frameReadyRef.current || !snapshotQuery.data || !focusWidgetId) return;
    if (documentQuery.isPlaceholderData) return;
    const hasTarget = snapshotQuery.data.widgets.some((w) => w.id === focusWidgetId);
    if (!hasTarget && snapshotQuery.isFetching) return;
    const focusKey = `${focusWidgetId}::${focusBoard ?? ""}::${focusNonce ?? ""}`;
    if (lastSentFocusRef.current === focusKey) return;
    lastSentFocusRef.current = focusKey;
    const msg: HostToFrameMessage = {
      type: "focus_widget",
      widgetId: focusWidgetId,
      board: focusBoard,
      nonce: focusNonce,
    };
    frameRef.current?.postMessage(msg);
  }, [
    focusWidgetId,
    focusBoard,
    focusNonce,
    snapshotQuery.data,
    snapshotQuery.isFetching,
    documentQuery.isPlaceholderData,
  ]);

  // Reset ready flag when HTML document swaps
  const html = documentQuery.data?.html ?? "";
  useEffect(() => {
    frameReadyRef.current = false;
  }, [html]);

  useEffect(() => {
    postSync();
  }, [postSync]);

  useEffect(() => {
    postPendingFocus();
  }, [postPendingFocus]);

  const handleFrameMessage = useCallback(
    (raw: unknown) => {
      const parsed = FrameToHostMessageSchema.safeParse(raw);
      if (!parsed.success) return;
      const msg = parsed.data;
      switch (msg.type) {
        case "ready":
          frameReadyRef.current = true;
          postSync();
          postPendingFocus();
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
          setSettingsOpen(false);
          setInspectId(msg.id);
          break;
        case "open_settings":
          setInspectId(null);
          setSettingsOpen(true);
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
          notifyPaseo({
            title: msg.title,
            body: msg.message,
            variant: msg.variant ?? "info",
            widgetId: msg.widgetId,
            key: msg.key,
          });
          break;
      }
    },
    [
      postSync,
      postPendingFocus,
      refreshWidgetMut,
      refreshAllMut,
      setWidgetStateMut,
      resizeWidgetMut,
      updateWidgetMetaMut,
      geocode,
      reorderWidgetsMut,
      deleteWidgetMut,
      installStarterMut,
      notifyPaseo,
    ],
  );

  const handleFrameError = useCallback(
    (event: HtmlFrameErrorEvent) => {
      if (event.type === "script" || event.type === "load") {
        notifyPaseo({
          title: t("pluginTitle"),
          body: event.message,
          variant: "error",
        });
      }
    },
    [notifyPaseo, t],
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
            clearInlineError();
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
      {inlineError ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.errorBanner,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.statusDanger,
            },
          ]}
        >
          <Icon name="AlertTriangle" size={16} color={theme.colors.statusDanger} />
          <Text
            style={[
              styles.errorBannerText,
              {
                color: theme.colors.statusDanger,
                fontSize: theme.fontSize?.sm ?? 13,
              },
            ]}
          >
            {inlineError}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("dismissError")}
            onPress={clearInlineError}
            hitSlop={8}
            style={styles.errorBannerDismiss}
          >
            <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      ) : null}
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
      <PanelSettingsModal
        theme={theme}
        compact={compact}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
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
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorBannerText: {
    flex: 1,
  },
  errorBannerDismiss: {
    padding: 4,
  },
});
