import {
  type PluginSurfaceProps,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { panelSettings, type PanelSettings } from "../shared/settings";
import { panelTranslations } from "./i18n";

export function PanelSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(panelTranslations);
  const toast = useToast();
  const settings = useSettings(panelSettings);
  const [failedSaveCount, setFailedSaveCount] = useState(0);
  const lastReportedFailureRef = useRef(0);

  useEffect(() => {
    if (failedSaveCount === 0 || failedSaveCount === lastReportedFailureRef.current) {
      return;
    }
    if (settings.saving) {
      return;
    }
    lastReportedFailureRef.current = failedSaveCount;
    toast.show(settings.saveError || t("settingsSaveFailed"), { variant: "error" });
  }, [failedSaveCount, settings.saving, settings.saveError, toast, t]);

  const refreshOptions = [
    { label: t("refreshManual"), value: "0" },
    { label: t("refresh30s"), value: "30" },
    { label: t("refresh1m"), value: "60" },
    { label: t("refresh5m"), value: "300" },
    { label: t("refresh15m"), value: "900" },
    { label: t("refresh1h"), value: "3600" },
  ];

  if (settings.status !== "ready") {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.surface0 }]}>
        <Loading />
      </View>
    );
  }

  const values = settings.values;
  const revision = settings.revision;

  const patch = async (next: Partial<PanelSettings>) => {
    const ok = await settings.save({ ...values, ...next }, revision);
    if (ok) {
      toast.show(t("settingsSaved"), { variant: "success" });
    } else {
      setFailedSaveCount((count) => count + 1);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 16 : 24,
        gap: 20,
        maxWidth: 720,
      }}
    >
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
});
