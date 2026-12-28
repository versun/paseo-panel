import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Loading, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getWidgetDetailRpc } from "../shared/rpc";
import { panelTranslations } from "./i18n";

interface WidgetInspectModalProps {
  widgetId: string | null;
  theme: PluginTheme;
  onClose: () => void;
  onRefresh: (id: string) => void;
  onDelete: (id: string) => void;
}

export function WidgetInspectModal({
  widgetId,
  theme,
  onClose,
  onRefresh,
  onDelete,
}: WidgetInspectModalProps) {
  const { t } = useTranslation(panelTranslations);
  const getDetail = useRpc(getWidgetDetailRpc);

  const detailQuery = useQuery({
    queryKey: ["paseo-panel", "widget-detail", widgetId],
    queryFn: () => getDetail({ id: widgetId! }),
    enabled: Boolean(widgetId),
  });

  const widget = detailQuery.data ?? null;
  const baseFont = theme.fontSize?.base ?? 14;
  const smFont = theme.fontSize?.sm ?? 12;
  const codeFont = theme.fontSize?.code ?? 12;

  return (
    <Modal
      open={Boolean(widgetId)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={widget ? `${widget.title} (${widget.id})` : t("inspectTitle")}
      icon={<Icon name="Code2" size={18} color={theme.colors.foreground} />}
    >
      <Modal.Content>
        {detailQuery.isLoading ? (
          <View style={styles.loadingBox}>
            <Loading />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: smFont, marginTop: 8 }}>
              {t("inspectLoading")}
            </Text>
          </View>
        ) : widget ? (
          <ScrollView style={{ maxHeight: 460 }}>
            <View style={styles.stack}>
              <View style={styles.section}>
                <Text style={[styles.label, { color: theme.colors.foregroundMuted, fontSize: smFont }]}>
                  {t("inspectMeta")}
                </Text>
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
                  ]}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: smFont }}>
                    ID: {widget.id} · Board: {widget.board} · Size: {widget.size} · Refresh:{" "}
                    {widget.refreshIntervalSeconds > 0 ? `${widget.refreshIntervalSeconds}s` : "manual"}
                  </Text>
                  {widget.lastRefreshedAt ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: smFont, marginTop: 4 }}>
                      Last refreshed: {widget.lastRefreshedAt}
                    </Text>
                  ) : null}
                  {widget.lastError ? (
                    <Text style={{ color: theme.colors.statusDanger, fontSize: smFont, marginTop: 4 }}>
                      Last error: {widget.lastError}
                    </Text>
                  ) : null}
                </View>
              </View>

              <View style={styles.section}>
                <Text style={[styles.label, { color: theme.colors.foregroundMuted, fontSize: smFont }]}>
                  {t("inspectSource")}
                </Text>
                <View
                  style={[
                    styles.codeBox,
                    { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
                  ]}
                >
                  <Text selectable style={{ color: theme.colors.foreground, fontSize: codeFont }}>
                    {JSON.stringify(widget.source, null, 2)}
                  </Text>
                </View>
              </View>

              <View style={styles.section}>
                <Text style={[styles.label, { color: theme.colors.foregroundMuted, fontSize: smFont }]}>
                  {t("inspectData")}
                </Text>
                <View
                  style={[
                    styles.codeBox,
                    { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
                  ]}
                >
                  <Text selectable style={{ color: theme.colors.foreground, fontSize: codeFont }}>
                    {widget.data !== undefined
                      ? JSON.stringify(widget.data, null, 2).slice(0, 4000)
                      : t("inspectNoData")}
                  </Text>
                </View>
              </View>

              <View style={styles.section}>
                <Text style={[styles.label, { color: theme.colors.foregroundMuted, fontSize: smFont }]}>
                  {t("inspectCode")}
                </Text>
                <View
                  style={[
                    styles.codeBox,
                    { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
                  ]}
                >
                  <Text selectable style={{ color: theme.colors.foreground, fontSize: codeFont }}>
                    {widget.code}
                  </Text>
                </View>
              </View>

              <View style={styles.actionsRow}>
                {widget.source.kind !== "static" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onRefresh(widget.id)}
                    style={[
                      styles.btn,
                      { backgroundColor: theme.colors.surface2, borderColor: theme.colors.border },
                    ]}
                  >
                    <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
                    <Text style={{ color: theme.colors.foreground, fontSize: baseFont - 1 }}>
                      {t("inspectRefresh")}
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onDelete(widget.id);
                    onClose();
                  }}
                  style={[
                    styles.btn,
                    { backgroundColor: theme.colors.surface2, borderColor: theme.colors.statusDanger },
                  ]}
                >
                  <Icon name="Trash2" size={14} color={theme.colors.statusDanger} />
                  <Text style={{ color: theme.colors.statusDanger, fontSize: baseFont - 1 }}>
                    {t("inspectDelete")}
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  loadingBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
  },
  stack: {
    gap: 14,
    paddingBottom: 8,
  },
  section: {
    gap: 6,
  },
  label: {
    fontWeight: "600",
  },
  card: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  codeBox: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingTop: 4,
  },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
});
