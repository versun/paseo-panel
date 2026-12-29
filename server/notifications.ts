import type { PluginNotifications } from "@getpaseo/plugin/server";
import type {
  NotificationSendResult,
  WidgetAlertOperator,
  WidgetAlertRule,
  WidgetRecord,
} from "../shared/schema";

export interface SendPanelNotificationInput {
  title: string;
  body: string;
  key?: string;
  widgetId?: string;
  board?: string;
  variant?: "info" | "success" | "error";
  kind?: "widget" | "alert" | "host" | "test";
}

export interface EvaluatedWidgetAlert {
  ruleId: string;
  stateKey: string;
  title: string;
  body: string;
  key: string;
}

export interface AlertEvaluationResult {
  triggered: EvaluatedWidgetAlert[];
  nextAlertStates: Record<string, boolean>;
  statesChanged: boolean;
}

export function readDataPath(root: unknown, pathExpr: string): unknown {
  if (!pathExpr) return root;
  let cur: unknown = root;
  for (const part of pathExpr.split(".")) {
    if (!part) continue;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (Number.isInteger(idx) && idx >= 0 && idx < cur.length) {
        cur = cur[idx];
      } else {
        return undefined;
      }
    } else if (
      cur &&
      typeof cur === "object" &&
      Object.prototype.hasOwnProperty.call(cur, part)
    ) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function evaluateOperator(
  op: WidgetAlertOperator,
  actual: unknown,
  threshold: unknown,
): boolean {
  switch (op) {
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "abs_gt":
    case "abs_gte": {
      const a = toFiniteNumber(actual);
      const t = toFiniteNumber(threshold);
      if (a === null || t === null) return false;
      if (op === "gt") return a > t;
      if (op === "gte") return a >= t;
      if (op === "lt") return a < t;
      if (op === "lte") return a <= t;
      if (op === "abs_gt") return Math.abs(a) > Math.abs(t);
      return Math.abs(a) >= Math.abs(t);
    }
    case "eq":
    case "neq": {
      if (actual === undefined) return false;
      const aNum = toFiniteNumber(actual);
      const tNum = toFiniteNumber(threshold);
      const equal = aNum !== null && tNum !== null ? aNum === tNum : actual === threshold;
      return op === "eq" ? equal : !equal;
    }
    case "contains": {
      if (typeof actual === "string" && typeof threshold === "string") {
        return actual.toLowerCase().includes(threshold.toLowerCase());
      }
      if (Array.isArray(actual)) {
        return actual.includes(threshold);
      }
      return false;
    }
  }
}

function formatScalar(val: unknown): string {
  if (val === undefined || val === null) return "";
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return "";
    return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(2)));
  }
  return String(val);
}

function applyTemplateModifier(val: unknown, modifier?: string): string {
  if (!modifier) return formatScalar(val);
  switch (modifier) {
    case "upper":
      return formatScalar(val).toUpperCase();
    case "lower":
      return formatScalar(val).toLowerCase();
    case "fixed2": {
      const num = toFiniteNumber(val);
      return num !== null ? num.toFixed(2) : formatScalar(val);
    }
    case "signed2": {
      const num = toFiniteNumber(val);
      if (num === null) return formatScalar(val);
      return `${num > 0 ? "+" : ""}${num.toFixed(2)}`;
    }
    default:
      return formatScalar(val);
  }
}

export function formatAlertTemplate(
  template: string,
  ctx: {
    value: unknown;
    threshold: unknown;
    item: unknown;
    data: unknown;
    state: Record<string, unknown>;
    widget: Pick<WidgetRecord, "id" | "title" | "board">;
  },
): string {
  return template.replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*([a-zA-Z0-9_]+))?\s*\}\}/g,
    (_full, expr: string, modifier?: string) => {
      let resolved: unknown;
      if (expr === "value") {
        resolved = ctx.value;
      } else if (expr === "valueAbs") {
        const num = toFiniteNumber(ctx.value);
        resolved = num !== null ? Math.abs(num) : ctx.value;
      } else if (expr === "threshold") {
        resolved = ctx.threshold;
      } else if (expr === "widget.id") {
        resolved = ctx.widget.id;
      } else if (expr === "widget.title") {
        resolved = ctx.widget.title;
      } else if (expr === "widget.board") {
        resolved = ctx.widget.board;
      } else if (expr.startsWith("item.")) {
        resolved = readDataPath(ctx.item, expr.slice("item.".length));
      } else if (expr === "item") {
        resolved = ctx.item;
      } else if (expr.startsWith("state.")) {
        resolved = readDataPath(ctx.state, expr.slice("state.".length));
      } else if (expr.startsWith("data.")) {
        resolved = readDataPath(ctx.data, expr.slice("data.".length));
      } else {
        resolved = undefined;
      }
      return applyTemplateModifier(resolved, modifier);
    },
  );
}

interface ResolvedTarget {
  stateKey: string;
  value: unknown;
  item: unknown;
}

function resolveRuleTargets(rule: WidgetAlertRule, data: unknown): ResolvedTarget[] {
  const wildcardIdx = rule.path.indexOf("[*]");
  if (wildcardIdx === -1) {
    return [
      {
        stateKey: rule.id,
        value: readDataPath(data, rule.path),
        item: data,
      },
    ];
  }

  const rawPrefix = rule.path.slice(0, wildcardIdx).replace(/\.+$/, "");
  const rawSuffix = rule.path.slice(wildcardIdx + 3).replace(/^\.+/, "");
  const collection = rawPrefix ? readDataPath(data, rawPrefix) : data;
  if (!Array.isArray(collection)) return [];

  const targets: ResolvedTarget[] = [];
  for (let i = 0; i < collection.length; i += 1) {
    const item = collection[i];
    const keyVal = rule.itemKeyField ? readDataPath(item, rule.itemKeyField) : undefined;
    const itemKey =
      keyVal !== undefined && keyVal !== null && String(keyVal).trim() !== ""
        ? String(keyVal).trim()
        : String(i);
    targets.push({
      stateKey: `${rule.id}:${itemKey}`,
      value: rawSuffix ? readDataPath(item, rawSuffix) : item,
      item,
    });
  }
  return targets;
}

function recordMapsEqual(
  a: Record<string, boolean>,
  b: Record<string, boolean>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * Evaluates all declarative alert rules for a widget using per-item edge triggering.
 * Returns newly triggered alerts (normal -> breached transitions) and the updated
 * persisted alert state map.
 */
export function evaluateWidgetAlerts(
  widget: WidgetRecord,
  options?: { allowTrigger?: boolean },
): AlertEvaluationResult {
  const allowTrigger = options?.allowTrigger !== false;
  const prevStates: Record<string, boolean> = widget.alertStates ?? {};
  const rules = widget.alerts ?? [];

  if (rules.length === 0) {
    const empty: Record<string, boolean> = {};
    return {
      triggered: [],
      nextAlertStates: empty,
      statesChanged: !recordMapsEqual(prevStates, empty),
    };
  }

  const nextAlertStates: Record<string, boolean> = {};
  const triggered: EvaluatedWidgetAlert[] = [];

  for (const rule of rules) {
    const staticEnabled = rule.enabled !== false;
    const stateEnabled = rule.enabledStateKey
      ? Boolean(readDataPath(widget.state, rule.enabledStateKey))
      : true;
    if (!staticEnabled || !stateEnabled) {
      // Rule is disabled: intentionally omit its keys so re-enabling evaluates fresh.
      continue;
    }

    // Preserve previous armed state for this rule if data is not loaded yet.
    if (widget.data === undefined || widget.data === null) {
      for (const [k, v] of Object.entries(prevStates)) {
        if (v && (k === rule.id || k.startsWith(`${rule.id}:`))) {
          nextAlertStates[k] = true;
        }
      }
      continue;
    }

    const stateThreshold = rule.valueStateKey
      ? readDataPath(widget.state, rule.valueStateKey)
      : undefined;
    const threshold =
      stateThreshold !== undefined && stateThreshold !== null && stateThreshold !== ""
        ? stateThreshold
        : rule.value;
    if (threshold === undefined || threshold === null) {
      continue;
    }

    const targets = resolveRuleTargets(rule, widget.data);
    for (const target of targets) {
      const matched = evaluateOperator(rule.op, target.value, threshold);
      if (matched) {
        const wasArmed = prevStates[target.stateKey] === true;
        if (wasArmed) {
          nextAlertStates[target.stateKey] = true;
        } else if (allowTrigger) {
          nextAlertStates[target.stateKey] = true;
          const tplCtx = {
            value: target.value,
            threshold,
            item: target.item,
            data: widget.data,
            state: widget.state,
            widget,
          };
          const title = formatAlertTemplate(rule.title, tplCtx).trim() || widget.title;
          const body = formatAlertTemplate(rule.body, tplCtx).trim() || title;
          const key = rule.key
            ? formatAlertTemplate(rule.key, tplCtx).trim()
            : `alert:${widget.id}:${target.stateKey}`;
          triggered.push({
            ruleId: rule.id,
            stateKey: target.stateKey,
            title: title.slice(0, 120),
            body: body.slice(0, 400),
            key: key.slice(0, 120),
          });
        }
      }
    }
  }

  return {
    triggered,
    nextAlertStates,
    statesChanged: !recordMapsEqual(prevStates, nextAlertStates),
  };
}

export async function dispatchPaseoNotification(
  notifications: PluginNotifications | undefined,
  enabled: boolean,
  input: SendPanelNotificationInput,
): Promise<NotificationSendResult> {
  if (!enabled) {
    return { status: "disabled" };
  }
  if (!notifications) {
    return { status: "unavailable", reason: "notifications_api_unavailable" };
  }

  const title = input.title.trim().slice(0, 120) || "Panel";
  const body = input.body.trim().slice(0, 500) || title;
  const widgetId = input.widgetId?.trim() || undefined;
  const board = input.board?.trim() || undefined;
  const key = input.key?.trim().slice(0, 120) || undefined;
  const params: Record<string, string> = {};
  if (widgetId) {
    params.widgetId = widgetId;
    params.focusNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
  if (board) params.board = board;

  const data: Record<string, string> = {
    kind: input.kind ?? "panel",
  };
  if (widgetId) data.widgetId = widgetId;
  if (board) data.board = board;
  if (input.variant) data.variant = input.variant;

  try {
    const res = await notifications.send({
      title,
      body,
      ...(key ? { key } : {}),
      open: {
        type: "screen",
        screenId: "panel",
        ...(Object.keys(params).length > 0 ? { params } : {}),
      },
      data,
    });

    switch (res.status) {
      case "sent":
        return { status: "sent", notificationId: res.notificationId };
      case "suppressed":
        return { status: "suppressed", reason: res.reason };
      case "deduplicated":
        return { status: "deduplicated" };
      case "rate_limited":
        return { status: "rate_limited" };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[paseo-panel] Failed to send Paseo notification:", message);
    return { status: "unavailable", reason: message };
  }
}
