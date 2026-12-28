import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile as compileTailwind } from "tailwindcss";
import type TypeScript from "typescript";
import runtimeBundle from "./assets/runtime-bundle.json";

function resolvePluginRoot(): string {
  const candidates: string[] = [];

  if (typeof runtimeBundle?.pluginRoot === "string" && runtimeBundle.pluginRoot.length > 0) {
    candidates.push(runtimeBundle.pluginRoot);
  }

  try {
    if (typeof import.meta?.url === "string" && import.meta.url.startsWith("file:")) {
      const dir = path.dirname(fileURLToPath(import.meta.url));
      candidates.push(dir, path.resolve(dir, ".."));
    }
  } catch {
    // Bundled CJS runtime where import.meta.url is unavailable
  }

  if (process.env.PASEO_PLUGIN_DIR) {
    candidates.push(process.env.PASEO_PLUGIN_DIR);
  }
  if (typeof process.argv[1] === "string" && process.argv[1].length > 0) {
    const argvDir = path.dirname(process.argv[1]);
    candidates.push(argvDir, path.resolve(argvDir, ".."));
  }
  candidates.push(process.cwd());

  for (const dir of candidates) {
    let cur = path.resolve(dir);
    for (let i = 0; i < 5; i++) {
      if (existsSync(path.join(cur, "paseo-plugin.json"))) {
        return cur;
      }
      const next = path.dirname(cur);
      if (next === cur) break;
      cur = next;
    }
  }

  return process.cwd();
}

export const PLUGIN_ROOT = resolvePluginRoot();

let cachedTs: typeof TypeScript | null = null;
function getTypeScript(): typeof TypeScript {
  if (!cachedTs) {
    const req = createRequire(path.join(PLUGIN_ROOT, "package.json"));
    cachedTs = req("typescript") as typeof TypeScript;
  }
  return cachedTs;
}

export const ALLOWED_WIDGET_MODULES = new Set([
  "react",
  "react/jsx-runtime",
  "@heroui/react",
  "@paseo-panel/ui",
  "lucide-react",
]);

export interface WidgetCompileResult {
  compiledCode: string;
  candidates: string[];
}

const CANDIDATE_TOKEN_RE = /^[@*!a-zA-Z0-9_\-:/[\].%()#,=+>&~]+$/;

function addCandidateTokens(text: string, tokens: Set<string>): void {
  for (const part of text.split(/\s+/)) {
    if (part && part.length <= 200 && CANDIDATE_TOKEN_RE.test(part)) {
      tokens.add(part);
    }
  }
}

function scanQuotedString(
  source: string,
  start: number,
  quote: string,
  allowNewline: boolean,
  tokens: Set<string>,
): number {
  const len = source.length;
  let i = start;
  let chunkStart = i;
  const chunks: string[] = [];

  while (i < len) {
    const ch = source[i];
    if (ch === "\\") {
      if (i > chunkStart) {
        chunks.push(source.slice(chunkStart, i));
      }
      if (source[i + 1] === "\r" && source[i + 2] === "\n") {
        i += 3;
      } else {
        i += 2;
      }
      chunkStart = i;
      continue;
    }
    if ((ch === "\n" || ch === "\r") && !allowNewline) {
      return start;
    }
    if (ch === quote) {
      if (i > chunkStart) {
        chunks.push(source.slice(chunkStart, i));
      }
      for (const chunk of chunks) {
        addCandidateTokens(chunk, tokens);
      }
      return i + 1;
    }
    i++;
  }
  return start;
}

function scanTemplateLiteral(
  source: string,
  start: number,
  tokens: Set<string>,
): number {
  const len = source.length;
  let i = start;
  let chunkStart = i;

  while (i < len) {
    const ch = source[i];
    if (ch === "\\") {
      if (i > chunkStart) {
        addCandidateTokens(source.slice(chunkStart, i), tokens);
      }
      if (source[i + 1] === "\r" && source[i + 2] === "\n") {
        i += 3;
      } else {
        i += 2;
      }
      chunkStart = i;
      continue;
    }
    if (ch === "`") {
      if (i > chunkStart) {
        addCandidateTokens(source.slice(chunkStart, i), tokens);
      }
      return i + 1;
    }
    if (ch === "$" && source[i + 1] === "{") {
      if (i > chunkStart) {
        addCandidateTokens(source.slice(chunkStart, i), tokens);
      }
      i = scanSourceSegment(source, i + 2, true, tokens);
      chunkStart = i;
      continue;
    }
    i++;
  }

  if (i > chunkStart) {
    addCandidateTokens(source.slice(chunkStart, i), tokens);
  }
  return i;
}

function scanSourceSegment(
  source: string,
  start: number,
  stopOnCloseBrace: boolean,
  tokens: Set<string>,
): number {
  const len = source.length;
  let i = start;
  let braceDepth = 0;

  while (i < len) {
    const ch = source[i];

    // Line comment (skip URL schemes like https://)
    if (ch === "/" && source[i + 1] === "/" && source[i - 1] !== ":") {
      i += 2;
      while (i < len && source[i] !== "\n") i++;
      continue;
    }

    // Block comment
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    if (stopOnCloseBrace) {
      if (ch === "{") {
        braceDepth++;
        i++;
        continue;
      }
      if (ch === "}") {
        if (braceDepth === 0) {
          return i + 1;
        }
        braceDepth--;
        i++;
        continue;
      }
    }

    if (ch === "`") {
      i = scanTemplateLiteral(source, i + 1, tokens);
      continue;
    }

    if (ch === '"' || ch === "'") {
      // Ignore contraction apostrophes in JSX text like Don't / it's
      if (
        ch === "'" &&
        i > 0 &&
        i + 1 < len &&
        /[a-zA-Z0-9]/.test(source[i - 1]) &&
        /[a-zA-Z]/.test(source[i + 1])
      ) {
        i++;
        continue;
      }
      // Allow multi-line JSX attribute strings like className="foo\n  bar"
      let prev = i - 1;
      while (prev >= 0 && (source[prev] === " " || source[prev] === "\t")) {
        prev--;
      }
      const allowNewline = prev >= 0 && source[prev] === "=";
      i = scanQuotedString(source, i + 1, ch, allowNewline, tokens);
      continue;
    }

    i++;
  }

  return i;
}

export function extractTailwindCandidates(source: string): string[] {
  const tokens = new Set<string>();
  scanSourceSegment(source, 0, false, tokens);
  return Array.from(tokens);
}

export async function compileWidgetTsx(code: string): Promise<WidgetCompileResult> {
  const trimmed = code.trim();
  if (!trimmed) {
    throw new Error("Widget code cannot be empty.");
  }

  // Use pure-JS TypeScript transpiler loaded via Node's native createRequire so it works
  // reliably inside Paseo's bundled eval runtime with zero native binary dependencies.
  const ts = getTypeScript();
  const result = ts.transpileModule(trimmed, {
    fileName: "widget.tsx",
    reportDiagnostics: true,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
      isolatedModules: true,
    },
  });

  const syntaxErrors = (result.diagnostics ?? []).filter(
    (d) => d.category === ts.DiagnosticCategory.Error,
  );
  if (syntaxErrors.length > 0) {
    const first = syntaxErrors[0];
    const msg = ts.flattenDiagnosticMessageText(first.messageText, "\n");
    let loc = "";
    if (first.file && typeof first.start === "number") {
      const pos = first.file.getLineAndCharacterOfPosition(first.start);
      loc = ` (line ${pos.line + 1}, col ${pos.character + 1})`;
    }
    throw new Error(`TSX compilation failed${loc}: ${msg}`);
  }

  const compiledCode = result.outputText;

  // Validate all require("...") calls against the widget module allowlist
  const requireRegex = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
  const unsupported = new Set<string>();
  for (const match of compiledCode.matchAll(requireRegex)) {
    const modName = match[1];
    if (!ALLOWED_WIDGET_MODULES.has(modName)) {
      unsupported.add(modName);
    }
  }
  if (unsupported.size > 0) {
    const list = Array.from(unsupported).join(", ");
    throw new Error(
      `Unsupported import(s): ${list}. Available widget modules are: react, @heroui/react, @paseo-panel/ui, lucide-react.`,
    );
  }

  const hasDefaultExport =
    /\bexports\.default\b/.test(compiledCode) ||
    /\bmodule\.exports\s*=/.test(compiledCode);
  if (!hasDefaultExport) {
    throw new Error(
      'Widget must have a default export (e.g. `export default function MyWidget() { ... }`).',
    );
  }

  return {
    compiledCode,
    candidates: extractTailwindCandidates(trimmed),
  };
}

async function resolveCssFile(id: string, base: string, pluginRoot: string): Promise<string> {
  if (id.startsWith(".")) {
    return path.resolve(base, id);
  }
  if (id === "tailwindcss") {
    return path.join(pluginRoot, "node_modules", "tailwindcss", "index.css");
  }
  if (id.startsWith("tailwindcss/")) {
    return path.join(pluginRoot, "node_modules", id);
  }
  const pkgDir = path.join(pluginRoot, "node_modules", id);
  const pkgJsonPath = path.join(pkgDir, "package.json");
  const pkg = JSON.parse(await fs.readFile(pkgJsonPath, "utf8")) as {
    style?: string;
    main?: string;
    exports?: Record<string, { style?: string; default?: string } | string>;
  };
  const rootExport = pkg.exports?.["."];
  const exportStyle =
    typeof rootExport === "string"
      ? rootExport
      : rootExport?.style ?? rootExport?.default;
  const styleRel = pkg.style ?? exportStyle ?? pkg.main;
  if (!styleRel) {
    throw new Error(`Cannot resolve stylesheet entry for package "${id}"`);
  }
  return path.resolve(pkgDir, styleRel);
}

export class TailwindCssCompiler {
  private compilerPromise: Promise<Awaited<ReturnType<typeof compileTailwind>>> | null = null;
  private readonly pluginRoot: string;

  constructor(pluginRoot: string = PLUGIN_ROOT) {
    this.pluginRoot = pluginRoot;
  }

  private async getCompiler() {
    if (!this.compilerPromise) {
      this.compilerPromise = compileTailwind(
        `@import "tailwindcss";\n@import "@heroui/styles";`,
        {
          loadStylesheet: async (id, base) => {
            const resolved = await resolveCssFile(id, base, this.pluginRoot);
            const content = await fs.readFile(resolved, "utf8");
            return {
              path: resolved,
              base: path.dirname(resolved),
              content,
            };
          },
        },
      );
    }
    return this.compilerPromise;
  }

  async buildCss(candidates: string[]): Promise<string> {
    const compiler = await this.getCompiler();
    return compiler.build(candidates);
  }
}
