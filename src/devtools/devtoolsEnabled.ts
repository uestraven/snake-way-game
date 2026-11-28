/**
 * Build-time gate for every developer-only feature.
 *
 * M0 shipped the developer panel, the fixture controls and the
 * `window.__snakeWay` debug bridge in the production bundle. That was recorded
 * as limitation L-08 and is fixed here.
 *
 * `import.meta.env.DEV` is replaced by a literal `false` in a production
 * build, so any `if (DEVTOOLS_ENABLED)` block becomes dead code and is removed
 * along with everything it statically imports — provided the developer modules
 * are reached through a DYNAMIC import inside such a block, which is what
 * `src/main.ts` does.
 *
 * `VITE_ENABLE_DEVTOOLS=true` re-enables them in a production build. That is
 * what the browser tests use, because they assert against the debug bridge.
 * `scripts/check-production-build.mjs` builds WITHOUT the flag and fails if
 * any developer symbol survives.
 */

export const DEVTOOLS_ENABLED: boolean =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEVTOOLS === 'true';
