import fs from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ROOT } from "./compiler";

const BASE_PANEL_SYSTEM_PROMPT = `[paseo-panel]
Paseo Panel is installed: a live macOS/iOS-style widget dashboard (boards, HeroUI v3 widgets, zero-token daemon polling via \`http\`/\`multi_http\`/\`command\`, per-widget settings, and background threshold notifications) managed with \`panel_*\` tools.

Tool boundaries:
- Use \`paseo-panel\` for persistent, glanceable live monitors, trackers, and background threshold alerts on the user's dashboard (zero-token daemon polling).
- Do not use Panel for one-off chat visuals (use inline UI/markdown) or scheduled AI reasoning/event-driven workflows (use automations/schedules).

Authoring workflow:
- Before creating or substantially editing a widget, call \`panel_get_ui_guide\` first (pass \`component\` to inspect any HeroUI v3.2.x component doc) to load the exact \`@heroui/react\`, \`@paseo-panel/ui\`, Tailwind v4, data source, \`Settings()\`, and \`alerts\` rules.
- Widgets must only import \`react\`, \`@heroui/react\`, \`@paseo-panel/ui\`, and \`lucide-react\`, must not construct dynamic Tailwind utility classes via string interpolation, and must fetch live data via daemon \`source\` (never browser \`fetch()\`).`;

const PROACTIVE_SUGGESTIONS_PROMPT = `Proactive monitoring suggestions:
- When the user shows recurring or ongoing interest in something live or trackable — e.g. stocks, crypto, FX, weather, prices, PRs/CI builds, service health/metrics, queues, release countdowns, or saying "keep an eye on / alert me when..." — answer their primary request first, then optionally add ONE brief, low-friction sentence offering to create a Paseo Panel widget (mentioning auto-refresh and background alert notifications when relevant).
- Guardrails:
  - Ask first; NEVER call \`panel_create_widget\` unsolicited without user confirmation.
  - Do NOT suggest widgets for one-off factual lookups, routine coding/debugging, or when a matching widget already exists.
  - If the user declines or ignores a suggestion, do not bring it up again in the same conversation.`;

export function buildPanelSystemPrompt(options: { proactiveSuggestions: boolean }): string {
  return options.proactiveSuggestions
    ? `${BASE_PANEL_SYSTEM_PROMPT}\n\n${PROACTIVE_SUGGESTIONS_PROMPT}`
    : BASE_PANEL_SYSTEM_PROMPT;
}

export const PANEL_SYSTEM_PROMPT = buildPanelSystemPrompt({ proactiveSuggestions: true });

export const PANEL_SKILL_PATH = path.join(PLUGIN_ROOT, "skills", "paseo-panel", "SKILL.md");

export function stripFrontmatter(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return normalized.trim();
  const closingIndex = normalized.indexOf("\n---\n", 4);
  if (closingIndex === -1) return normalized.trim();
  return normalized.slice(closingIndex + 5).trim();
}

export async function loadPanelSkillBody(): Promise<string> {
  try {
    const raw = await fs.readFile(PANEL_SKILL_PATH, "utf8");
    return stripFrontmatter(raw);
  } catch {
    return `${BASE_PANEL_SYSTEM_PROMPT}\n\n(Bundled skills/paseo-panel/SKILL.md could not be read from ${PANEL_SKILL_PATH}.)`;
  }
}

export async function buildUiGuide(component?: string): Promise<string> {
  const docsRoot = path.join(PLUGIN_ROOT, "node_modules", "@heroui", "react", "docs");

  if (component && component.trim()) {
    const slug = component
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "");
    const compPath = path.join(docsRoot, "components", `${slug}.md`);
    try {
      const md = await fs.readFile(compPath, "utf8");
      return md.length > 14000 ? `${md.slice(0, 14000)}\n\n... (truncated)` : md;
    } catch {
      const entries = await fs
        .readdir(path.join(docsRoot, "components"))
        .catch(() => [] as string[]);
      const available = entries
        .filter((f) => f.endsWith(".md"))
        .map((f) => f.replace(/\.md$/, ""))
        .sort()
        .join(", ");
      return `Component doc "${slug}" not found. Available HeroUI v3 component docs:\n${available}`;
    }
  }

  const skillBody = await loadPanelSkillBody();

  let llmsIndex = "";
  try {
    const raw = await fs.readFile(path.join(docsRoot, "llms.txt"), "utf8");
    llmsIndex = raw.slice(0, 5000);
  } catch {
    llmsIndex = "(HeroUI local docs index unavailable)";
  }

  return `${skillBody}

## 9. HeroUI v3 Installed Docs Index (pass \`component\` arg to read any page)
${llmsIndex}
`;
}
