/**
 * Asserts that a production build contains no developer-only code (M0.1 §11).
 *
 * Builds into a throwaway directory WITHOUT `VITE_ENABLE_DEVTOOLS`, then
 * searches every emitted asset for symbols that only exist in developer
 * modules. If any survives, the build is leaking the developer panel, the
 * speed fixtures or the debug bridge.
 *
 *   npm run check:production
 */

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const OUT_DIR = 'dist-production-check';

/**
 * Strings that must not appear in a production bundle. Each is unique to a
 * developer module and would not plausibly appear otherwise.
 */
const FORBIDDEN = [
  '__snakeWay',
  'DEVELOPER TOOLS',
  'dev-panel',
  'dev-fixture-',
  'dev-jump-',
  'dev-toggle-',
  'Run precision probe',
  'speed fixtures (experimental',
  'Return to the real route',
  'sprite-experiment',
  'Narrow and demanding',
  'stress experiment',
  // M0.2 developer-only fixtures and controls.
  'Jump laboratory',
  'jump-lab',
  'dev-world-',
  'dev-speed-',
  'dev-progression-',
  'planet-debug-sphere',
  'not part of Snake Way',
  // M1.4-D2-R: the procedural cloud prototype. These are strings from INSIDE
  // the prototype -- the shader's uniform and attribute names and the material
  // name -- so they exist only in its own chunk.
  //
  // Deliberately NOT listed: `setProceduralClouds`. That is a method on
  // `Renderer`, which is production code, and its name survives minification
  // exactly as `setSpriteExperimentEnabled` does. The precedent is already
  // here: the sprite experiment forbids its CONTENT ('sprite-experiment'), not
  // its entry point. What must not ship is the prototype's chunk, and these
  // strings are how that is detected.
  // The infinite-stamina developer control. The FLAG's own name is not here --
  // its enforcement ships as an untaken branch, exactly as the production
  // speed cap does -- but the panel's label and test id must not.
  'dev-stamina-infinite',
  'Stamina: INFINITE',
  'Refill stamina',
  // M1.4-D2-O developer cloud research controls. Panel labels and test ids
  // only; the settings themselves live in the developer-only module.
  // M1.5 developer edge-spike controls.
  'setSerpentEdge',
  'dev-cloud-',
  'golden sea (cloud research)',
  'Restore approved P1',
  'Coverage view:',
  // M1.4-D2-P: the procedural cloud renderer SHIPS now, so its shader uniform
  // and attribute names are no longer forbidden. 'procedural-cloud',
  // 'instanceVertical' and 'uDeepAmber' were removed from this list when the
  // owner authorised production integration.
  //
  // What must still never ship is the research DIAGNOSTIC: the
  // coverage-visualisation pass is concatenated into the fragment shader only
  // when DEVTOOLS_ENABLED, so this uniform name is the detector for whether
  // that conditional is doing its job.
  'uCoverage',
  // And the comparison entry points, which are developer-only even though the
  // renderer they drive is not.
  'P1_PLAYTEST_SETTINGS',
  'Selected config',
  // M1: the configurations that opt OUT of the production speed cap must not
  // reach a production bundle. The cap's enforcement must, so the flag's own
  // name is in REQUIRED below, not here.
  'DEVELOPER (uncapped',
  // The label moves with the cap, so every version of it is listed: a stale
  // entry would silently stop checking anything.
  'above the 100 m/s production cap',
  'above the 500 m/s production cap',
  'above the 300 m/s production cap',
  // M1 developer route inspector and formation navigation.
  'M1 route inspector',
  'dev-goto-',
  'dev-route-readout',
  // M1.1 developer-only diagnostic and test infrastructure.
  'authored slope',
  'competent automated driver',
  'princess-snake-palace-placeholder',
  "Princess Snake's palace branch",
  'Princess Snake Palace',
  'dev-world-palace',
  // M1.2 developer-only controls.
  'go to next elevation',
  'dev-goto-vertical-',
  'setStamina',
  // M1.4-A: the placeholder character atlas is developer-only. If any of
  // these reaches a production bundle, the game could draw a labelled
  // placeholder where production artwork belongs -- which section 15
  // forbids.
  'installSampleAtlas',
  'buildSampleAtlases',
  'PLACEHOLDER',
  'placeholder:run-rear',
  'placeholder:idle-directions',
  'the sample atlas requires a canvas',
  // M1.4-C1: the character inspection locations and camera are developer-only.
  'INSPECTION_LOCATIONS',
  'Nearby serpentine formation',
  'Cloud-covered road',
  'inspection jump to',
  'character inspection camera',
  // M1.4-C1-V: the camera trial and the experience grant are developer-only.
  'camera trial',
  'granted experience to reach a target speed',
  'setExperienceForSpeed',
  'Descending road',
  // M1.4-C2: the animation playback controls are developer-only. The config
  // FIELDS they write (`runFramesPerSecondOverride`, `animationPaused`,
  // `animationFrameOverride`) are production config and are deliberately NOT
  // listed -- they ship, holding their inert defaults. What must not ship is
  // the bridge entry point that lets anything set them.
  //
  // The trailing colon is load-bearing. three.js ships `setAnimationLoop`,
  // so a bare `setAnimation` matches a production dependency and the check
  // fails on a clean build. The bridge is an object literal, so its own key
  // is followed by a colon and `setAnimationLoop` never is.
  'setAnimation:',
  // M1.4-C3 developer-only airborne animation preview.
  'dev-anim-',
  'follow movement',
  'composited A07',
  'Ki field:',
  // Camera aim diagnostics, added for the jump-snap investigation.
  'cameraLook:',
  // M1.4-D1 developer-only road material inspection.
  'setRoadMaterials:',
  'setLighting:',
  'setClouds:',
  'lighting configuration inspection',
];

/** Strings that MUST appear, so a trivially broken build cannot pass. */
const REQUIRED = [
  'SNAKE WAY',
  'route position',
  // The production speed cap is enforced in `effectiveSpeedCeiling`, which
  // reads this flag. If the string is absent, the enforcement was eliminated
  // and normal gameplay is no longer capped at 100 m/s.
  'developerExperimentAboveCap',
  // M1.4-A: the production visual layer must survive the build. These three
  // are the entry points to the road materials, the cloud ocean and the sky,
  // and a build missing any of them would render an untextured void.
  'technical:road-surface',
  'cloud-sheet',
  'sky-dome',
  // M1.4-C1 / M1.4-C2: the production character pipeline must survive the
  // build. Without this manifest fetch nothing loads the A02 idle views or
  // the A03 run cycle, and the game would draw no character at all -- which
  // the FORBIDDEN list above cannot detect, because an absent placeholder and
  // an absent character look identical to a string search.
  './assets/production-assets.json',
];

function collectFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      found.push(...collectFiles(full));
    } else {
      found.push(full);
    }
  }
  return found;
}

rmSync(OUT_DIR, { recursive: true, force: true });

console.log(`Building production bundle into ${OUT_DIR} (devtools flag unset)...`);
execFileSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', 'build', '--outDir', OUT_DIR, '--emptyOutDir'],
  {
    stdio: 'inherit',
    env: { ...process.env, VITE_ENABLE_DEVTOOLS: '' },
  },
);

const allFiles = collectFiles(resolve(OUT_DIR));
const files = allFiles.filter((file) => /\.(js|mjs|css|html|map)$/.test(file));
if (files.length === 0) {
  console.error('No build output found.');
  process.exit(1);
}

/**
 * Reference artwork that must never reach the bundle.
 *
 * `public/` is copied verbatim into `dist/`, so dropping a concept sketch or
 * an alpha-channel preview next to the production textures silently ships it.
 * That had already happened by the time this check was written: the four E05
 * previews and three E03 concepts were 2.8 MB of reference material in a
 * bundle otherwise under 1.6 MB of code, and the E05 brief forbids them by
 * name.
 *
 * Matched on the filename rather than a manifest cross-check on purpose: the
 * manifest lists what the engine LOADS, and an unreferenced file is invisible
 * to it. These suffixes are the naming convention the art agent and the owner
 * actually use.
 */
const FORBIDDEN_ASSET_PATTERNS = [
  /-preview\.(png|jpg|jpeg|webp)$/i,
  /-concept\.(png|jpg|jpeg|webp)$/i,
  /-mockup\.(png|jpg|jpeg|webp)$/i,
  /reference[^/]*\.(png|jpg|jpeg|webp)$/i,
];

// Source maps would contain the original source text of anything that was
// bundled, so they are checked too — but only the non-map assets can prove
// absence of code. Both are reported.
const failures = [];
const seenRequired = new Set();

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const needle of FORBIDDEN) {
    if (text.includes(needle)) {
      failures.push(`${file}: contains "${needle}"`);
    }
  }
  for (const needle of REQUIRED) {
    if (text.includes(needle)) {
      seenRequired.add(needle);
    }
  }
}

for (const needle of REQUIRED) {
  if (!seenRequired.has(needle)) {
    failures.push(`no asset contains the required string "${needle}" — build looks broken`);
  }
}

for (const file of allFiles) {
  const name = file.replace(/\\/g, '/');
  for (const pattern of FORBIDDEN_ASSET_PATTERNS) {
    if (pattern.test(name)) {
      failures.push(
        `reference artwork shipped in the bundle: ${name.slice(name.indexOf(OUT_DIR))} ` +
          `— move it to docs/art/source/ instead`,
      );
    }
  }
}

const totalBytes = files
  .filter((file) => !file.endsWith('.map'))
  .reduce((sum, file) => sum + statSync(file).size, 0);

rmSync(OUT_DIR, { recursive: true, force: true });

if (failures.length > 0) {
  console.error('\nPRODUCTION BUILD CHECK FAILED:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log(
  `\nPRODUCTION BUILD CHECK PASSED: ${files.length} assets, ${(totalBytes / 1024).toFixed(
    1,
  )} kB excluding source maps, no developer symbols found.`,
);
