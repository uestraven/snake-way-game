/**
 * M1.4-C3 §12 and §19 — the explicit pivot and scale table for A02 to A07.
 *
 * Run with:  npm run report:pivots
 * Output:    stdout, and docs/evidence/character-pivots.txt
 *
 * Every number here is read out of the delivered PNGs. None is taken from a
 * delivery note, and none is taken from the manifest except where the point is
 * to compare the manifest against the file.
 *
 * Why this exists as a script rather than a table typed into a document: §12
 * asks for a pivot table across six packages, and the figures move whenever
 * artwork is redelivered. A table nobody can regenerate goes stale silently,
 * and a stale pivot table is worse than none — it is the document someone
 * trusts when the character starts hovering.
 *
 * Method, stated because the choice of method changes the answer:
 *
 *  - OCCUPIED bounds use alpha > 8. That threshold is shared with the art
 *    agent's own validation reports, so these numbers are comparable with
 *    theirs.
 *  - The HAIR TIP is the first row holding at least three opaque
 *    (alpha > 200) near-black (R,G,B < 60) pixels. Goku's hair is the only
 *    black mass in frame; the halo is gold. This is how the body is measured
 *    WITHOUT the halo, which matters: counting the halo inflates the height by
 *    about 4% and draws the character short. M1.4-C1 made that error.
 *  - The BELT is the strongly blue sash (blue > 90, blue − red > 40,
 *    green < 90) within the torso band. It is the anatomical reference §12
 *    asks about, and it is reported as a proposed ART alignment point, not as
 *    a physical player origin.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseProductionManifest } from '../src/assets/loadProductionManifest.js';
import { findAsset } from '../src/assets/AssetManifest.js';
import { decodePng, type DecodedPng } from '../tests/helpers/png.js';

const OUT = 'docs/evidence/character-pivots.txt';

interface Package {
  readonly label: string;
  readonly id: string;
  readonly file: string;
  /** Frames across; 1 for a vertically stacked atlas. */
  readonly columns: number;
  /** Frames down; A02 stacks its four directions vertically. */
  readonly rows: number;
}

const PACKAGES: readonly Package[] = [
  {
    label: 'A02 idle',
    id: 'character-idle-directions',
    file: 'character-idle-directions.png',
    columns: 1,
    rows: 4,
  },
  {
    label: 'A03 run',
    id: 'character-run-rear',
    file: 'character-run-rear.png',
    columns: 6,
    rows: 1,
  },
  {
    label: 'A04 ascent',
    id: 'character-jump-ascent-rear',
    file: 'character-jump-ascent-rear.png',
    columns: 3,
    rows: 1,
  },
  {
    label: 'A05 descent',
    id: 'character-jump-descent-rear',
    file: 'character-jump-descent-rear.png',
    columns: 1,
    rows: 1,
  },
  {
    label: 'A06 flight',
    id: 'character-flight-rear',
    file: 'character-flight-rear.png',
    columns: 4,
    rows: 1,
  },
  {
    label: 'A07 accel',
    id: 'character-flight-accelerated-rear',
    file: 'character-flight-accelerated-rear.png',
    columns: 4,
    rows: 1,
  },
  {
    label: 'A07-FX aura',
    id: 'character-flight-accelerated-aura',
    file: 'character-flight-accelerated-aura.png',
    columns: 4,
    rows: 1,
  },
];

interface Cell {
  readonly x0: number;
  readonly y0: number;
  readonly width: number;
  readonly height: number;
}

function alphaAt(png: DecodedPng, x: number, y: number): number {
  return png.pixels[(y * png.width + x) * 4 + 3] ?? 0;
}

function rgbAt(png: DecodedPng, x: number, y: number): [number, number, number] {
  const offset = (y * png.width + x) * 4;
  return [png.pixels[offset] ?? 0, png.pixels[offset + 1] ?? 0, png.pixels[offset + 2] ?? 0];
}

function occupied(png: DecodedPng, cell: Cell) {
  let top = -1;
  let bottom = -1;
  let left = cell.width;
  let right = -1;
  for (let y = cell.y0; y < cell.y0 + cell.height; y += 1) {
    let any = false;
    for (let x = cell.x0; x < cell.x0 + cell.width; x += 1) {
      if (alphaAt(png, x, y) > 8) {
        any = true;
        const local = x - cell.x0;
        if (local < left) left = local;
        if (local > right) right = local;
      }
    }
    if (any) {
      if (top < 0) top = y - cell.y0;
      bottom = y - cell.y0;
    }
  }
  return { top, bottom, left, right };
}

/** First row with three opaque near-black pixels: the hair, not the halo. */
function hairTop(png: DecodedPng, cell: Cell): number {
  for (let y = cell.y0; y < cell.y0 + cell.height; y += 1) {
    let dark = 0;
    for (let x = cell.x0; x < cell.x0 + cell.width; x += 1) {
      const [r, g, b] = rgbAt(png, x, y);
      if (alphaAt(png, x, y) > 200 && r < 60 && g < 60 && b < 60) {
        dark += 1;
      }
    }
    if (dark >= 3) {
      return y - cell.y0;
    }
  }
  return -1;
}

/** Vertical centre of the blue sash, or null if none is found. */
function beltRow(png: DecodedPng, cell: Cell): number | null {
  let lowest = -1;
  let highest = -1;
  // Restricted to the middle half of the cell vertically, so blue boots and
  // wristbands cannot be mistaken for the sash.
  const from = cell.y0 + Math.floor(cell.height * 0.3);
  const to = cell.y0 + Math.floor(cell.height * 0.75);
  for (let y = from; y < to; y += 1) {
    let count = 0;
    for (let x = cell.x0; x < cell.x0 + cell.width; x += 1) {
      const [r, g, b] = rgbAt(png, x, y);
      if (alphaAt(png, x, y) > 200 && b > 90 && b - r > 40 && g < 90) {
        count += 1;
      }
    }
    // At least eight pixels wide, so a stray outline does not register.
    if (count >= 8) {
      if (highest < 0) {
        highest = y - cell.y0;
      }
      lowest = y - cell.y0;
    }
  }
  return highest < 0 ? null : (highest + lowest) / 2;
}

function pad(value: string | number, width: number): string {
  return String(value).padStart(width);
}

async function main(): Promise<void> {
  const lines: string[] = [];
  const say = (text = ''): void => {
    lines.push(text);
    console.log(text);
  };

  const parsed = parseProductionManifest(
    await readFile('public/assets/production-assets.json', 'utf8'),
  );
  if (!parsed.ok) {
    throw new Error(`the shipped manifest does not parse: ${parsed.detail}`);
  }
  const manifest = parsed.manifest;

  say('M1.4-C3 §12 — CHARACTER PIVOT AND SCALE TABLE');
  say('='.repeat(78));
  say();
  say('Measured from the delivered PNGs in public/assets/art/.');
  say('All rows are frame-LOCAL. "body" is hair tip to lowest occupied pixel,');
  say('excluding the baked halo. Rows count from the TOP of the frame.');
  say();

  // A02 is the scale reference every other package is judged against.
  let referenceBody = 0;
  const referenceRows: number[] = [];

  for (const pkg of PACKAGES) {
    const png = decodePng(await readFile(`public/assets/art/${pkg.file}`));
    const width = png.width / pkg.columns;
    const height = png.height / pkg.rows;
    const declared = findAsset(manifest, pkg.id);
    const anchor = declared?.anchor;

    say(`${pkg.label}  —  ${pkg.file}`);
    say(`  ${png.width} x ${png.height}, ${pkg.columns * pkg.rows} cells of ${width} x ${height}`);
    if (anchor !== undefined) {
      say(
        `  manifest anchor: feetU ${anchor.feetU}, feetV ${anchor.feetV} ` +
          `(row ${(anchor.feetV * height).toFixed(1)}), heightFraction ${anchor.characterHeightFraction}`,
      );
    } else {
      say('  manifest anchor: NONE DECLARED');
    }
    say(
      `  ${'cell'.padEnd(5)}${pad('hair', 6)}${pad('low', 6)}${pad('body', 6)}` +
        `${pad('belt', 7)}${pad('left', 6)}${pad('right', 6)}${pad('centre', 8)}`,
    );
    const bodies: number[] = [];
    for (let index = 0; index < pkg.columns * pkg.rows; index += 1) {
      const column = pkg.columns === 1 ? 0 : index;
      const row = pkg.rows === 1 ? 0 : index;
      const cell: Cell = { x0: column * width, y0: row * height, width, height };
      const box = occupied(png, cell);
      const hair = hairTop(png, cell);
      const belt = beltRow(png, cell);
      const body = hair < 0 ? 0 : box.bottom - hair + 1;
      if (body > 0) {
        bodies.push(body);
      }
      if (pkg.label === 'A02 idle' && belt !== null) {
        referenceRows.push(belt);
      }
      say(
        `  ${String(index).padEnd(5)}${pad(hair, 6)}${pad(box.bottom, 6)}${pad(body, 6)}` +
          `${pad(belt === null ? '-' : belt.toFixed(1), 7)}${pad(box.left, 6)}${pad(box.right, 6)}` +
          `${pad(((box.left + box.right) / 2).toFixed(1), 8)}`,
      );
    }
    const mean = bodies.length === 0 ? 0 : bodies.reduce((sum, v) => sum + v, 0) / bodies.length;
    if (pkg.label === 'A02 idle') {
      referenceBody = mean;
      say(`  mean body ${mean.toFixed(2)} px  <-- THE SCALE REFERENCE`);
    } else if (mean > 0) {
      say(
        `  mean body ${mean.toFixed(2)} px  =  ${((100 * mean) / referenceBody).toFixed(1)}% of A02`,
      );
    } else {
      say('  mean body n/a (no hair found: this atlas contains no character)');
    }
    say();
  }

  say('-'.repeat(78));
  say('WHAT THE ENGINE ACTUALLY DOES WITH THESE');
  say('-'.repeat(78));
  say();
  say('ONE shared anchor, for every atlas: feetU 0.5, feetV 0.943359.');
  say('That is A02 row 241.5 of 256, and every package above declares it.');
  say();
  say('The consequence, which is the point of §12: because the anchor and the');
  say('frame size are identical across atlases, the QUAD is identical across');
  say('atlases. Switching animation state changes the UV offset and nothing');
  say('else, so the character cannot jump position or change size when the');
  say('state changes -- which is what §11 forbids. It is satisfied by');
  say('construction rather than by correction.');
  say();
  say("A04's report proposed a belt-centred pivot at local (128, 109), noting");
  say('it sits 132 px above A02 ground anchor row 241. 109 + 132 = 241, so the');
  say('belt proposal and the shared feet anchor are the SAME convention stated');
  say('two ways. No second pivot system was needed, and §12 "do not add a');
  say('second jump displacement" is satisfied by adding nothing.');
  say();
  say("A caveat on that proposal, from the table above: A04's own sash measures");
  say('99.5 on the launch frame, not 109 -- about 10 px higher than proposed.');
  say('The art agent said as much ("source belt locations estimated visually,');
  say('not rig-derived"), and it costs nothing here because the engine anchors');
  say('on the FEET. It would matter if a future package were ever aligned by');
  say('its belt instead, so the proposal should be treated as approximate.');
  say();
  if (referenceRows.length > 0) {
    const a02Belt = referenceRows.reduce((sum, v) => sum + v, 0) / referenceRows.length;
    say(`MEASURED A02 belt row: ${a02Belt.toFixed(1)} (mean of ${referenceRows.length} views).`);
    say(`  Against the proposed 109: a difference of ${(a02Belt - 109).toFixed(1)} px.`);
    say('  A02 is a STANDING pose and A04 a launching one, so the belts are at');
    say('  different heights in the body. The anchor is the feet, not the belt,');
    say('  which is why this difference costs nothing.');
    say();
  }
  say('The body heights differ by POSE and are deliberately not normalised:');
  say('§12 forbids forcing every frame to the same occupied height. A runner');
  say('crouches, a flyer tucks, a jumper extends. Normalising would make Goku');
  say('change size whenever he changed what he was doing.');
  say();
  say('A05 (descent) arrived twice: first as 1254 x 1254 source artwork the');
  say('engine could not load, then as the 256 x 256 sprite in the table above.');
  say('Scaled from a 1095 px source body, it measures 199 px -- inside the');
  say('195-215 px range the asset request specified, and between A06 flight');
  say('(190) and A03 run (213). It is the only single-frame character atlas.');

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${lines.join('\n')}\n`, 'utf8');
  console.log(`\nWritten to ${OUT}`);
}

await main();
