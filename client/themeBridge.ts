import type { PluginTheme } from "@getpaseo/plugin";
import type { PanelThemeTokens } from "../shared/bridge";

function parseLuminance(color: string): number | null {
  const c = color.trim().toLowerCase();
  // #rgb or #rrggbb
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hexMatch) {
    const raw = hexMatch[1];
    const hex =
      raw.length === 3
        ? raw
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : raw;
    const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
    const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
    const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // rgb(r, g, b) / rgba(...)
  const rgbMatch = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(c);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]) / 255;
    const g = Number(rgbMatch[2]) / 255;
    const b = Number(rgbMatch[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // oklch(L C H)
  const oklchMatch = /^oklch\(\s*([\d.]+)(%?)/.exec(c);
  if (oklchMatch) {
    const val = Number(oklchMatch[1]);
    return oklchMatch[2] === "%" ? val / 100 : val;
  }

  return null;
}

export function isThemeDark(theme: PluginTheme): boolean {
  const bgLum = parseLuminance(theme.colors.surface0);
  if (bgLum !== null) return bgLum < 0.5;
  const fgLum = parseLuminance(theme.colors.foreground);
  if (fgLum !== null) return fgLum > 0.5;
  return true;
}

export function buildThemeTokens(theme: PluginTheme): PanelThemeTokens {
  return {
    isDark: isThemeDark(theme),
    background: theme.colors.surface0,
    surface0: theme.colors.surface0,
    surface1: theme.colors.surface1,
    surface2: theme.colors.surface2,
    foreground: theme.colors.foreground,
    foregroundMuted: theme.colors.foregroundMuted,
    border: theme.colors.border,
    accent: theme.colors.accent,
    success: theme.colors.statusSuccess,
    warning: theme.colors.statusWarning,
    danger: theme.colors.statusDanger,
  };
}
