import type { PluginTheme } from "@getpaseo/plugin";
import {
  type PluginSurfaceProps,
  useRpc,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Loading,
  Modal,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { sendTestNotificationRpc } from "../shared/rpc";
import type { NotificationSendResult } from "../shared/schema";
import { panelSettings, type PanelSettings } from "../shared/settings";
import { panelTranslations } from "./i18n";

export function PanelSettingsContent({ theme }: { theme: PluginTheme }) {
  const { t } = useTranslation(panelTranslations);
  const settings = useSettings(panelSettings);
  const sendTestNotification = useRpc(sendTestNotificationRpc);

  const [saveFailed, setSaveFailed] = useState(false);
  const [testResult, setTestResult] = useState<NotificationSendResult | null>(null);
  const [testErrorText, setTestErrorText] = useState<string | null>(null);
  const testAttemptSeqRef = useRef(0);
  const notificationsEnabledRef = useRef(true);
  const notificationsEnabled =
    settings.status === "ready" ? settings.values.enableNotifications : null;

  useEffect(() => {
    if (notificationsEnabled === null) return;
    notificationsEnabledRef.current = notificationsEnabled;
    if (!notificationsEnabled) {
      testAttemptSeqRef.current += 1;
      setTestResult(null);
      setTestErrorText(null);
    }
  }, [notificationsEnabled]);

  const testNotificationMut = useMutation({
    mutationFn: () =>
      sendTestNotification({
        title: t("testNotificationTitle"),
        body: t("testNotificationBody"),
      }),
    onMutate() {
      const seq = ++testAttemptSeqRef.current;
      setTestResult(null);
      setTestErrorText(null);
      return seq;
    },
    onSuccess(res, _variables, seq) {
      if (testAttemptSeqRef.current !== seq || !notificationsEnabledRef.current) return;
      setTestResult(res);
      if (res.status === "unavailable") {
        setTestErrorText(
          res.reason
            ? t("settingsTestStatusUnavailableReason", { reason: res.reason })
            : t("settingsTestStatusUnavailable"),
        );
      } else {
        setTestErrorText(null);
      }
    },
    onError(err, _variables, seq) {
      if (testAttemptSeqRef.current !== seq || !notificationsEnabledRef.current) return;
      setTestResult(null);
      setTestErrorText(err instanceof Error ? err.message : String(err));
    },
  });

  const refreshOptions = [
    { label: t("refreshManual"), value: "0" },
    { label: t("refresh30s"), value: "30" },
    { label: t("refresh1m"), value: "60" },
    { label: t("refresh5m"), value: "300" },
    { label: t("refresh15m"), value: "900" },
    { label: t("refresh1h"), value: "3600" },
  ];

  if (settings.status === "loading") {
    return (
      <View style={styles.stateBox}>
        <Loading />
      </View>
    );
  }

  if (settings.status === "error") {
    return (
      <View style={styles.stateBox}>
        <Text
          style={{
            color: theme.colors.statusDanger,
            fontSize: theme.fontSize?.sm ?? 13,
          }}
        >
          {settings.error}
        </Text>
      </View>
    );
  }

  if (settings.status === "invalid") {
    return (
      <View style={styles.sections}>
        <SettingsSection title={t("settingsTitle")}>
          <SettingsCard>
            <SettingsAction
              label={t("settingsInvalid")}
              hint={settings.error}
              actionLabel={t("settingsReset")}
              disabled={settings.saving}
              onPress={() => {
                void settings.reset();
              }}
            />
          </SettingsCard>
        </SettingsSection>
      </View>
    );
  }

  const values = settings.values;
  const revision = settings.revision;

  const patch = async (next: Partial<PanelSettings>) => {
    setSaveFailed(false);
    const ok = await settings.save({ ...values, ...next }, revision);
    if (!ok) {
      setSaveFailed(true);
    }
  };

  const inlineSaveError =
    !settings.saving && settings.saveError
      ? settings.saveError
      : saveFailed
        ? t("settingsSaveFailed")
        : null;

  let testStatusHint = values.enableNotifications
    ? t("settingsTestNotificationDesc")
    : t("settingsTestNotificationDisabledHint");
  if (values.enableNotifications && testResult) {
    switch (testResult.status) {
      case "sent":
        testStatusHint = t("settingsTestStatusSent");
        break;
      case "suppressed":
        testStatusHint = t("settingsTestStatusSuppressed");
        break;
      case "deduplicated":
        testStatusHint = t("settingsTestStatusDeduplicated");
        break;
      case "rate_limited":
        testStatusHint = t("settingsTestStatusRateLimited");
        break;
      case "disabled":
        testStatusHint = t("settingsTestNotificationDisabledHint");
        break;
      case "unavailable":
        testStatusHint = t("settingsTestNotificationDesc");
        break;
    }
  }

  return (
    <View style={styles.sections}>
      {inlineSaveError ? (
        <View
          style={[
            styles.errorBanner,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.statusDanger,
            },
          ]}
        >
          <Text
            style={{
              color: theme.colors.statusDanger,
              fontSize: theme.fontSize?.sm ?? 13,
            }}
          >
            {inlineSaveError}
          </Text>
        </View>
      ) : null}

      <SettingsSection title={t("settingsNotificationSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settingsEnableNotifications")}
            hint={t("settingsEnableNotificationsDesc")}
            value={values.enableNotifications}
            disabled={settings.saving}
            onValueChange={(enableNotifications) => void patch({ enableNotifications })}
          />
          <SettingsAction
            label={t("settingsTestNotification")}
            hint={testStatusHint}
            error={values.enableNotifications ? testErrorText : null}
            actionLabel={
              testNotificationMut.isPending
                ? t("settingsTestNotificationSending")
                : t("settingsTestNotificationAction")
            }
            disabled={
              !values.enableNotifications || settings.saving || testNotificationMut.isPending
            }
            onPress={() => testNotificationMut.mutate()}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settingsAgentSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settingsEnableTools")}
            hint={t("settingsEnableToolsDesc")}
            value={values.enableAgentTools}
            disabled={settings.saving}
            onValueChange={(enableAgentTools) => void patch({ enableAgentTools })}
          />
          <SettingsSwitch
            label={t("settingsInjectPrompt")}
            hint={t("settingsInjectPromptDesc")}
            value={values.injectAgentInstructions}
            disabled={settings.saving}
            onValueChange={(injectAgentInstructions) => void patch({ injectAgentInstructions })}
          />
          <SettingsSwitch
            label={t("settingsProactiveSuggestions")}
            hint={
              values.enableAgentTools && values.injectAgentInstructions
                ? t("settingsProactiveSuggestionsDesc")
                : t("settingsProactiveSuggestionsDisabledHint")
            }
            value={values.proactiveSuggestions}
            disabled={
              settings.saving || !values.enableAgentTools || !values.injectAgentInstructions
            }
            onValueChange={(proactiveSuggestions) => void patch({ proactiveSuggestions })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settingsRuntimeSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settingsEnableCommands")}
            hint={t("settingsEnableCommandsDesc")}
            value={values.enableCommandSources}
            disabled={settings.saving}
            onValueChange={(enableCommandSources) => void patch({ enableCommandSources })}
          />
          <SettingsSelect
            label={t("settingsDefaultRefresh")}
            hint={t("settingsDefaultRefreshDesc")}
            value={String(values.defaultRefreshIntervalSeconds)}
            options={refreshOptions}
            disabled={settings.saving}
            onValueChange={(val) =>
              void patch({ defaultRefreshIntervalSeconds: Number.parseInt(val, 10) || 0 })
            }
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

export function PanelSettingsModal({
  theme,
  compact,
  open,
  onOpenChange,
}: {
  theme: PluginTheme;
  compact: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation(panelTranslations);
  return (
    <Modal
      title={t("settingsModalTitle")}
      icon={<Icon name="Settings" size={16} color={theme.colors.accent} />}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Modal.Content
        style={compact ? undefined : styles.desktopModalBody}
        contentContainerStyle={[styles.sections, { padding: compact ? 16 : 20 }]}
      >
        {open ? <PanelSettingsContent theme={theme} /> : null}
      </Modal.Content>
    </Modal>
  );
}

export function PanelSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={[styles.screenContent, { padding: layout.compact ? 16 : 24 }]}
    >
      <PanelSettingsContent theme={theme} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  stateBox: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  sections: {
    gap: 20,
  },
  desktopModalBody: {
    maxHeight: 620,
  },
  screenContent: {
    gap: 20,
    maxWidth: 720,
    width: "100%",
  },
  errorBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
});
