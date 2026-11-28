/**
 * Runs a TypeScript module from the repository using Vite's SSR module loader.
 *
 * This exists so that the reporting tools in `scripts/` can import the game's
 * real source modules without a separate build step and without adding a
 * TypeScript runner dependency.
 *
 *   node scripts/run.mjs scripts/precision-report.ts
 */

import { createServer } from 'vite';

const entry = process.argv[2];
if (entry === undefined) {
  console.error('usage: node scripts/run.mjs <entry.ts> [args...]');
  process.exit(2);
}

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'warn',
  optimizeDeps: { noDiscovery: true },
});

try {
  await server.ssrLoadModule(entry.startsWith('/') ? entry : `/${entry}`);
} finally {
  await server.close();
}
