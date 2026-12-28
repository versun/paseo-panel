import type { PanelSnapshot, WidgetRecord } from "../shared/schema";
import runtimeBundle from "./assets/runtime-bundle.json";
import {
  extractTailwindCandidates,
  TailwindCssCompiler,
} from "./compiler";

function escapeInlineScript(code: string): string {
  return code.replace(/<\/(script)/gi, "<\\/$1");
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

export class BoardDocumentBuilder {
  private readonly tailwind: TailwindCssCompiler;

  constructor(tailwind: TailwindCssCompiler) {
    this.tailwind = tailwind;
  }

  async buildHtml(widgets: WidgetRecord[], snapshot: PanelSnapshot): Promise<string> {
    const runtimeJs = runtimeBundle.runtimeJs;
    const baseCandidates = runtimeBundle.baseCandidates;

    const candidateSet = new Set<string>(baseCandidates);
    for (const widget of widgets) {
      for (const token of extractTailwindCandidates(widget.code)) {
        candidateSet.add(token);
      }
    }

    const css = await this.tailwind.buildCss(Array.from(candidateSet));

    const widgetRegistrations = widgets
      .filter((w) => !w.compileError && w.compiledCode)
      .map((w) => {
        const key = JSON.stringify(w.id);
        const body = escapeInlineScript(w.compiledCode);
        return `window.__PASEO_PANEL_WIDGETS__[${key}] = function(require, exports, module) {\n${body}\n};`;
      })
      .join("\n");

    const initialPayload = escapeInlineScript(JSON.stringify({ snapshot }));

    const baseResetCss = `
html, body, #root {
  margin: 0;
  padding: 0;
  min-height: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
* {
  box-sizing: border-box;
}
`;

    return `<!doctype html>
<html lang="en" class="dark" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${escapeInlineStyle(css)}\n${baseResetCss}</style>
</head>
<body class="bg-background text-foreground">
  <div id="root"></div>
  <script>
    window.__PASEO_PANEL_WIDGETS__ = Object.create(null);
    window.__PASEO_PANEL_INITIAL__ = ${initialPayload};
    ${widgetRegistrations}
  </script>
  <script>${escapeInlineScript(runtimeJs)}</script>
</body>
</html>`;
  }
}
