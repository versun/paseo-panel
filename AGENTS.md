# Engineering & Verification Guide

Requires Node.js `>=22.18.0`.

## Verification
- Run `npm run check` before committing (runs root + `runtime/tsconfig.json` typecheck, `lint` invariants, and `vitest run`).
- Run `npm ci --omit=dev --ignore-scripts && npm run build:runtime` to verify the full production build steps declared in `paseo-plugin.json`.
- Run `npm pack --dry-run --ignore-scripts` to confirm the published file list.

## Architecture Guardrails
- Keep `shared/`, `client/`, and `server/` strictly separated (enforced by `scripts/check-invariants.mjs`).
- Browser/DOM APIs are allowed **only** in `client/web.ts` (and the isolated `runtime/` widget bundle). All other files under `client/` and `index.client.tsx` must use React Native primitives and `theme.colors` without hardcoded colors.
- Whenever runtime `dependencies` change, keep `package-lock.json`, `paseo-plugin.json#build`, and `scripts/invariants.config.json` in sync.
- Do not put install commands (`paseo plugin add` / `npm install`) in `OVERVIEW.md` or `OVERVIEW.*.md`.

## Local Paseo Loop
- Rebuild widget runtime & reload: `npm run build:runtime && npm run typecheck && paseo plugin reload paseo-panel`
- Inspect daemon logs: `paseo plugin logs paseo-panel`
