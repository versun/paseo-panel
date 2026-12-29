import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as HeroUI from "@heroui/react";
import {
  Alert,
  Button,
  Card,
  Chip,
  Input,
  Label,
  Separator,
  Switch,
  Tabs,
} from "@heroui/react";
import {
  AlertCircle,
  Check,
  CloudSun,
  Code2,
  Cpu,
  GripHorizontal,
  LayoutGrid,
  Plus,
  RefreshCw,
  Settings,
  Sliders,
  Sparkles,
  Timer,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import type { FrameToHostMessage, HostToFrameMessage, PanelThemeTokens } from "../shared/bridge";
import { computeResizePreview, PANEL_GRID_AUTO_FLOW } from "../shared/layout";
import type {
  LocationSearchResult,
  PanelSnapshot,
  StarterTemplateId,
  WidgetLiveState,
  WidgetSettingField,
  WidgetSize,
} from "../shared/schema";
import { lucideProxy } from "./icons";
import * as WidgetSdk from "./widget-sdk";
import { WidgetIcon, WidgetProvider, formatRelativeTime } from "./widget-sdk";

type WidgetFactory = (
  require: (id: string) => unknown,
  exports: Record<string, unknown>,
  module: { exports: Record<string, unknown> },
) => void;

declare global {
  interface Window {
    __PASEO_PANEL_WIDGETS__?: Record<string, WidgetFactory>;
    __PASEO_PANEL_MODULES__?: Record<string, unknown>;
    __PASEO_PANEL_INITIAL__?: {
      snapshot: PanelSnapshot;
      theme?: PanelThemeTokens;
      locale?: string;
      compact?: boolean;
      isWorkspacePanel?: boolean;
    };
  }
}

const MODULE_REGISTRY: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "@heroui/react": HeroUI,
  "@paseo-panel/ui": WidgetSdk,
  "lucide-react": lucideProxy,
};

window.__PASEO_PANEL_MODULES__ = MODULE_REGISTRY;

function panelRequire(id: string): unknown {
  if (id in MODULE_REGISTRY) return MODULE_REGISTRY[id];
  throw new Error(
    `Unsupported module "${id}". Available modules: react, @heroui/react, @paseo-panel/ui, lucide-react.`,
  );
}

function postToHost(message: FrameToHostMessage): void {
  try {
    window.parent.postMessage(message, "*");
  } catch {
    // Ignore outside frame
  }
}

function applyThemeTokens(theme: PanelThemeTokens): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme.isDark);
  root.classList.toggle("light", !theme.isDark);
  root.dataset.theme = theme.isDark ? "dark" : "light";
  root.style.colorScheme = theme.isDark ? "dark" : "light";

  root.style.setProperty("--background", theme.surface0);
  root.style.setProperty("--surface", theme.surface1);
  root.style.setProperty("--surface-secondary", theme.surface2);
  root.style.setProperty("--surface-tertiary", theme.surface2);
  root.style.setProperty("--overlay", theme.surface1);
  root.style.setProperty("--foreground", theme.foreground);
  root.style.setProperty("--surface-foreground", theme.foreground);
  root.style.setProperty("--overlay-foreground", theme.foreground);
  root.style.setProperty("--muted", theme.foregroundMuted);
  root.style.setProperty("--border", theme.border);
  root.style.setProperty("--separator", theme.border);
  root.style.setProperty("--accent", theme.accent);
  if (theme.success) root.style.setProperty("--success", theme.success);
  if (theme.warning) root.style.setProperty("--warning", theme.warning);
  if (theme.danger) root.style.setProperty("--danger", theme.danger);
}

interface WidgetComponentResult {
  Component: React.ComponentType<WidgetSdk.WidgetRuntimeContextValue> | null;
  SettingsComponent: React.ComponentType<WidgetSdk.WidgetRuntimeContextValue> | null;
  error: string | null;
}

const resolvedComponentCache = new Map<string, WidgetComponentResult>();

function resolveWidgetComponent(widgetId: string, factory?: WidgetFactory): WidgetComponentResult {
  if (!factory) {
    return { Component: null, SettingsComponent: null, error: "Widget module is not loaded yet." };
  }
  const cacheKey = widgetId;
  const cached = resolvedComponentCache.get(cacheKey);
  if (cached) return cached;

  try {
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    factory(panelRequire, mod.exports, mod);
    const exported = (mod.exports as { default?: unknown }).default ?? mod.exports;
    const settingsExport = (mod.exports as { Settings?: unknown }).Settings;
    if (typeof exported !== "function") {
      const res: WidgetComponentResult = {
        Component: null,
        SettingsComponent: null,
        error: "Widget must export a default React component function.",
      };
      resolvedComponentCache.set(cacheKey, res);
      return res;
    }
    const res: WidgetComponentResult = {
      Component: exported as React.ComponentType<WidgetSdk.WidgetRuntimeContextValue>,
      SettingsComponent:
        typeof settingsExport === "function"
          ? (settingsExport as React.ComponentType<WidgetSdk.WidgetRuntimeContextValue>)
          : null,
      error: null,
    };
    resolvedComponentCache.set(cacheKey, res);
    return res;
  } catch (err) {
    const res: WidgetComponentResult = {
      Component: null,
      SettingsComponent: null,
      error: err instanceof Error ? err.message : String(err),
    };
    resolvedComponentCache.set(cacheKey, res);
    return res;
  }
}

class WidgetErrorBoundary extends React.Component<
  { widgetId: string; children: React.ReactNode; onInspect: () => void },
  { error: string | null }
> {
  constructor(props: { widgetId: string; children: React.ReactNode; onInspect: () => void }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  componentDidUpdate(prevProps: { widgetId: string }) {
    if (prevProps.widgetId !== this.props.widgetId && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col justify-between gap-2">
          <Alert status="danger" className="p-3">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title className="text-xs">Widget render error</Alert.Title>
              <Alert.Description className="text-[11px] line-clamp-3">
                {this.state.error}
              </Alert.Description>
            </Alert.Content>
          </Alert>
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" onPress={this.props.onInspect}>
              <Code2 className="size-3.5" />
              Inspect
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const SIZE_ORDER: WidgetSize[] = ["small", "medium", "large", "wide"];
const SIZE_SHORT: Record<WidgetSize, string> = {
  small: "S",
  medium: "M",
  large: "L",
  wide: "W",
};

function sizeDisplayLabel(size: WidgetSize, isZh: boolean): string {
  switch (size) {
    case "small":
      return isZh ? "小尺寸 · 1×1" : "Small · 1×1";
    case "medium":
      return isZh ? "中尺寸 · 2×1" : "Medium · 2×1";
    case "large":
      return isZh ? "大尺寸 · 2×2" : "Large · 2×2";
    case "wide":
      return isZh ? "宽横幅 · 4×1" : "Wide · 4×1";
  }
}

function nextSize(size: WidgetSize): WidgetSize {
  const idx = SIZE_ORDER.indexOf(size);
  return SIZE_ORDER[(idx + 1) % SIZE_ORDER.length];
}

function sizeGridClass(size: WidgetSize, narrow: boolean): string {
  if (narrow) {
    switch (size) {
      case "small":
        return "col-span-1 row-span-1";
      case "medium":
        return "col-span-2 row-span-1";
      case "large":
        return "col-span-2 row-span-2";
      case "wide":
        return "col-span-2 row-span-1";
    }
  }
  switch (size) {
    case "small":
      return "col-span-1 row-span-1";
    case "medium":
      return "col-span-2 row-span-1";
    case "large":
      return "col-span-2 row-span-2";
    case "wide":
      return "col-span-2 md:col-span-4 row-span-1";
  }
}

interface DragVisualState {
  widgetId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ResizeVisualState {
  widgetId: string;
  originLeft: number;
  originTop: number;
  currentWidth: number;
  currentHeight: number;
  snappedWidth: number;
  snappedHeight: number;
  previewSize: WidgetSize;
  initialSize: WidgetSize;
}

interface WidgetTileProps {
  widget: WidgetLiveState;
  narrow: boolean;
  editMode: boolean;
  isDark: boolean;
  locale: string;
  isZh: boolean;
  isRefreshing: boolean;
  isHighlighted: boolean;
  dragVisual: DragVisualState | null;
  isResizing: boolean;
  registerTileRef: (id: string, el: HTMLDivElement | null) => void;
  onStartDrag: (widgetId: string, e: React.PointerEvent, fromHandle: boolean) => void;
  onStartResize: (widget: WidgetLiveState, e: React.PointerEvent) => void;
  onRefresh: () => void;
  onResize: (size: WidgetSize) => void;
  onOpenSettings: () => void;
  onDelete: () => void;
  onInspect: () => void;
  onStateChange: (nextState: Record<string, unknown>) => void;
  onSearchLocation: (query: string) => Promise<LocationSearchResult[]>;
}

function WidgetTile({
  widget,
  narrow,
  editMode,
  isDark,
  locale,
  isZh,
  isRefreshing,
  isHighlighted,
  dragVisual,
  isResizing,
  registerTileRef,
  onStartDrag,
  onStartResize,
  onRefresh,
  onResize,
  onOpenSettings,
  onDelete,
  onInspect,
  onStateChange,
  onSearchLocation,
}: WidgetTileProps) {
  const factories = window.__PASEO_PANEL_WIDGETS__ ?? {};
  const resolved = React.useMemo(
    () => resolveWidgetComponent(widget.id, factories[widget.id]),
    [widget.id, factories[widget.id]],
  );

  const stateRef = React.useRef(widget.state);
  stateRef.current = widget.state;

  const setState = React.useCallback(
    (
      patch:
        | Partial<Record<string, unknown>>
        | ((prev: Record<string, unknown>) => Record<string, unknown>),
    ) => {
      const prev = stateRef.current ?? {};
      const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      onStateChange(next);
    },
    [onStateChange],
  );

  const ctxValue: WidgetSdk.WidgetRuntimeContextValue = React.useMemo(
    () => ({
      id: widget.id,
      title: widget.title,
      description: widget.description,
      icon: widget.icon,
      size: widget.size,
      data: widget.data,
      state: widget.state,
      setState,
      refresh: onRefresh,
      isRefreshing,
      lastRefreshedAt: widget.lastRefreshedAt,
      lastError: widget.lastError,
      isDark,
      locale,
      openSettings: onOpenSettings,
      searchLocation: onSearchLocation,
      openUrl: (url: string) => postToHost({ type: "open_url", url }),
      notify: (
        message: string,
        variant?: "info" | "success" | "error",
        options?: WidgetSdk.WidgetNotifyOptions,
      ) =>
        postToHost({
          type: "notify",
          message,
          variant,
          widgetId: widget.id,
          title: options?.title,
          key: options?.key,
        }),
    }),
    [
      widget,
      setState,
      onRefresh,
      isRefreshing,
      isDark,
      locale,
      onOpenSettings,
      onSearchLocation,
    ],
  );

  const Component = resolved.Component;
  const effectiveError = widget.compileError ?? resolved.error;
  const relTime = formatRelativeTime(widget.lastRefreshedAt);
  const isDragging = dragVisual?.widgetId === widget.id;

  const handleCardPointerDown = (e: React.PointerEvent) => {
    if (!editMode) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-drag="true"]')) return;
    onStartDrag(widget.id, e, false);
  };

  const floatingCardStyle: React.CSSProperties | undefined = isDragging
    ? {
        position: "fixed",
        left: dragVisual.x,
        top: dragVisual.y,
        width: dragVisual.width,
        height: dragVisual.height,
        zIndex: 60,
        pointerEvents: "none",
        transform: "scale(1.02)",
        boxShadow: "0 20px 50px rgba(0, 0, 0, 0.32)",
      }
    : undefined;

  return (
    <div
      ref={(el) => registerTileRef(widget.id, el)}
      onPointerDown={handleCardPointerDown}
      className={`group relative ${sizeGridClass(widget.size, narrow)} min-w-0 min-h-0 ${
        editMode ? "select-none touch-none cursor-grab active:cursor-grabbing" : ""
      }`}
    >
      {isDragging ? (
        <div className="h-full w-full rounded-[22px] border-2 border-dashed border-accent/60 bg-accent/10 transition-all" />
      ) : null}

      <Card
        variant="default"
        style={floatingCardStyle}
        className={`relative flex h-full w-full flex-col overflow-hidden rounded-[22px] border bg-surface p-4 shadow-sm ${
          isDragging
            ? "border-accent ring-2 ring-accent/60 transition-none"
            : isResizing
              ? "border-accent ring-2 ring-accent/50 transition-all duration-150"
              : isHighlighted
                ? "border-accent ring-2 ring-accent shadow-lg transition-all duration-300"
                : editMode
                  ? "border-border/80 ring-1 ring-accent/50 transition-all duration-200"
                  : "border-border/80 hover:border-border hover:shadow-md transition-all duration-200"
        }`}
      >
        {isHighlighted ? (
          <div className="pointer-events-none absolute inset-0 z-30 rounded-[22px] ring-2 ring-accent animate-pulse" />
        ) : null}
        {/* Top-left subtle drag handle */}
        <button
          type="button"
          data-no-drag="true"
          title={isZh ? "按住拖动调整位置" : "Drag to move widget"}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.button !== 0) return;
            onStartDrag(widget.id, e, true);
          }}
          className={`absolute top-2.5 left-2.5 z-20 flex h-6 w-7 items-center justify-center rounded-full border border-border/60 bg-surface/90 text-muted backdrop-blur-md transition-opacity duration-150 touch-none cursor-grab active:cursor-grabbing hover:bg-surface-secondary hover:text-foreground ${
            editMode || isDragging
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          }`}
        >
          <GripHorizontal className="size-3.5" />
        </button>

        {/* Top-right quick actions bar */}
        <div
          data-no-drag="true"
          className={`absolute top-2.5 right-2.5 z-20 flex items-center gap-1 rounded-full bg-surface/90 px-1 py-0.5 backdrop-blur-md border border-border/60 transition-opacity duration-150 ${
            editMode
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          }`}
        >
          {widget.sourceKind !== "static" ? (
            <button
              type="button"
              title={
                relTime
                  ? isZh
                    ? `刷新数据（上次更新 ${relTime}）`
                    : `Refresh (updated ${relTime})`
                  : isZh
                    ? "刷新数据"
                    : "Refresh widget"
              }
              onClick={onRefresh}
              className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-surface-secondary hover:text-foreground transition-colors cursor-pointer"
            >
              <RefreshCw className={`size-3 ${isRefreshing ? "animate-spin text-accent" : ""}`} />
            </button>
          ) : null}
          <button
            type="button"
            title={isZh ? "组件设置" : "Widget settings"}
            onClick={onOpenSettings}
            className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-surface-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <Settings className="size-3" />
          </button>
          <button
            type="button"
            title={
              isZh
                ? `尺寸：${sizeDisplayLabel(widget.size, true)}（点击切换，或拖动右下角缩放）`
                : `Size: ${sizeDisplayLabel(widget.size, false)} (click to cycle, or drag bottom-right corner)`
            }
            onClick={() => onResize(nextSize(widget.size))}
            className="flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold text-muted hover:bg-surface-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            {SIZE_SHORT[widget.size]}
          </button>
          {editMode ? (
            <>
              <button
                type="button"
                title={isZh ? "查看源码与数据" : "Inspect code & data"}
                onClick={onInspect}
                className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-surface-secondary hover:text-foreground transition-colors cursor-pointer"
              >
                <Code2 className="size-3" />
              </button>
              <button
                type="button"
                title={isZh ? "删除组件" : "Remove widget"}
                onClick={onDelete}
                className="flex size-6 items-center justify-center rounded-full text-danger hover:bg-danger/15 transition-colors cursor-pointer"
              >
                <Trash2 className="size-3" />
              </button>
            </>
          ) : null}
        </div>

        {/* Widget body */}
        <div
          className={`flex-1 min-h-0 overflow-hidden select-text ${
            editMode ? "pointer-events-none" : ""
          }`}
        >
          {effectiveError ? (
            <div className="flex h-full flex-col justify-between gap-2 pointer-events-auto">
              <Alert status="danger" className="p-3">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title className="text-xs">{widget.title}</Alert.Title>
                  <Alert.Description className="text-[11px] line-clamp-3">
                    {effectiveError}
                  </Alert.Description>
                </Alert.Content>
              </Alert>
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onPress={onInspect}>
                  <Code2 className="size-3.5" />
                  Inspect
                </Button>
              </div>
            </div>
          ) : Component ? (
            <WidgetProvider value={ctxValue}>
              <WidgetErrorBoundary widgetId={widget.id} onInspect={onInspect}>
                <Component {...ctxValue} />
              </WidgetErrorBoundary>
            </WidgetProvider>
          ) : null}
        </div>

        {widget.lastError && !effectiveError ? (
          <div
            data-no-drag="true"
            title={widget.lastError}
            className="relative z-10 mr-6 mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-warning/10 px-2 py-1 text-[11px] text-warning"
          >
            <span className="inline-flex items-center gap-1 truncate">
              <AlertCircle className="size-3 shrink-0" />
              <span className="truncate">{widget.lastError}</span>
            </span>
            <button
              type="button"
              onClick={onRefresh}
              className="shrink-0 font-medium underline cursor-pointer"
            >
              {isZh ? "重试" : "Retry"}
            </button>
          </div>
        ) : null}

        {/* Bottom-right drag-to-resize corner handle */}
        <div
          data-no-drag="true"
          role="presentation"
          title={isZh ? "拖动右下角调整组件大小" : "Drag to resize widget"}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.button !== 0) return;
            onStartResize(widget, e);
          }}
          className={`absolute bottom-0 right-0 z-20 flex size-6 items-end justify-end p-1.5 touch-none cursor-nwse-resize text-muted/70 hover:text-accent transition-opacity duration-150 ${
            editMode || isResizing
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100"
          }`}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 11 11"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M9.5 3.5L3.5 9.5M9.5 7.2L7.2 9.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </Card>
    </div>
  );
}

const REFRESH_PRESETS: Array<{ seconds: number; en: string; zh: string }> = [
  { seconds: 0, en: "Manual", zh: "手动" },
  { seconds: 30, en: "30s", zh: "30秒" },
  { seconds: 60, en: "1m", zh: "1分钟" },
  { seconds: 300, en: "5m", zh: "5分钟" },
  { seconds: 900, en: "15m", zh: "15分钟" },
  { seconds: 3600, en: "1h", zh: "1小时" },
];

type TextSettingField = Extract<WidgetSettingField, { type: "text" }>;
type NumberSettingField = Extract<WidgetSettingField, { type: "number" }>;

function SchemaTextField({
  field,
  val,
  onCommit,
}: {
  field: TextSettingField;
  val: unknown;
  onCommit: (next: string) => void;
}) {
  const saved = val === undefined || val === null ? "" : String(val);
  const [draft, setDraft] = React.useState(saved);

  React.useEffect(() => {
    setDraft(saved);
  }, [saved]);

  const commit = () => {
    if (draft !== saved) {
      onCommit(draft);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs font-semibold text-foreground">{field.label}</Label>
      {field.description ? (
        <div className="text-[11px] text-muted">{field.description}</div>
      ) : null}
      <Input
        fullWidth
        variant="secondary"
        placeholder={field.placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
    </div>
  );
}

function SchemaNumberField({
  field,
  val,
  onCommit,
}: {
  field: NumberSettingField;
  val: unknown;
  onCommit: (next: number) => void;
}) {
  const saved = val === undefined || val === null ? "" : String(val);
  const [draft, setDraft] = React.useState(saved);

  React.useEffect(() => {
    setDraft(saved);
  }, [saved]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(saved);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(saved);
      return;
    }
    let clamped = parsed;
    if (field.min !== undefined) clamped = Math.max(field.min, clamped);
    if (field.max !== undefined) clamped = Math.min(field.max, clamped);
    setDraft(String(clamped));
    if (clamped !== val) {
      onCommit(clamped);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs font-semibold text-foreground">
        {field.label}
        {field.unit ? <span className="ml-1 font-normal text-muted">({field.unit})</span> : null}
      </Label>
      {field.description ? (
        <div className="text-[11px] text-muted">{field.description}</div>
      ) : null}
      <Input
        fullWidth
        variant="secondary"
        type="number"
        min={field.min}
        max={field.max}
        step={field.step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
    </div>
  );
}

function SchemaSettingsFields({
  fields,
  state,
  setState,
}: {
  fields: WidgetSettingField[];
  state: Record<string, unknown>;
  setState: (patch: Partial<Record<string, unknown>>) => void;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      {fields.map((field) => {
        const val = state[field.key];
        if (field.type === "boolean") {
          return (
            <div key={field.key} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">{field.label}</div>
                {field.description ? (
                  <div className="text-[11px] text-muted">{field.description}</div>
                ) : null}
              </div>
              <Switch
                aria-label={field.label}
                isSelected={Boolean(val)}
                onChange={(checked) => setState({ [field.key]: checked })}
              >
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
              </Switch>
            </div>
          );
        }

        if (field.type === "select") {
          return (
            <div key={field.key} className="flex flex-col gap-1.5">
              <Label className="text-xs font-semibold text-foreground">{field.label}</Label>
              {field.description ? (
                <div className="text-[11px] text-muted">{field.description}</div>
              ) : null}
              <div className="flex flex-wrap gap-1.5">
                {field.options.map((opt) => (
                  <Button
                    key={opt.value}
                    size="sm"
                    variant={String(val ?? "") === opt.value ? "primary" : "secondary"}
                    className="h-7 px-2.5 text-xs"
                    onPress={() => setState({ [field.key]: opt.value })}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>
          );
        }

        if (field.type === "number") {
          return (
            <SchemaNumberField
              key={field.key}
              field={field}
              val={val}
              onCommit={(num) => setState({ [field.key]: num })}
            />
          );
        }

        return (
          <SchemaTextField
            key={field.key}
            field={field}
            val={val}
            onCommit={(text) => setState({ [field.key]: text })}
          />
        );
      })}
    </div>
  );
}

interface WidgetSettingsModalProps {
  widget: WidgetLiveState;
  boards: string[];
  isDark: boolean;
  locale: string;
  isZh: boolean;
  isRefreshing: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onStateChange: (nextState: Record<string, unknown>) => void;
  onUpdateMeta: (patch: {
    title?: string;
    board?: string;
    size?: WidgetSize;
    refreshIntervalSeconds?: number;
  }) => void;
  onInspect: () => void;
  onDelete: () => void;
  onSearchLocation: (query: string) => Promise<LocationSearchResult[]>;
}

function WidgetSettingsSheet({
  widget,
  boards,
  isDark,
  locale,
  isZh,
  isRefreshing,
  onClose,
  onRefresh,
  onStateChange,
  onUpdateMeta,
  onInspect,
  onDelete,
  onSearchLocation,
}: WidgetSettingsModalProps) {
  const factories = window.__PASEO_PANEL_WIDGETS__ ?? {};
  const resolved = React.useMemo(
    () => resolveWidgetComponent(widget.id, factories[widget.id]),
    [widget.id, factories[widget.id]],
  );

  const SettingsComponent = resolved.SettingsComponent;
  const hasSchemaFields = Boolean(widget.settingsSchema && widget.settingsSchema.length > 0);
  const hasCustomSettings = Boolean(SettingsComponent || hasSchemaFields);

  const [activeTab, setActiveTab] = React.useState<"widget" | "general">(
    hasCustomSettings ? "widget" : "general",
  );
  const [titleDraft, setTitleDraft] = React.useState(widget.title);
  const [boardDraft, setBoardDraft] = React.useState(widget.board);

  React.useEffect(() => {
    setTitleDraft(widget.title);
    setBoardDraft(widget.board);
  }, [widget.id, widget.title, widget.board]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const stateRef = React.useRef(widget.state);
  stateRef.current = widget.state;

  const setState = React.useCallback(
    (
      patch:
        | Partial<Record<string, unknown>>
        | ((prev: Record<string, unknown>) => Record<string, unknown>),
    ) => {
      const prev = stateRef.current ?? {};
      const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      onStateChange(next);
    },
    [onStateChange],
  );

  const ctxValue: WidgetSdk.WidgetRuntimeContextValue = React.useMemo(
    () => ({
      id: widget.id,
      title: widget.title,
      description: widget.description,
      icon: widget.icon,
      size: widget.size,
      data: widget.data,
      state: widget.state,
      setState,
      refresh: onRefresh,
      isRefreshing,
      lastRefreshedAt: widget.lastRefreshedAt,
      lastError: widget.lastError,
      isDark,
      locale,
      openSettings: () => {},
      searchLocation: onSearchLocation,
      openUrl: (url: string) => postToHost({ type: "open_url", url }),
      notify: (
        message: string,
        variant?: "info" | "success" | "error",
        options?: WidgetSdk.WidgetNotifyOptions,
      ) =>
        postToHost({
          type: "notify",
          message,
          variant,
          widgetId: widget.id,
          title: options?.title,
          key: options?.key,
        }),
    }),
    [widget, setState, onRefresh, isRefreshing, isDark, locale, onSearchLocation],
  );

  const relTime = formatRelativeTime(widget.lastRefreshedAt);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== widget.title) {
      onUpdateMeta({ title: trimmed });
    }
  };

  const commitBoard = () => {
    const trimmed = boardDraft.trim();
    if (trimmed && trimmed !== widget.board) {
      onUpdateMeta({ board: trimmed });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-6 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Card
        variant="default"
        className="flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-[24px] border border-border bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <WidgetIcon name={widget.icon ?? "Settings"} className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-foreground">
                {widget.title}
              </div>
              <div className="truncate text-xs text-muted">
                {widget.sourceKind === "static"
                  ? isZh
                    ? "交互式本地组件"
                    : "Interactive local widget"
                  : relTime
                    ? isZh
                      ? `上次更新：${relTime}`
                      : `Updated ${relTime}`
                    : isZh
                      ? "尚未刷新"
                      : "Not refreshed yet"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {widget.sourceKind !== "static" ? (
              <Button
                size="sm"
                variant="secondary"
                isDisabled={isRefreshing}
                onPress={onRefresh}
              >
                <RefreshCw className={`size-3.5 ${isRefreshing ? "animate-spin text-accent" : ""}`} />
                {isZh ? "刷新" : "Refresh"}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              isIconOnly
              aria-label={isZh ? "关闭设置" : "Close settings"}
              onPress={onClose}
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* Section Tabs */}
        {hasCustomSettings ? (
          <div className="border-b border-border/60 px-5 py-2.5">
            <Tabs
              selectedKey={activeTab}
              onSelectionChange={(k) => setActiveTab(k === "general" ? "general" : "widget")}
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="Settings sections" className="h-8 p-0.5 text-xs">
                  <Tabs.Tab id="widget" className="px-3 py-1 text-xs">
                    {isZh ? "组件设置" : "Widget"}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="general" className="px-3 py-1 text-xs">
                    {isZh ? "外观与刷新" : "Layout & Refresh"}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          </div>
        ) : null}

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {widget.lastError ? (
            <Alert status="warning" className="p-3">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title className="text-xs">
                  {isZh ? "上次数据获取失败" : "Last refresh failed"}
                </Alert.Title>
                <Alert.Description className="text-[11px] break-words">
                  {widget.lastError}
                </Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}

          {hasCustomSettings && activeTab === "widget" ? (
            <div className="flex flex-col gap-4">
              {SettingsComponent ? (
                <WidgetProvider value={ctxValue}>
                  <WidgetErrorBoundary widgetId={`${widget.id}-settings`} onInspect={onInspect}>
                    <SettingsComponent {...ctxValue} />
                  </WidgetErrorBoundary>
                </WidgetProvider>
              ) : null}
              {hasSchemaFields && widget.settingsSchema ? (
                <SchemaSettingsFields
                  fields={widget.settingsSchema}
                  state={widget.state}
                  setState={setState}
                />
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-semibold text-foreground">
                  {isZh ? "组件名称" : "Widget Title"}
                </Label>
                <Input
                  fullWidth
                  variant="secondary"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitTitle();
                  }}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-semibold text-foreground">
                  {isZh ? "组件尺寸" : "Widget Size"}
                </Label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {SIZE_ORDER.map((sz) => (
                    <Button
                      key={sz}
                      size="sm"
                      variant={widget.size === sz ? "primary" : "secondary"}
                      className="h-8 text-xs"
                      onPress={() => onUpdateMeta({ size: sz })}
                    >
                      {sizeDisplayLabel(sz, isZh)}
                    </Button>
                  ))}
                </div>
              </div>

              {widget.sourceKind !== "static" ? (
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs font-semibold text-foreground">
                    {isZh ? "自动刷新频率" : "Auto-Refresh Interval"}
                  </Label>
                  <div className="flex flex-wrap gap-1.5">
                    {REFRESH_PRESETS.map((opt) => (
                      <Button
                        key={opt.seconds}
                        size="sm"
                        variant={
                          widget.refreshIntervalSeconds === opt.seconds ? "primary" : "secondary"
                        }
                        className="h-7 px-2.5 text-xs"
                        onPress={() => onUpdateMeta({ refreshIntervalSeconds: opt.seconds })}
                      >
                        {isZh ? opt.zh : opt.en}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-semibold text-foreground">
                  {isZh ? "所属面板" : "Board"}
                </Label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {boards.map((b) => (
                    <Button
                      key={b}
                      size="sm"
                      variant={widget.board === b ? "primary" : "secondary"}
                      className="h-7 px-2.5 text-xs capitalize"
                      onPress={() => {
                        setBoardDraft(b);
                        onUpdateMeta({ board: b });
                      }}
                    >
                      {b === "main" && isZh ? "主面板" : b}
                    </Button>
                  ))}
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <Input
                    fullWidth
                    variant="secondary"
                    value={boardDraft}
                    onChange={(e) => setBoardDraft(e.target.value)}
                    onBlur={commitBoard}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitBoard();
                    }}
                    placeholder={isZh ? "输入新面板名称…" : "Move to board name…"}
                  />
                  <Button size="sm" variant="secondary" onPress={commitBoard}>
                    {isZh ? "移动" : "Move"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-border/70 px-5 py-3">
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                onClose();
                onInspect();
              }}
            >
              <Code2 className="size-3.5" />
              {isZh ? "查看源码" : "Inspect"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-danger"
              onPress={() => {
                onClose();
                onDelete();
              }}
            >
              <Trash2 className="size-3.5" />
              {isZh ? "删除" : "Delete"}
            </Button>
          </div>
          <Button size="sm" variant="primary" onPress={onClose}>
            {isZh ? "完成" : "Done"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

const STARTER_CARDS: {
  id: StarterTemplateId;
  widgetId: string;
  title: string;
  zhTitle: string;
  desc: string;
  zhDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: "weather",
    widgetId: "weather-now",
    title: "Weather",
    zhTitle: "实时天气",
    desc: "Live Open-Meteo conditions & 5-day forecast",
    zhDesc: "实时气温、湿度、风速与 5 日天气预报",
    icon: CloudSun,
  },
  {
    id: "stocks",
    widgetId: "market-pulse",
    title: "Market Pulse",
    zhTitle: "行情监控",
    desc: "Live quotes with 24h changes & sparklines",
    zhDesc: "实时行情、24h 涨跌幅与走势迷你图",
    icon: TrendingUp,
  },
  {
    id: "pomodoro",
    widgetId: "focus-timer",
    title: "Focus Timer",
    zhTitle: "番茄专注",
    desc: "Interactive 25/5 Pomodoro timer with streaks",
    zhDesc: "25/5 分钟交互式专注倒计时组件",
    icon: Timer,
  },
  {
    id: "system",
    widgetId: "host-vitals",
    title: "Host Vitals",
    zhTitle: "主机监控",
    desc: "Live daemon CPU load, memory & uptime",
    zhDesc: "实时展示本机 CPU 负载、内存与运行时长",
    icon: Cpu,
  },
];

function BoardApp() {
  const initial = window.__PASEO_PANEL_INITIAL__;
  const [snapshot, setSnapshot] = React.useState<PanelSnapshot>(
    initial?.snapshot ?? { codeRevision: 0, dataRevision: 0, boards: ["main"], widgets: [] },
  );
  const [isDark, setIsDark] = React.useState<boolean>(initial?.theme?.isDark ?? true);
  const [locale, setLocale] = React.useState<string>(initial?.locale ?? "en");
  const [compact, setCompact] = React.useState<boolean>(initial?.compact ?? false);
  const [isWorkspacePanel, setIsWorkspacePanel] = React.useState<boolean>(
    initial?.isWorkspacePanel ?? false,
  );
  const [activeBoard, setActiveBoard] = React.useState<string>("main");
  const [editMode, setEditMode] = React.useState<boolean>(false);
  const [showPicker, setShowPicker] = React.useState<boolean>(false);
  const [settingsWidgetId, setSettingsWidgetId] = React.useState<string | null>(null);
  const [highlightedWidgetId, setHighlightedWidgetId] = React.useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = React.useState<{
    widgetId: string;
    board?: string;
    nonce: string;
  } | null>(null);
  const [installing, setInstalling] = React.useState<boolean>(false);
  const [refreshingIds, setRefreshingIds] = React.useState<Record<string, boolean>>({});
  const [viewportWidth, setViewportWidth] = React.useState<number>(() => window.innerWidth);

  // Drag-to-move & Drag-to-resize state
  const [dragVisual, setDragVisual] = React.useState<DragVisualState | null>(null);
  const [draftOrder, setDraftOrder] = React.useState<string[] | null>(null);
  const [resizeVisual, setResizeVisual] = React.useState<ResizeVisualState | null>(null);

  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const tileRefs = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const draftOrderRef = React.useRef<string[] | null>(null);
  const activeInteractionRef = React.useRef<"drag" | "resize" | null>(null);
  const suppressClickUntilRef = React.useRef<number>(0);

  // Pending daemon geocode promises
  const pendingGeocodeRef = React.useRef<
    Map<
      string,
      {
        resolve: (res: LocationSearchResult[]) => void;
        reject: (err: Error) => void;
        timer: number;
      }
    >
  >(new Map());

  const SAFETY_TIMEOUT_MS = 15_000;
  const refreshTimersRef = React.useRef<Map<string, number>>(new Map());
  const installTimerRef = React.useRef<number | null>(null);
  const highlightTimerRef = React.useRef<number | null>(null);
  const focusScrollFrameRef = React.useRef<number | null>(null);

  const clearRefreshTimers = React.useCallback(() => {
    for (const timer of refreshTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    refreshTimersRef.current.clear();
  }, []);

  const clearInstallTimer = React.useCallback(() => {
    if (installTimerRef.current !== null) {
      window.clearTimeout(installTimerRef.current);
      installTimerRef.current = null;
    }
  }, []);

  const scheduleRefreshReset = React.useCallback((id: string) => {
    const existing = refreshTimersRef.current.get(id);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      refreshTimersRef.current.delete(id);
      setRefreshingIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, SAFETY_TIMEOUT_MS);
    refreshTimersRef.current.set(id, timer);
  }, []);

  React.useEffect(() => {
    return () => {
      clearRefreshTimers();
      clearInstallTimer();
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      if (focusScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(focusScrollFrameRef.current);
        focusScrollFrameRef.current = null;
      }
      for (const entry of pendingGeocodeRef.current.values()) {
        window.clearTimeout(entry.timer);
      }
      pendingGeocodeRef.current.clear();
    };
  }, [clearRefreshTimers, clearInstallTimer]);

  const isZh = locale.toLowerCase().startsWith("zh");

  React.useEffect(() => {
    if (initial?.theme) applyThemeTokens(initial.theme);
  }, []);

  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Capture-phase click suppressor right after drag/resize release
  React.useEffect(() => {
    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("click", onClickCapture, true);
    return () => window.removeEventListener("click", onClickCapture, true);
  }, []);

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as HostToFrameMessage | undefined;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "sync") {
        setSnapshot(msg.snapshot);
        setIsDark(msg.theme.isDark);
        setLocale(msg.locale);
        setCompact(msg.compact);
        setIsWorkspacePanel(msg.isWorkspacePanel);
        applyThemeTokens(msg.theme);
        return;
      }
      if (msg.type === "refresh_done") {
        const targetId = msg.id;
        if (targetId) {
          const timer = refreshTimersRef.current.get(targetId);
          if (timer !== undefined) {
            window.clearTimeout(timer);
            refreshTimersRef.current.delete(targetId);
          }
          setRefreshingIds((prev) => {
            if (!prev[targetId]) return prev;
            const next = { ...prev };
            delete next[targetId];
            return next;
          });
        } else {
          clearRefreshTimers();
          setRefreshingIds({});
        }
        return;
      }
      if (msg.type === "install_done") {
        clearInstallTimer();
        setInstalling(false);
        return;
      }
      if (msg.type === "focus_widget") {
        setPendingFocus({
          widgetId: msg.widgetId,
          board: msg.board,
          nonce: msg.nonce ?? String(Date.now()),
        });
        return;
      }
      if (msg.type === "geocode_result") {
        const entry = pendingGeocodeRef.current.get(msg.requestId);
        if (entry) {
          window.clearTimeout(entry.timer);
          pendingGeocodeRef.current.delete(msg.requestId);
          if (msg.error) {
            entry.reject(new Error(msg.error));
          } else {
            entry.resolve(msg.results);
          }
        }
      }
    };
    window.addEventListener("message", onMessage);
    postToHost({ type: "ready" });
    return () => window.removeEventListener("message", onMessage);
  }, [clearRefreshTimers, clearInstallTimer]);

  const installedWidgetIds = React.useMemo(
    () => new Set(snapshot.widgets.map((w) => w.id)),
    [snapshot.widgets],
  );
  const allStartersInstalled = React.useMemo(
    () => STARTER_CARDS.every((c) => installedWidgetIds.has(c.widgetId)),
    [installedWidgetIds],
  );

  const boards = snapshot.boards.length > 0 ? snapshot.boards : ["main"];
  const effectiveBoard = boards.includes(activeBoard) ? activeBoard : boards[0];

  React.useEffect(() => {
    if (!pendingFocus) return;
    const targetWidget = snapshot.widgets.find((w) => w.id === pendingFocus.widgetId);
    if (!targetWidget) {
      if (pendingFocus.board && boards.includes(pendingFocus.board)) {
        setActiveBoard(pendingFocus.board);
      }
      setPendingFocus(null);
      return;
    }

    setShowPicker(false);
    setSettingsWidgetId(null);
    if (effectiveBoard !== targetWidget.board) {
      setActiveBoard(targetWidget.board);
      return;
    }

    setHighlightedWidgetId(targetWidget.id);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedWidgetId((curr) => (curr === targetWidget.id ? null : curr));
    }, 3200);

    if (focusScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(focusScrollFrameRef.current);
    }
    focusScrollFrameRef.current = window.requestAnimationFrame(() => {
      focusScrollFrameRef.current = null;
      const el = tileRefs.current.get(targetWidget.id);
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    setPendingFocus(null);
  }, [pendingFocus, snapshot.widgets, boards, effectiveBoard]);

  const sortedBoardWidgets = React.useMemo(
    () =>
      snapshot.widgets
        .filter((w) => w.board === effectiveBoard)
        .sort((a, b) => a.order - b.order),
    [snapshot.widgets, effectiveBoard],
  );

  const displayedWidgets = React.useMemo(() => {
    if (!draftOrder) return sortedBoardWidgets;
    const byId = new Map(sortedBoardWidgets.map((w) => [w.id, w]));
    const ordered: WidgetLiveState[] = [];
    for (const id of draftOrder) {
      const item = byId.get(id);
      if (item) {
        ordered.push(item);
        byId.delete(id);
      }
    }
    for (const rest of byId.values()) ordered.push(rest);
    return ordered;
  }, [sortedBoardWidgets, draftOrder]);

  const settingsWidget = React.useMemo(
    () => (settingsWidgetId ? snapshot.widgets.find((w) => w.id === settingsWidgetId) ?? null : null),
    [snapshot.widgets, settingsWidgetId],
  );

  const narrow = compact || isWorkspacePanel || viewportWidth < 680;
  const gridCols = narrow ? 2 : viewportWidth >= 768 ? 4 : 2;
  const rowHeight = narrow ? 176 : 186;
  const gridGap = 14;

  const registerTileRef = React.useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) tileRefs.current.set(id, el);
    else tileRefs.current.delete(id);
  }, []);

  const handleRefreshWidget = React.useCallback(
    (id: string) => {
      setRefreshingIds((prev) => ({ ...prev, [id]: true }));
      scheduleRefreshReset(id);
      postToHost({ type: "refresh_widget", id });
    },
    [scheduleRefreshReset],
  );

  const handleRefreshAll = React.useCallback(() => {
    clearRefreshTimers();
    const map: Record<string, boolean> = {};
    for (const w of sortedBoardWidgets) {
      if (w.sourceKind !== "static") {
        map[w.id] = true;
        scheduleRefreshReset(w.id);
      }
    }
    setRefreshingIds(map);
    postToHost({ type: "refresh_all" });
  }, [sortedBoardWidgets, clearRefreshTimers, scheduleRefreshReset]);

  const handleInstallAllStarters = React.useCallback(() => {
    clearInstallTimer();
    setInstalling(true);
    installTimerRef.current = window.setTimeout(() => {
      installTimerRef.current = null;
      setInstalling(false);
    }, SAFETY_TIMEOUT_MS);
    postToHost({ type: "install_all_starters" });
  }, [clearInstallTimer]);

  const commitOrder = React.useCallback(
    (boardOrderedIds: string[]) => {
      const otherIds = snapshot.widgets
        .filter((w) => w.board !== effectiveBoard)
        .sort((a, b) => a.order - b.order)
        .map((w) => w.id);
      const fullOrderedIds = [...boardOrderedIds, ...otherIds];
      const rank = new Map(fullOrderedIds.map((id, i) => [id, i]));
      setSnapshot((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w) => ({ ...w, order: rank.get(w.id) ?? w.order })),
      }));
      postToHost({ type: "reorder_widgets", orderedIds: fullOrderedIds });
    },
    [snapshot.widgets, effectiveBoard],
  );

  const handleResizeWidget = React.useCallback((id: string, size: WidgetSize) => {
    setSnapshot((prev) => ({
      ...prev,
      widgets: prev.widgets.map((w) => (w.id === id ? { ...w, size } : w)),
    }));
    postToHost({ type: "resize_widget", id, size });
  }, []);

  const handleUpdateWidgetMeta = React.useCallback(
    (
      id: string,
      patch: {
        title?: string;
        board?: string;
        size?: WidgetSize;
        refreshIntervalSeconds?: number;
      },
    ) => {
      setSnapshot((prev) => {
        const nextWidgets = prev.widgets.map((w) =>
          w.id === id
            ? {
                ...w,
                title: patch.title ?? w.title,
                board: patch.board ?? w.board,
                size: patch.size ?? w.size,
                refreshIntervalSeconds:
                  patch.refreshIntervalSeconds ?? w.refreshIntervalSeconds,
              }
            : w,
        );
        const boardSet = new Set<string>(["main"]);
        for (const w of nextWidgets) boardSet.add(w.board);
        return {
          ...prev,
          boards: Array.from(boardSet),
          widgets: nextWidgets,
        };
      });
      postToHost({ type: "update_widget_meta", id, ...patch });
    },
    [],
  );

  const handleStateChange = React.useCallback(
    (id: string, nextState: Record<string, unknown>) => {
      setSnapshot((prev) => ({
        ...prev,
        widgets: prev.widgets.map((w) => (w.id === id ? { ...w, state: nextState } : w)),
      }));
      postToHost({ type: "set_widget_state", id, state: nextState });
    },
    [],
  );

  const handleSearchLocation = React.useCallback(
    (query: string): Promise<LocationSearchResult[]> => {
      return new Promise((resolve, reject) => {
        const requestId = `geo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const timer = window.setTimeout(() => {
          pendingGeocodeRef.current.delete(requestId);
          reject(new Error(isZh ? "位置搜索超时，请重试" : "Location search timed out"));
        }, 10_000);
        pendingGeocodeRef.current.set(requestId, { resolve, reject, timer });
        postToHost({
          type: "geocode_request",
          requestId,
          query,
          language: locale,
        });
      });
    },
    [locale, isZh],
  );

  // Mouse / Pointer Drag-to-Reposition
  const handleStartDrag = React.useCallback(
    (widgetId: string, startEvent: React.PointerEvent, fromHandle: boolean) => {
      if (settingsWidgetId || resizeVisual || activeInteractionRef.current !== null) return;
      const tileEl = tileRefs.current.get(widgetId);
      if (!tileEl) return;
      activeInteractionRef.current = "drag";
      const pointerId = startEvent.pointerId;
      const captureTarget = startEvent.currentTarget as HTMLElement | null;
      const rect = tileEl.getBoundingClientRect();
      const startX = startEvent.clientX;
      const startY = startEvent.clientY;
      const offsetX = startX - rect.left;
      const offsetY = startY - rect.top;
      const initialIds = sortedBoardWidgets.map((w) => w.id);

      let activated = false;
      let lastSwapTime = 0;

      const cleanup = () => {
        if (activeInteractionRef.current === "drag") {
          activeInteractionRef.current = null;
        }
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("blur", onPointerUp);
        try {
          if (captureTarget?.hasPointerCapture?.(pointerId)) {
            captureTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore pointer capture release errors
        }
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          onCancel();
        }
      };

      const onCancel = () => {
        cleanup();
        setDragVisual(null);
        setDraftOrder(null);
        draftOrderRef.current = null;
      };

      const onPointerMove = (e: PointerEvent) => {
        if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
          onPointerUp();
          return;
        }
        const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
        if (!activated) {
          if (dist < (fromHandle ? 3 : 6)) return;
          activated = true;
          try {
            captureTarget?.setPointerCapture?.(pointerId);
          } catch {
            // Ignore pointer capture errors
          }
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
          draftOrderRef.current = initialIds;
          setDraftOrder(initialIds);
        }

        setDragVisual({
          widgetId,
          x: e.clientX - offsetX,
          y: e.clientY - offsetY,
          width: rect.width,
          height: rect.height,
        });

        const now = Date.now();
        if (now - lastSwapTime < 130) return;

        const currentOrder = draftOrderRef.current ?? initialIds;
        let hitId: string | null = null;
        for (const candidateId of currentOrder) {
          if (candidateId === widgetId) continue;
          const el = tileRefs.current.get(candidateId);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (
            e.clientX >= r.left &&
            e.clientX <= r.right &&
            e.clientY >= r.top &&
            e.clientY <= r.bottom
          ) {
            hitId = candidateId;
            break;
          }
        }

        if (hitId) {
          const fromIdx = currentOrder.indexOf(widgetId);
          const toIdx = currentOrder.indexOf(hitId);
          if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
            const nextOrder = [...currentOrder];
            const [moved] = nextOrder.splice(fromIdx, 1);
            nextOrder.splice(toIdx, 0, moved);
            draftOrderRef.current = nextOrder;
            setDraftOrder(nextOrder);
            lastSwapTime = now;
          }
        }
      };

      const onPointerUp = () => {
        cleanup();
        if (activated) {
          suppressClickUntilRef.current = Date.now() + 250;
          const finalOrder = draftOrderRef.current;
          setDragVisual(null);
          setDraftOrder(null);
          draftOrderRef.current = null;
          if (
            finalOrder &&
            finalOrder.some((id, idx) => id !== initialIds[idx])
          ) {
            commitOrder(finalOrder);
          }
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("blur", onPointerUp);
    },
    [settingsWidgetId, resizeVisual, sortedBoardWidgets, commitOrder],
  );

  // Mouse / Pointer Drag-to-Resize
  const handleStartResize = React.useCallback(
    (widget: WidgetLiveState, startEvent: React.PointerEvent) => {
      if (settingsWidgetId || dragVisual || activeInteractionRef.current !== null) return;
      const tileEl = tileRefs.current.get(widget.id);
      const gridEl = gridRef.current;
      if (!tileEl || !gridEl) return;

      activeInteractionRef.current = "resize";
      startEvent.preventDefault();
      const pointerId = startEvent.pointerId;
      const captureTarget = startEvent.currentTarget as HTMLElement | null;
      try {
        captureTarget?.setPointerCapture?.(pointerId);
      } catch {
        // Ignore pointer capture errors
      }
      const startRect = tileEl.getBoundingClientRect();

      document.body.style.userSelect = "none";
      document.body.style.cursor = "nwse-resize";

      let latestSize: WidgetSize = widget.size;

      setResizeVisual({
        widgetId: widget.id,
        originLeft: startRect.left,
        originTop: startRect.top,
        currentWidth: startRect.width,
        currentHeight: startRect.height,
        snappedWidth: startRect.width,
        snappedHeight: startRect.height,
        previewSize: widget.size,
        initialSize: widget.size,
      });

      const cleanup = () => {
        if (activeInteractionRef.current === "resize") {
          activeInteractionRef.current = null;
        }
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("blur", onPointerUp);
        window.removeEventListener("scroll", onScroll);
        try {
          if (captureTarget?.hasPointerCapture?.(pointerId)) {
            captureTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore pointer capture release errors
        }
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") onCancel();
      };

      const onCancel = () => {
        cleanup();
        setResizeVisual(null);
      };

      const onScroll = () => {
        const liveRect = tileEl.getBoundingClientRect();
        setResizeVisual((prev) =>
          prev
            ? {
                ...prev,
                originLeft: liveRect.left,
                originTop: liveRect.top,
              }
            : null,
        );
      };

      const onPointerMove = (e: PointerEvent) => {
        if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
          onPointerUp();
          return;
        }
        const liveRect = tileEl.getBoundingClientRect();
        const liveGridRect = gridEl.getBoundingClientRect();
        const preview = computeResizePreview({
          tileRect: liveRect,
          gridWidth: liveGridRect.width,
          viewportWidth: window.innerWidth,
          gridCols,
          rowHeight,
          gridGap,
          clientX: e.clientX,
          clientY: e.clientY,
        });

        latestSize = preview.previewSize;
        setResizeVisual({
          widgetId: widget.id,
          ...preview,
          initialSize: widget.size,
        });
      };

      const onPointerUp = () => {
        cleanup();
        suppressClickUntilRef.current = Date.now() + 250;
        setResizeVisual(null);
        if (latestSize !== widget.size) {
          handleResizeWidget(widget.id, latestSize);
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("blur", onPointerUp);
      window.addEventListener("scroll", onScroll, { passive: true });
    },
    [settingsWidgetId, dragVisual, gridCols, rowHeight, gridGap, handleResizeWidget],
  );

  return (
    <div className="min-h-screen w-full bg-background text-foreground selection:bg-accent/20">
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 px-4 py-4 sm:px-6 sm:py-5">
        {/* Top bar */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <LayoutGrid className="size-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-foreground">
                  {isZh ? "组件面板" : "Panel"}
                </h1>
                <Chip size="sm" variant="soft" color="default" className="h-5 px-2 text-[11px] tabular-nums">
                  {snapshot.widgets.length}
                </Chip>
              </div>
              {!narrow ? (
                <p className="text-xs text-muted">
                  {editMode
                    ? isZh
                      ? "按住组件拖动调整位置，拖动右下角调整大小，点击齿轮打开组件设置"
                      : "Drag widgets to reposition · Drag bottom-right corner to resize · Click gear for settings"
                    : isZh
                      ? "让任意 Agent 用 HeroUI 生成桌面小组件，支持拖拽排版与独立设置"
                      : "Ask any Paseo agent to build live HeroUI widgets · Drag to arrange or resize"}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {boards.length > 1 ? (
              <Tabs
                selectedKey={effectiveBoard}
                onSelectionChange={(k) => setActiveBoard(String(k))}
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="Boards" className="h-8 p-0.5 text-xs">
                    {boards.map((board) => (
                      <Tabs.Tab key={board} id={board} className="px-2.5 py-1 text-xs capitalize">
                        {board === "main" && isZh ? "主面板" : board}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    ))}
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            ) : null}

            {snapshot.widgets.length > 0 ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  aria-label={isZh ? "刷新全部" : "Refresh all"}
                  onPress={handleRefreshAll}
                >
                  <RefreshCw className="size-4" />
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => setShowPicker((v) => !v)}
                >
                  <Plus className="size-3.5" />
                  {!narrow ? (isZh ? "示例组件" : "Starters") : null}
                </Button>
                <Button
                  size="sm"
                  variant={editMode ? "primary" : "outline"}
                  onPress={() => setEditMode((v) => !v)}
                >
                  {editMode ? <Check className="size-3.5" /> : <Sliders className="size-3.5" />}
                  {editMode ? (isZh ? "完成" : "Done") : (isZh ? "编辑" : "Edit")}
                </Button>
              </>
            ) : null}

            <Button
              size="sm"
              variant="ghost"
              isIconOnly
              aria-label={isZh ? "设置" : "Settings"}
              onPress={() => postToHost({ type: "open_settings" })}
            >
              <Settings className="size-4" />
            </Button>
          </div>
        </header>

        {/* Quick starter drawer */}
        {showPicker && snapshot.widgets.length > 0 ? (
          <Card variant="secondary" className="rounded-2xl border border-border/70 p-3">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <span className="text-xs font-semibold text-foreground">
                {isZh ? "快速添加预设组件（或直接对话让 Agent 创建任意组件）" : "Add starter widgets (or ask any agent to create a custom one)"}
              </span>
              <Button size="sm" variant="ghost" onPress={() => setShowPicker(false)}>
                {isZh ? "收起" : "Close"}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STARTER_CARDS.map((card) => {
                const IconComp = card.icon;
                const installed = installedWidgetIds.has(card.widgetId);
                return (
                  <button
                    key={card.id}
                    type="button"
                    disabled={installed}
                    onClick={() => {
                      if (installed) return;
                      postToHost({ type: "install_starter", templateId: card.id });
                      setShowPicker(false);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border border-border/60 bg-surface p-2.5 text-left transition-colors ${
                      installed
                        ? "opacity-60 cursor-default"
                        : "hover:border-accent/60 hover:bg-surface-secondary/50 cursor-pointer"
                    }`}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
                      <IconComp className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {isZh ? card.zhTitle : card.title}
                        </span>
                        {installed ? (
                          <span className="shrink-0 rounded-full bg-surface-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            {isZh ? "已添加" : "Added"}
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate text-[11px] text-muted">
                        {isZh ? card.zhDesc : card.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        ) : null}

        {/* Main Bento Grid or Empty State */}
        {displayedWidgets.length === 0 ? (
          <Card
            variant="default"
            className="flex flex-col items-center gap-5 rounded-[26px] border border-border/70 bg-surface px-6 py-10 text-center"
          >
            <div className="flex size-14 items-center justify-center rounded-3xl bg-accent/15 text-accent">
              <Sparkles className="size-7" />
            </div>
            <div className="max-w-md space-y-1.5">
              <h2 className="text-lg font-semibold text-foreground">
                {isZh ? "你的 Agent 桌面组件面板" : "Your Agent Widget Panel"}
              </h2>
              <p className="text-sm text-muted">
                {isZh
                  ? "直接对 Paseo 里的任意 Agent 说：“帮我在面板里加一个上海天气组件” 或 “创建一个美股监控小组件”。所有组件自动采用统一的 HeroUI v3 设计体系。"
                  : "Ask any Paseo agent: \"Create a Tokyo weather widget on my panel\" or \"Build an AAPL & NVDA stock monitor widget\". Every widget renders with unified HeroUI v3 components."}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="primary"
                isDisabled={installing || allStartersInstalled}
                onPress={handleInstallAllStarters}
              >
                <Sparkles className={`size-4 ${installing ? "animate-spin" : ""}`} />
                {installing
                  ? isZh
                    ? "正在添加示例组件…"
                    : "Installing Starter Widgets…"
                  : allStartersInstalled
                    ? isZh
                      ? "示例组件均已添加"
                      : "All Starters Installed"
                    : isZh
                      ? "一键添加 4 个示例组件"
                      : "Install 4 Starter Widgets"}
              </Button>
            </div>

            <Separator className="max-w-lg" />

            <div className="grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2">
              {STARTER_CARDS.map((card) => {
                const IconComp = card.icon;
                const installed = installedWidgetIds.has(card.widgetId);
                return (
                  <button
                    key={card.id}
                    type="button"
                    disabled={installed}
                    onClick={() => {
                      if (installed) return;
                      postToHost({ type: "install_starter", templateId: card.id });
                    }}
                    className={`flex items-center gap-3 rounded-2xl border border-border/70 bg-surface-secondary/40 p-3.5 text-left transition-colors ${
                      installed
                        ? "opacity-60 cursor-default"
                        : "hover:border-accent/60 hover:bg-surface-secondary/80 cursor-pointer"
                    }`}
                  >
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-surface text-accent shadow-xs">
                      <IconComp className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {isZh ? card.zhTitle : card.title}
                        </span>
                        {installed ? (
                          <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-muted">
                            {isZh ? "已添加" : "Added"}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-muted line-clamp-1">
                        {isZh ? card.zhDesc : card.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        ) : (
          <div
            ref={gridRef}
            className={`grid gap-3.5 ${narrow ? "grid-cols-2" : "grid-cols-2 md:grid-cols-4"}`}
            style={{
              gridAutoRows: `${rowHeight}px`,
              gridAutoFlow: PANEL_GRID_AUTO_FLOW,
            }}
          >
            {displayedWidgets.map((widget) => {
              const isResizing = resizeVisual?.widgetId === widget.id;
              return (
                <WidgetTile
                  key={widget.id}
                  widget={widget}
                  narrow={narrow}
                  editMode={editMode}
                  isDark={isDark}
                  locale={locale}
                  isZh={isZh}
                  isRefreshing={Boolean(refreshingIds[widget.id])}
                  isHighlighted={highlightedWidgetId === widget.id}
                  dragVisual={dragVisual}
                  isResizing={isResizing}
                  registerTileRef={registerTileRef}
                  onStartDrag={handleStartDrag}
                  onStartResize={handleStartResize}
                  onRefresh={() => handleRefreshWidget(widget.id)}
                  onResize={(size) => handleResizeWidget(widget.id, size)}
                  onOpenSettings={() => setSettingsWidgetId(widget.id)}
                  onDelete={() => postToHost({ type: "delete_widget", id: widget.id })}
                  onInspect={() => postToHost({ type: "inspect_widget", id: widget.id })}
                  onStateChange={(nextState) => handleStateChange(widget.id, nextState)}
                  onSearchLocation={handleSearchLocation}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Live drag-to-resize preview overlay (grid layout stays stationary until release) */}
      {resizeVisual ? (
        <>
          <div
            className="fixed z-40 pointer-events-none rounded-[22px] border-2 border-dashed border-accent/70 bg-accent/5 transition-all duration-100"
            style={{
              left: resizeVisual.originLeft,
              top: resizeVisual.originTop,
              width: resizeVisual.snappedWidth,
              height: resizeVisual.snappedHeight,
            }}
          />
          <div
            className="fixed z-50 pointer-events-none rounded-[22px] border-2 border-accent bg-accent/10 shadow-lg"
            style={{
              left: resizeVisual.originLeft,
              top: resizeVisual.originTop,
              width: resizeVisual.currentWidth,
              height: resizeVisual.currentHeight,
            }}
          >
            <div className="absolute bottom-2.5 right-2.5 rounded-full bg-accent px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
              {sizeDisplayLabel(resizeVisual.previewSize, isZh)}
            </div>
          </div>
        </>
      ) : null}

      {/* Dedicated per-widget Settings Page */}
      {settingsWidget ? (
        <WidgetSettingsSheet
          widget={settingsWidget}
          boards={boards}
          isDark={isDark}
          locale={locale}
          isZh={isZh}
          isRefreshing={Boolean(refreshingIds[settingsWidget.id])}
          onClose={() => setSettingsWidgetId(null)}
          onRefresh={() => handleRefreshWidget(settingsWidget.id)}
          onStateChange={(nextState) => handleStateChange(settingsWidget.id, nextState)}
          onUpdateMeta={(patch) => handleUpdateWidgetMeta(settingsWidget.id, patch)}
          onInspect={() => postToHost({ type: "inspect_widget", id: settingsWidget.id })}
          onDelete={() => postToHost({ type: "delete_widget", id: settingsWidget.id })}
          onSearchLocation={handleSearchLocation}
        />
      ) : null}
    </div>
  );
}

const mountEl = document.getElementById("root");
if (mountEl) {
  createRoot(mountEl).render(<BoardApp />);
}
