import * as React from "react";
import { Chip, Separator } from "@heroui/react";
import type { LocationSearchResult, WidgetSize } from "../shared/schema";
import { resolveIcon } from "./icons";

export type { LocationSearchResult };

export interface WidgetNotifyOptions {
  title?: string;
  key?: string;
}

export interface WidgetRuntimeContextValue<
  TData = unknown,
  TState extends Record<string, unknown> = Record<string, unknown>,
> {
  id: string;
  title: string;
  description?: string;
  icon?: string;
  size: WidgetSize;
  data: TData;
  state: TState;
  setState: (
    patch: Partial<TState> | ((prev: TState) => TState),
  ) => void;
  refresh: () => void;
  isRefreshing: boolean;
  lastRefreshedAt: string | null;
  lastError: string | null;
  isDark: boolean;
  locale: string;
  openSettings: () => void;
  searchLocation: (query: string) => Promise<LocationSearchResult[]>;
  openUrl: (url: string) => void;
  notify: (
    message: string,
    variant?: "info" | "success" | "error",
    options?: WidgetNotifyOptions,
  ) => void;
}

const WidgetRuntimeContext =
  React.createContext<WidgetRuntimeContextValue | null>(null);

export const WidgetProvider = WidgetRuntimeContext.Provider;

export function useWidget<
  TData = unknown,
  TState extends Record<string, unknown> = Record<string, unknown>,
>(): WidgetRuntimeContextValue<TData, TState> {
  const ctx = React.useContext(WidgetRuntimeContext);
  if (!ctx) {
    throw new Error("useWidget() must be called inside a Paseo Panel widget.");
  }
  return ctx as WidgetRuntimeContextValue<TData, TState>;
}

export function WidgetIcon({
  name,
  className = "size-4",
}: {
  name?: string;
  className?: string;
}) {
  const Comp = resolveIcon(name);
  return <Comp className={className} aria-hidden="true" />;
}

export function WidgetHeader({
  title,
  subtitle,
  icon,
  badge,
  badgeColor = "default",
  trailing,
}: {
  title: string;
  subtitle?: string;
  icon?: string;
  badge?: string;
  badgeColor?: "default" | "accent" | "success" | "warning" | "danger";
  trailing?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        {icon ? (
          <div className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-surface-secondary text-accent">
            <WidgetIcon name={icon} className="size-4" />
          </div>
        ) : null}
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold leading-tight text-foreground">
            {title}
          </div>
          {subtitle ? (
            <div className="truncate text-xs leading-tight text-muted mt-0.5">
              {subtitle}
            </div>
          ) : null}
        </div>
      </div>
      {trailing ?? (badge ? (
        <Chip size="sm" variant="soft" color={badgeColor}>
          {badge}
        </Chip>
      ) : null)}
    </div>
  );
}

export function WidgetMetric({
  label,
  value,
  delta,
  tone = "default",
  subtext,
}: {
  label: string;
  value: string | number;
  delta?: string;
  tone?: "default" | "accent" | "success" | "warning" | "danger";
  subtext?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
          {value}
        </span>
        {delta ? (
          <Chip size="sm" variant="soft" color={tone} className="h-5 px-1.5 text-[11px] tabular-nums">
            {delta}
          </Chip>
        ) : null}
      </div>
      {subtext ? <span className="text-xs text-muted">{subtext}</span> : null}
    </div>
  );
}

const SPARK_COLORS: Record<string, string> = {
  accent: "var(--accent)",
  success: "var(--success)",
  warning: "var(--warning)",
  danger: "var(--danger)",
  default: "var(--foreground)",
};

export function WidgetSparkline({
  values,
  tone = "accent",
  width = 120,
  height = 32,
  fill = true,
  className,
}: {
  values: number[];
  tone?: "default" | "accent" | "success" | "warning" | "danger";
  width?: number;
  height?: number;
  fill?: boolean;
  className?: string;
}) {
  const gradId = React.useId();
  const clean = values.filter((n) => typeof n === "number" && Number.isFinite(n));
  if (clean.length < 2) return null;

  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const pad = 2;
  const pts = clean.map((v, i) => {
    const x = pad + (i / (clean.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${height} L${pts[0][0].toFixed(1)},${height} Z`;
  const stroke = SPARK_COLORS[tone] ?? SPARK_COLORS.accent;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      aria-hidden="true"
    >
      {fill ? (
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>
      ) : null}
      {fill ? <path d={area} fill={`url(#${gradId})`} /> : null}
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function WidgetBarChart({
  items,
  tone = "accent",
  height = 56,
}: {
  items: { label: string; value: number }[];
  tone?: "default" | "accent" | "success" | "warning" | "danger";
  height?: number;
}) {
  if (!items.length) return null;
  const max = Math.max(...items.map((i) => Math.max(0, i.value)), 1);
  const barColor = SPARK_COLORS[tone] ?? SPARK_COLORS.accent;
  return (
    <div className="flex items-end gap-1.5 w-full" style={{ height }}>
      {items.map((item, idx) => {
        const pct = Math.max(6, Math.round((Math.max(0, item.value) / max) * 100));
        return (
          <div key={`${item.label}-${idx}`} className="flex flex-1 flex-col items-center gap-1 h-full justify-end min-w-0">
            <div className="flex w-full flex-1 items-end">
              <div
                className="w-full rounded-t-md transition-all duration-300"
                style={{ height: `${pct}%`, backgroundColor: barColor, opacity: 0.85 }}
                title={`${item.label}: ${item.value}`}
              />
            </div>
            <span className="truncate w-full text-center text-[10px] text-muted">
              {item.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function WidgetRow({
  label,
  value,
  sublabel,
  icon,
  separator = false,
}: {
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  icon?: string;
  separator?: boolean;
}) {
  return (
    <>
      {separator ? <Separator /> : null}
      <div className="flex items-center justify-between gap-2 py-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          {icon ? <WidgetIcon name={icon} className="size-3.5 shrink-0 text-muted" /> : null}
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">{label}</div>
            {sublabel ? <div className="truncate text-[11px] text-muted">{sublabel}</div> : null}
          </div>
        </div>
        <div className="shrink-0 text-xs font-semibold tabular-nums text-foreground">
          {value}
        </div>
      </div>
    </>
  );
}

export function WidgetEmpty({
  icon = "Sparkles",
  title,
  description,
}: {
  icon?: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1.5 py-4 text-center">
      <div className="flex size-9 items-center justify-center rounded-2xl bg-surface-secondary text-muted">
        <WidgetIcon name={icon} className="size-4" />
      </div>
      <div className="text-xs font-medium text-foreground">{title}</div>
      {description ? <div className="text-[11px] text-muted max-w-[200px]">{description}</div> : null}
    </div>
  );
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const sec = Math.floor(ms / 1000);
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export function formatNumber(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "--";
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function formatPercent(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "--";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}%`;
}
