import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "server", "assets");

const CANDIDATE_TOKEN_RE = /^[@*!a-zA-Z0-9_\-:/[\].%()#,=+>&~]+$/;

function addCandidateTokens(text, tokens) {
  for (const part of text.split(/\s+/)) {
    if (part && part.length <= 200 && CANDIDATE_TOKEN_RE.test(part)) {
      tokens.add(part);
    }
  }
}

function scanQuotedString(source, start, quote, allowNewline, tokens) {
  const len = source.length;
  let i = start;
  let chunkStart = i;
  const chunks = [];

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

function scanTemplateLiteral(source, start, tokens) {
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

function scanSourceSegment(source, start, stopOnCloseBrace, tokens) {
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

function extractCandidates(source) {
  const tokens = new Set();
  scanSourceSegment(source, 0, false, tokens);
  return Array.from(tokens).sort();
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });

  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, "runtime", "board.tsx")],
    bundle: true,
    minify: true,
    format: "iife",
    platform: "browser",
    target: ["es2022"],
    jsx: "automatic",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    write: false,
    logLevel: "info",
  });

  if (result.errors.length > 0 || !result.outputFiles?.[0]) {
    process.exit(1);
  }

  const runtimeJs = result.outputFiles[0].text;

  const runtimeFiles = [
    path.join(rootDir, "runtime", "board.tsx"),
    path.join(rootDir, "runtime", "widget-sdk.tsx"),
    path.join(rootDir, "runtime", "icons.ts"),
  ];
  const candidateSet = new Set([
    "dark",
    "light",
    "col-span-1",
    "col-span-2",
    "md:col-span-4",
    "row-span-1",
    "row-span-2",
    "grid-cols-2",
    "md:grid-cols-4",
  ]);
  for (const file of runtimeFiles) {
    const content = await fs.readFile(file, "utf8");
    for (const token of extractCandidates(content)) {
      candidateSet.add(token);
    }
  }

  const baseCandidates = Array.from(candidateSet).sort();
  const bundlePayload = {
    pluginRoot: rootDir,
    runtimeJs,
    baseCandidates,
  };

  await fs.writeFile(
    path.join(outDir, "runtime-bundle.json"),
    JSON.stringify(bundlePayload),
    "utf8",
  );

  console.log(
    `[paseo-panel] Built server/assets/runtime-bundle.json (runtime ${Math.round(
      runtimeJs.length / 1024,
    )} KB, ${baseCandidates.length} base Tailwind candidates).`,
  );
}

main().catch((err) => {
  console.error("[paseo-panel] Failed to build runtime:", err);
  process.exit(1);
});
