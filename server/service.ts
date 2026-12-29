import type { PluginNotifications } from "@getpaseo/plugin/server";
import {
  normalizeBoardName,
  slugifyWidgetId,
  toWidgetLiveState,
  type LocationSearchResult,
  type NotificationSendResult,
  type PanelSnapshot,
  type PanelWatchEvent,
  type StarterTemplateId,
  type WidgetAlertRule,
  type WidgetDataSource,
  type WidgetRecord,
  type WidgetSettingField,
  type WidgetSize,
} from "../shared/schema";
import { DEFAULT_PANEL_SETTINGS, type PanelSettings } from "../shared/settings";
import {
  findUpgradeableStarter,
  getStarterWidget,
  STARTER_WIDGETS,
} from "../shared/starters";
import { compileWidgetTsx, TailwindCssCompiler } from "./compiler";
import { BoardDocumentBuilder } from "./document";
import { fetchWidgetDataSource, searchLocations } from "./fetcher";
import {
  dispatchPaseoNotification,
  evaluateWidgetAlerts,
  type EvaluatedWidgetAlert,
} from "./notifications";
import { PanelStorage } from "./storage";

export interface CreateWidgetInput {
  id?: string;
  title: string;
  description?: string;
  icon?: string;
  board?: string;
  size?: WidgetSize;
  code: string;
  source?: WidgetDataSource;
  settingsSchema?: WidgetSettingField[];
  alerts?: WidgetAlertRule[];
  refreshIntervalSeconds?: number;
  data?: unknown;
  state?: Record<string, unknown>;
  createdByAgentId?: string;
}

export interface UpdateWidgetInput {
  id: string;
  title?: string;
  description?: string;
  icon?: string;
  board?: string;
  size?: WidgetSize;
  code?: string;
  source?: WidgetDataSource;
  settingsSchema?: WidgetSettingField[];
  alerts?: WidgetAlertRule[];
  refreshIntervalSeconds?: number;
  data?: unknown;
  state?: Record<string, unknown>;
}

export interface UpdateWidgetMetaInput {
  id: string;
  title?: string;
  board?: string;
  size?: WidgetSize;
  refreshIntervalSeconds?: number;
}

function collectStatePaths(template: string | undefined, out: Set<string>): void {
  if (!template) return;
  for (const match of template.matchAll(/\{\{\s*state\.([a-zA-Z0-9_.-]+)\s*\}\}/g)) {
    out.add(match[1]);
  }
}

function getReferencedStatePaths(source: WidgetDataSource): string[] {
  const paths = new Set<string>();
  const scanReq = (req: { url: string; body?: string; headers?: Record<string, string> }) => {
    collectStatePaths(req.url, paths);
    collectStatePaths(req.body, paths);
    if (req.headers) {
      for (const v of Object.values(req.headers)) {
        collectStatePaths(v, paths);
      }
    }
  };
  if (source.kind === "http") {
    scanReq(source);
  } else if (source.kind === "multi_http") {
    for (const r of Object.values(source.requests)) {
      scanReq(r);
    }
  }
  return Array.from(paths);
}

function readStatePath(state: Record<string, unknown>, keyPath: string): unknown {
  let cur: unknown = state;
  for (const part of keyPath.split(".")) {
    if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function referencedStateChanged(
  source: WidgetDataSource,
  prevState: Record<string, unknown>,
  nextState: Record<string, unknown>,
): boolean {
  const paths = getReferencedStatePaths(source);
  if (paths.length === 0) return false;
  return paths.some((p) => readStatePath(prevState, p) !== readStatePath(nextState, p));
}

export class PanelService {
  private readonly storage: PanelStorage;
  private readonly tailwind: TailwindCssCompiler;
  private readonly documentBuilder: BoardDocumentBuilder;
  private readonly notifications?: PluginNotifications;
  private readonly listeners = new Set<(event: PanelWatchEvent) => void>();
  private settings: PanelSettings = DEFAULT_PANEL_SETTINGS;
  private codeRevision = 1;
  private dataRevision = 1;
  private cachedDoc: { codeRevision: number; html: string } | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly inflightRefresh = new Set<string>();
  private readonly pendingRefresh = new Set<string>();
  private readonly lastRefreshAttemptAt = new Map<string, number>();
  private disposed = false;

  constructor(options?: {
    storage?: PanelStorage;
    tailwind?: TailwindCssCompiler;
    pluginRoot?: string;
    notifications?: PluginNotifications;
  }) {
    this.storage = options?.storage ?? new PanelStorage();
    this.tailwind = options?.tailwind ?? new TailwindCssCompiler(options?.pluginRoot);
    this.documentBuilder = new BoardDocumentBuilder(this.tailwind);
    this.notifications = options?.notifications;
  }

  async init(): Promise<void> {
    await this.storage.init();
    // Recompile any stored widget missing compiledCode and upgrade unmodified v1 starters
    const widgets = this.storage.getAll();
    let changed = false;
    for (let i = 0; i < widgets.length; i += 1) {
      const w = widgets[i];
      const upgradedTpl = findUpgradeableStarter(w);
      if (upgradedTpl) {
        try {
          const compiled = await compileWidgetTsx(upgradedTpl.code);
          widgets[i] = {
            ...w,
            code: upgradedTpl.code,
            compiledCode: compiled.compiledCode,
            compileError: null,
            source: upgradedTpl.source,
            settingsSchema: upgradedTpl.settingsSchema,
            alerts: w.alerts && w.alerts.length > 0 ? w.alerts : upgradedTpl.alerts,
            state: { ...upgradedTpl.initialState, ...w.state },
            updatedAt: new Date().toISOString(),
          };
          changed = true;
          continue;
        } catch {
          // Keep existing widget if upgrade compilation unexpectedly fails
        }
      }
      if (!w.compiledCode && !w.compileError) {
        try {
          const compiled = await compileWidgetTsx(w.code);
          w.compiledCode = compiled.compiledCode;
          w.compileError = null;
          changed = true;
        } catch (err) {
          w.compileError = err instanceof Error ? err.message : String(err);
          changed = true;
        }
      }
    }
    if (changed) {
      await this.storage.saveAll(widgets);
    }
    this.startRefreshLoop();
  }

  applySettings(next: PanelSettings): void {
    this.settings = next;
  }

  getSettings(): PanelSettings {
    return this.settings;
  }

  async sendNotification(input: {
    title?: string;
    body: string;
    variant?: "info" | "success" | "error";
    widgetId?: string;
    board?: string;
    key?: string;
    kind?: "widget" | "alert" | "host" | "test";
  }): Promise<NotificationSendResult> {
    const normalizedWidgetId = input.widgetId?.trim() || undefined;
    const widget = normalizedWidgetId ? this.storage.getById(normalizedWidgetId) : undefined;
    const title = input.title?.trim() || widget?.title || "Panel";
    const board = input.board?.trim() || widget?.board;
    return dispatchPaseoNotification(
      this.notifications,
      this.settings.enableNotifications,
      {
        title,
        body: input.body,
        key: input.key,
        widgetId: widget?.id ?? normalizedWidgetId,
        board,
        variant: input.variant,
        kind: input.kind ?? (normalizedWidgetId ? "widget" : "host"),
      },
    );
  }

  async sendTestNotification(input?: {
    title?: string;
    body?: string;
  }): Promise<NotificationSendResult> {
    const firstWidget = this.storage.getAll()[0];
    return dispatchPaseoNotification(
      this.notifications,
      this.settings.enableNotifications,
      {
        title: input?.title?.trim() || "Paseo Panel",
        body:
          input?.body?.trim() ||
          (firstWidget
            ? `Test notification — tap to focus "${firstWidget.title}"`
            : "Test notification from Paseo Panel"),
        widgetId: firstWidget?.id,
        board: firstWidget?.board,
        variant: "info",
        kind: "test",
      },
    );
  }

  private async dispatchTriggeredAlerts(
    widget: Pick<WidgetRecord, "id" | "board">,
    alerts: EvaluatedWidgetAlert[],
  ): Promise<void> {
    if (this.disposed) return;
    for (const alert of alerts) {
      if (this.disposed) return;
      await dispatchPaseoNotification(
        this.notifications,
        this.settings.enableNotifications,
        {
          title: alert.title,
          body: alert.body,
          key: alert.key,
          widgetId: widget.id,
          board: widget.board,
          kind: "alert",
        },
      );
    }
  }

  subscribe(listener: (event: PanelWatchEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(reason: string, codeChanged: boolean): void {
    this.dataRevision += 1;
    if (codeChanged) {
      this.codeRevision += 1;
      this.cachedDoc = null;
    }
    if (this.listeners.size === 0 || this.disposed) return;
    const event: PanelWatchEvent = {
      type: "updated",
      reason,
      codeRevision: this.codeRevision,
      dataRevision: this.dataRevision,
      timestamp: new Date().toISOString(),
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Ignore broken listener
      }
    }
  }

  getSnapshot(): PanelSnapshot {
    const widgets = this.storage.getAll();
    const boardSet = new Set<string>(["main"]);
    for (const w of widgets) {
      boardSet.add(w.board);
    }
    return {
      codeRevision: this.codeRevision,
      dataRevision: this.dataRevision,
      boards: Array.from(boardSet),
      widgets: widgets.map(toWidgetLiveState),
    };
  }

  getWidget(id: string): WidgetRecord | null {
    return this.storage.getById(id) ?? null;
  }

  listWidgets(): WidgetRecord[] {
    return this.storage.getAll();
  }

  async getBoardDocument(): Promise<{
    html: string;
    codeRevision: number;
    dataRevision: number;
  }> {
    const snapshot = this.getSnapshot();
    if (!this.cachedDoc || this.cachedDoc.codeRevision !== this.codeRevision) {
      const html = await this.documentBuilder.buildHtml(this.storage.getAll(), snapshot);
      this.cachedDoc = { codeRevision: this.codeRevision, html };
    }
    return {
      html: this.cachedDoc.html,
      codeRevision: this.codeRevision,
      dataRevision: this.dataRevision,
    };
  }

  async createWidget(input: CreateWidgetInput): Promise<WidgetRecord> {
    const compiled = await compileWidgetTsx(input.code);

    const baseId = input.id ? slugifyWidgetId(input.id) : slugifyWidgetId(input.title);
    if (input.id && this.storage.getById(baseId)) {
      throw new Error(
        `A widget with id "${baseId}" already exists. Use panel_update_widget to update it or pick a new id.`,
      );
    }

    const source: WidgetDataSource = input.source ?? { kind: "static" };
    const defaultInterval =
      source.kind === "static" ? 0 : this.settings.defaultRefreshIntervalSeconds;
    const initialState = input.state ?? {};

    let initialData = input.data;
    let fetchedRefreshedAt: string | null = null;
    let initialLastError: string | null = null;
    let attemptedInitialFetch = false;

    // Fetch initial data immediately for non-static sources (best-effort so creation still succeeds if offline)
    if (source.kind !== "static" && initialData === undefined) {
      attemptedInitialFetch = true;
      try {
        const res = await fetchWidgetDataSource(source, {
          state: initialState,
          allowCommands: this.settings.enableCommandSources,
        });
        if (res.changed) {
          initialData = res.data;
          fetchedRefreshedAt = new Date().toISOString();
          initialLastError = null;
        }
      } catch (err) {
        initialLastError = err instanceof Error ? err.message : String(err);
      }
    }

    const latest = this.storage.getAll();
    let id = baseId;
    if (latest.some((w) => w.id === id)) {
      if (input.id) {
        throw new Error(
          `A widget with id "${id}" already exists. Use panel_update_widget to update it or pick a new id.`,
        );
      }
      const suffix = Date.now().toString(36).slice(-4);
      let candidate = `${baseId}-${suffix}`;
      let counter = 1;
      while (latest.some((w) => w.id === candidate)) {
        candidate = `${baseId}-${suffix}-${counter}`;
        counter += 1;
      }
      id = candidate;
    }

    const now = new Date().toISOString();
    const maxOrder = latest.reduce((m, w) => Math.max(m, w.order), -1);

    const record: WidgetRecord = {
      id,
      title: input.title.trim(),
      description: input.description?.trim(),
      icon: input.icon?.trim(),
      board: normalizeBoardName(input.board),
      size: input.size ?? "medium",
      order: maxOrder + 1,
      code: input.code,
      compiledCode: compiled.compiledCode,
      compiledCss: "",
      source,
      settingsSchema: input.settingsSchema,
      alerts: input.alerts,
      alertStates: undefined,
      refreshIntervalSeconds: input.refreshIntervalSeconds ?? defaultInterval,
      data: initialData,
      state: initialState,
      lastRefreshedAt: input.data !== undefined ? now : fetchedRefreshedAt,
      lastError: initialLastError,
      compileError: null,
      createdAt: now,
      updatedAt: now,
      createdByAgentId: input.createdByAgentId,
    };

    const alertEval = evaluateWidgetAlerts(record, {
      allowTrigger: this.settings.enableNotifications,
    });
    if (alertEval.statesChanged) {
      record.alertStates = alertEval.nextAlertStates;
    }

    if (attemptedInitialFetch) {
      this.lastRefreshAttemptAt.set(record.id, Date.now());
    }

    await this.storage.saveAll([...latest, record]);
    this.emit(`widget.created:${record.id}`, true);
    if (alertEval.triggered.length > 0) {
      await this.dispatchTriggeredAlerts(record, alertEval.triggered);
    }
    return record;
  }

  async updateWidget(input: UpdateWidgetInput): Promise<WidgetRecord> {
    const prev = this.storage.getById(input.id);
    if (!prev) {
      throw new Error(`Widget "${input.id}" not found.`);
    }

    let newlyCompiledCode: string | undefined;
    let codeChanged = false;

    if (input.code !== undefined && (input.code !== prev.code || !prev.compiledCode)) {
      const compiled = await compileWidgetTsx(input.code);
      newlyCompiledCode = compiled.compiledCode;
      codeChanged = true;
    }

    const nextSource = input.source ?? prev.source;
    const mergedState = input.state !== undefined ? { ...prev.state, ...input.state } : prev.state;

    const shouldFetch =
      nextSource.kind !== "static" &&
      input.data === undefined &&
      (input.source !== undefined ||
        (input.state !== undefined && referencedStateChanged(nextSource, prev.state, mergedState)));

    let fetched = false;
    let fetchSucceeded = false;
    let fetchedData: unknown;
    let fetchedRefreshedAt: string | null = null;
    let fetchedError: string | null = null;

    if (shouldFetch) {
      fetched = true;
      this.lastRefreshAttemptAt.set(input.id, Date.now());
      try {
        const res = await fetchWidgetDataSource(nextSource, {
          state: mergedState,
          allowCommands: this.settings.enableCommandSources,
        });
        if (res.changed) {
          fetchSucceeded = true;
          fetchedData = res.data;
          fetchedRefreshedAt = new Date().toISOString();
          fetchedError = null;
        }
      } catch (err) {
        fetchedError = err instanceof Error ? err.message : String(err);
      }
    }

    const latest = this.storage.getAll();
    const idx = latest.findIndex((w) => w.id === input.id);
    if (idx < 0) {
      this.lastRefreshAttemptAt.delete(input.id);
      throw new Error(`Widget "${input.id}" not found.`);
    }

    const current = latest[idx];
    const now = new Date().toISOString();
    const hasCodeInput = input.code !== undefined;
    const finalCode = hasCodeInput ? input.code! : current.code;
    const finalCompiledCode = hasCodeInput
      ? (newlyCompiledCode ?? prev.compiledCode)
      : current.compiledCode;
    const finalCompileError = hasCodeInput ? null : current.compileError;
    const didCodeChange = codeChanged || (hasCodeInput && finalCode !== current.code);

    let finalData = current.data;
    let finalLastRefreshedAt = current.lastRefreshedAt;
    let finalLastError = current.lastError;

    if (input.data !== undefined) {
      finalData = input.data;
      finalLastRefreshedAt = now;
      finalLastError = null;
    } else if (fetched) {
      this.lastRefreshAttemptAt.set(input.id, Date.now());
      if (fetchSucceeded) {
        finalData = fetchedData;
        finalLastRefreshedAt = fetchedRefreshedAt;
        finalLastError = null;
      } else if (fetchedError !== null) {
        finalLastError = fetchedError;
      }
    }

    const updated: WidgetRecord = {
      ...current,
      title: input.title !== undefined ? input.title.trim() : current.title,
      description: input.description !== undefined ? input.description.trim() : current.description,
      icon: input.icon !== undefined ? input.icon.trim() : current.icon,
      board: input.board !== undefined ? normalizeBoardName(input.board) : current.board,
      size: input.size ?? current.size,
      code: finalCode,
      compiledCode: finalCompiledCode,
      compileError: finalCompileError,
      source: input.source !== undefined ? input.source : current.source,
      settingsSchema:
        input.settingsSchema !== undefined ? input.settingsSchema : current.settingsSchema,
      alerts: input.alerts !== undefined ? input.alerts : current.alerts,
      alertStates: current.alertStates,
      refreshIntervalSeconds:
        input.refreshIntervalSeconds !== undefined
          ? input.refreshIntervalSeconds
          : current.refreshIntervalSeconds,
      data: finalData,
      state: input.state !== undefined ? { ...current.state, ...input.state } : current.state,
      lastRefreshedAt: finalLastRefreshedAt,
      lastError: finalLastError,
      updatedAt: now,
    };

    const alertEval = evaluateWidgetAlerts(updated, {
      allowTrigger: this.settings.enableNotifications,
    });
    if (alertEval.statesChanged) {
      updated.alertStates = alertEval.nextAlertStates;
    }

    latest[idx] = updated;
    await this.storage.saveAll(latest);
    this.emit(`widget.updated:${updated.id}`, didCodeChange);
    if (alertEval.triggered.length > 0) {
      await this.dispatchTriggeredAlerts(updated, alertEval.triggered);
    }
    return updated;
  }

  async updateWidgetData(id: string, data: unknown): Promise<WidgetRecord> {
    const widgets = this.storage.getAll();
    const idx = widgets.findIndex((w) => w.id === id);
    if (idx < 0) throw new Error(`Widget "${id}" not found.`);
    const now = new Date().toISOString();
    const nextRecord: WidgetRecord = {
      ...widgets[idx],
      data,
      lastRefreshedAt: now,
      lastError: null,
      updatedAt: now,
    };
    const alertEval = evaluateWidgetAlerts(nextRecord, {
      allowTrigger: this.settings.enableNotifications,
    });
    if (alertEval.statesChanged) {
      nextRecord.alertStates = alertEval.nextAlertStates;
    }
    widgets[idx] = nextRecord;
    await this.storage.saveAll(widgets);
    this.emit(`widget.data:${id}`, false);
    if (alertEval.triggered.length > 0) {
      await this.dispatchTriggeredAlerts(nextRecord, alertEval.triggered);
    }
    return widgets[idx];
  }

  async setWidgetState(id: string, state: Record<string, unknown>): Promise<boolean> {
    const widgets = this.storage.getAll();
    const idx = widgets.findIndex((w) => w.id === id);
    if (idx < 0) return false;
    const prev = widgets[idx];
    const now = new Date().toISOString();
    const updated: WidgetRecord = {
      ...prev,
      state,
      updatedAt: now,
    };
    const alertEval = evaluateWidgetAlerts(updated, {
      allowTrigger: this.settings.enableNotifications,
    });
    if (alertEval.statesChanged) {
      updated.alertStates = alertEval.nextAlertStates;
    }
    widgets[idx] = updated;
    await this.storage.saveAll(widgets);
    this.emit(`widget.state:${id}`, false);

    if (alertEval.triggered.length > 0) {
      void this.dispatchTriggeredAlerts(updated, alertEval.triggered).catch(() => {});
    }

    // If the widget's HTTP source interpolates {{state.*}} values and one of them changed, trigger a refresh
    if (referencedStateChanged(updated.source, prev.state, state)) {
      void this.refreshWidget(id).catch(() => {});
    }
    return true;
  }

  async updateWidgetMeta(input: UpdateWidgetMetaInput): Promise<boolean> {
    const widgets = this.storage.getAll();
    const idx = widgets.findIndex((w) => w.id === input.id);
    if (idx < 0) return false;
    const prev = widgets[idx];
    widgets[idx] = {
      ...prev,
      title: input.title !== undefined ? input.title.trim() || prev.title : prev.title,
      board: input.board !== undefined ? normalizeBoardName(input.board) : prev.board,
      size: input.size ?? prev.size,
      refreshIntervalSeconds:
        input.refreshIntervalSeconds !== undefined
          ? input.refreshIntervalSeconds
          : prev.refreshIntervalSeconds,
      updatedAt: new Date().toISOString(),
    };
    await this.storage.saveAll(widgets);
    this.emit(`widget.meta:${input.id}`, false);
    return true;
  }

  async searchLocations(
    query: string,
    language?: string,
    signal?: AbortSignal,
  ): Promise<LocationSearchResult[]> {
    return searchLocations(query, language, signal);
  }

  async resizeWidget(id: string, size: WidgetSize): Promise<boolean> {
    const widgets = this.storage.getAll();
    const idx = widgets.findIndex((w) => w.id === id);
    if (idx < 0) return false;
    widgets[idx] = { ...widgets[idx], size, updatedAt: new Date().toISOString() };
    await this.storage.saveAll(widgets);
    this.emit(`widget.resized:${id}`, false);
    return true;
  }

  async reorderWidgets(orderedIds: string[]): Promise<boolean> {
    const widgets = this.storage.getAll();
    const rank = new Map<string, number>();
    orderedIds.forEach((id, i) => rank.set(id, i));
    const sorted = [...widgets].sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb || a.order - b.order;
    });
    const reindexed = sorted.map((w, order) => ({ ...w, order }));
    await this.storage.saveAll(reindexed);
    this.emit("widget.reordered", false);
    return true;
  }

  async deleteWidget(id: string): Promise<boolean> {
    const widgets = this.storage.getAll();
    const next = widgets.filter((w) => w.id !== id);
    if (next.length === widgets.length) return false;
    this.lastRefreshAttemptAt.delete(id);
    this.pendingRefresh.delete(id);
    await this.storage.saveAll(next);
    this.emit(`widget.deleted:${id}`, true);
    return true;
  }

  async refreshWidget(
    id: string,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; error: string | null; lastRefreshedAt: string | null; data?: unknown }> {
    const existing = this.storage.getById(id);
    if (!existing) {
      return { ok: false, error: `Widget "${id}" not found.`, lastRefreshedAt: null };
    }
    if (existing.source.kind === "static") {
      return {
        ok: true,
        error: null,
        lastRefreshedAt: existing.lastRefreshedAt,
        data: existing.data,
      };
    }
    if (this.inflightRefresh.has(id)) {
      this.pendingRefresh.add(id);
      return {
        ok: true,
        error: existing.lastError,
        lastRefreshedAt: existing.lastRefreshedAt,
        data: existing.data,
      };
    }

    this.inflightRefresh.add(id);
    this.lastRefreshAttemptAt.set(id, Date.now());
    try {
      const res = await fetchWidgetDataSource(existing.source, {
        state: existing.state,
        allowCommands: this.settings.enableCommandSources,
        signal,
      });
      const now = new Date().toISOString();
      const widgets = this.storage.getAll();
      const idx = widgets.findIndex((w) => w.id === id);
      if (idx >= 0) {
        this.lastRefreshAttemptAt.set(id, Date.now());
        const nextRecord: WidgetRecord = {
          ...widgets[idx],
          data: res.changed ? res.data : widgets[idx].data,
          lastRefreshedAt: now,
          lastError: null,
          updatedAt: now,
        };
        const alertEval = evaluateWidgetAlerts(nextRecord, {
          allowTrigger: this.settings.enableNotifications,
        });
        if (alertEval.statesChanged) {
          nextRecord.alertStates = alertEval.nextAlertStates;
        }
        widgets[idx] = nextRecord;
        await this.storage.saveAll(widgets);
        this.emit(`widget.refreshed:${id}`, false);
        if (alertEval.triggered.length > 0) {
          await this.dispatchTriggeredAlerts(nextRecord, alertEval.triggered);
        }
      }
      return { ok: true, error: null, lastRefreshedAt: now, data: res.data };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const widgets = this.storage.getAll();
      const idx = widgets.findIndex((w) => w.id === id);
      if (idx >= 0) {
        this.lastRefreshAttemptAt.set(id, Date.now());
        widgets[idx] = {
          ...widgets[idx],
          lastError: errorMsg,
          updatedAt: new Date().toISOString(),
        };
        await this.storage.saveAll(widgets);
        this.emit(`widget.refresh_error:${id}`, false);
      }
      return {
        ok: false,
        error: errorMsg,
        lastRefreshedAt: existing.lastRefreshedAt,
      };
    } finally {
      this.inflightRefresh.delete(id);
      if (this.pendingRefresh.delete(id) && !this.disposed) {
        void this.refreshWidget(id).catch(() => {});
      }
    }
  }

  async refreshAll(): Promise<{ refreshed: number; failed: number }> {
    const targets = this.storage.getAll().filter((w) => w.source.kind !== "static");
    const results = await Promise.all(targets.map((w) => this.refreshWidget(w.id)));
    let refreshed = 0;
    let failed = 0;
    for (const r of results) {
      if (r.ok) refreshed += 1;
      else failed += 1;
    }
    return { refreshed, failed };
  }

  async installStarter(options: {
    templateId?: StarterTemplateId;
    all?: boolean;
  }): Promise<{ installedIds: string[]; addedIds: string[] }> {
    const templates = options.all
      ? STARTER_WIDGETS
      : options.templateId
        ? [getStarterWidget(options.templateId)].filter((t): t is NonNullable<typeof t> => Boolean(t))
        : [];

    // Compile all needed templates before reading the latest storage snapshot
    const compiledById = new Map<string, string>();
    for (const tpl of templates) {
      if (this.storage.getById(tpl.id)) continue;
      const compiled = await compileWidgetTsx(tpl.code);
      compiledById.set(tpl.id, compiled.compiledCode);
    }

    const latest = this.storage.getAll();
    const nextWidgets = [...latest];
    let maxOrder = latest.reduce((m, w) => Math.max(m, w.order), -1);
    const installedIds: string[] = [];
    const newlyCreatedIds: string[] = [];

    for (const tpl of templates) {
      const existing = nextWidgets.find((w) => w.id === tpl.id);
      if (existing) {
        installedIds.push(existing.id);
        continue;
      }
      const compiledCode = compiledById.get(tpl.id);
      if (compiledCode === undefined) {
        continue;
      }
      const now = new Date().toISOString();
      maxOrder += 1;
      const record: WidgetRecord = {
        id: tpl.id,
        title: tpl.title,
        description: tpl.description,
        icon: tpl.icon,
        board: normalizeBoardName(tpl.board),
        size: tpl.size,
        order: maxOrder,
        code: tpl.code,
        compiledCode,
        compiledCss: "",
        source: tpl.source,
        settingsSchema: tpl.settingsSchema,
        alerts: tpl.alerts,
        alertStates: undefined,
        refreshIntervalSeconds: tpl.refreshIntervalSeconds,
        data: undefined,
        state: { ...tpl.initialState },
        lastRefreshedAt: null,
        lastError: null,
        compileError: null,
        createdAt: now,
        updatedAt: now,
      };
      nextWidgets.push(record);
      installedIds.push(record.id);
      newlyCreatedIds.push(record.id);
    }

    if (newlyCreatedIds.length > 0) {
      await this.storage.saveAll(nextWidgets);
      this.emit(`starters.installed:${newlyCreatedIds.join(",")}`, true);
      // Kick off live data fetches in parallel without blocking the UI click response
      for (const id of newlyCreatedIds) {
        void this.refreshWidget(id).catch(() => {});
      }
    }

    return { installedIds, addedIds: newlyCreatedIds };
  }

  private startRefreshLoop(): void {
    if (this.pollTimer || this.disposed) return;
    this.pollTimer = setInterval(() => {
      if (this.disposed) return;
      const now = Date.now();
      const due = this.storage.getAll().filter((w) => {
        if (w.source.kind === "static" || w.refreshIntervalSeconds <= 0) return false;
        if (this.inflightRefresh.has(w.id)) return false;
        const refreshedTs = w.lastRefreshedAt ? new Date(w.lastRefreshedAt).getTime() : 0;
        const lastTs = Math.max(
          Number.isFinite(refreshedTs) ? refreshedTs : 0,
          this.lastRefreshAttemptAt.get(w.id) ?? 0,
        );
        if (lastTs === 0) return true;
        const elapsedSec = (now - lastTs) / 1000;
        return elapsedSec >= w.refreshIntervalSeconds;
      });
      for (const w of due) {
        void this.refreshWidget(w.id).catch(() => {});
      }
    }, 10_000);
    if (typeof this.pollTimer.unref === "function") {
      this.pollTimer.unref();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.lastRefreshAttemptAt.clear();
    this.pendingRefresh.clear();
    this.listeners.clear();
  }
}
