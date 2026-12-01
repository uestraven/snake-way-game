import { defineConfig, type Plugin } from 'vite';

/** Modules that exist only for development and must not ship. */
const DEVELOPER_ONLY_MODULES = [
  'src/devtools/DevPanel.ts',
  'src/devtools/DevPanel.css',
  'src/devtools/SpeedFixtures.ts',
  'src/devtools/PrecisionProbe.ts',
  'src/devtools/RouteFeatureAnalysis.ts',
  'src/devtools/JumpTestWorld.ts',
  'src/rendering/DirectionalSpriteExperiment.ts',
  'src/devtools/SampleAtlas.ts',
  'src/devtools/CharacterInspection.ts',
  // M1.4-D2-P: the cloud comparison presets are research artefacts even though
  // the renderer they configure is now production.
  'src/devtools/CloudComparisonPresets.ts',
  // M1.4-D2-P: the procedural cloud renderer is NO LONGER listed here. It was
  // promoted from research to production when the owner approved it, so it
  // ships deliberately and lives in `src/rendering/clouds/`. The developer
  // CONTROLS for it remain developer-only, in DevPanel and the debug bridge,
  // and the coverage-visualisation shader block is compiled out of production
  // by a `DEVTOOLS_ENABLED` conditional rather than shipped switched off.
];

/**
 * Replaces developer-only modules with empty stubs in a production build.
 *
 * Dead-code elimination already removes every CALL into them, because
 * `DEVTOOLS_ENABLED` folds to a literal `false`. It does not stop the bundler
 * from emitting a chunk for a dynamically imported module it found while
 * walking the graph, and an orphaned chunk is still a file the server would
 * hand out. Stubbing the modules means the chunk that gets emitted contains
 * nothing.
 *
 * `src/devtools/devtoolsEnabled.ts` is deliberately NOT in the list: it is the
 * flag itself and must survive.
 */
function stripDeveloperModules(): Plugin {
  const enabled = process.env['VITE_ENABLE_DEVTOOLS'] === 'true';
  return {
    name: 'snake-way:strip-developer-modules',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (enabled) {
        return null;
      }
      const normalised = id.split('?')[0]?.replace(/\\/g, '/') ?? '';
      const match = DEVELOPER_ONLY_MODULES.find((suffix) => normalised.endsWith(suffix));
      if (match === undefined) {
        return null;
      }
      if (match.endsWith('.css')) {
        return '';
      }
      return '/* developer-only module removed from this build */\nexport {};\n';
    },
  };
}

/**
 * Vite configuration.
 *
 * Security note: the dev server and the preview server are bound to the
 * loopback interface on purpose. This prototype has no authentication and is
 * not intended to be reachable from other machines. Do not change `host` to
 * `0.0.0.0` / `true`; if the prototype must be shown to someone else, use an
 * SSH local port forward instead of widening the bind.
 */
export default defineConfig({
  base: './',
  plugins: [stripDeveloperModules()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    // Source maps embed the original source text, including developer-only
    // modules that dead-code elimination removed from the executable bundle.
    // They are therefore emitted only when the developer tools are enabled.
    sourcemap: process.env['VITE_ENABLE_DEVTOOLS'] === 'true',
    outDir: 'dist',
  },
});
