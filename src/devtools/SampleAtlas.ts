/**
 * A developer-only stand-in for the first art delivery (M1.4-A sections 10, 17).
 *
 * **This is not artwork and must never ship.** It is in `src/devtools/`, it is
 * in `DEVELOPER_ONLY_MODULES`, it is reached through a dynamic import behind
 * `DEVTOOLS_ENABLED`, and every frame it draws is stamped with the direction
 * index, the state name, the frame number and the word PLACEHOLDER. R13
 * reserves production character artwork for the art agent; this exists so the
 * *pipeline* can be proved before that artwork is commissioned.
 *
 * ## Why this is worth having
 *
 * Section 10 asks for the character pipeline to be "ready for a small
 * production sample", and section 16 asks for integration acceptance criteria.
 * Both are claims about an untested path: without something to put through it,
 * "ready" would mean "compiles". So this generates exactly what the manifest
 * asks the art agent for —
 *
 *   `character-idle-directions`  256 x 1024, 4 directions, 1 frame
 *   `character-run-rear`         1536 x 256, 1 direction, 6 frames
 *
 * — at the specified dimensions, with the specified feet anchor, in the
 * specified row and frame order. When the real files arrive they drop into the
 * same code path, and any discrepancy between them and the specification shows
 * up as a difference from this.
 *
 * The frames are drawn with the character occupying 0.72 of the frame height
 * and its feet at 0.94, so the anchoring is exercised for real: a wrong anchor
 * makes the placeholder hover or sink just as it would make a drawing hover or
 * sink.
 */

import { CanvasTexture, LinearFilter, NearestFilter, SRGBColorSpace, type Texture } from 'three';
import type { AnchorMetadata } from '../assets/AssetManifest.js';
import type { CharacterAtlas } from '../rendering/CharacterSprite.js';

/** Matches `character-idle-directions` and `character-run-rear` exactly. */
export const SAMPLE_ANCHOR: AnchorMetadata = {
  feetU: 0.5,
  feetV: 0.94,
  characterHeightFraction: 0.72,
};

const FRAME_PIXELS = 256;

/**
 * Frames in the placeholder run cycle.
 *
 * SIX, matching the delivered A03 package rather than the eight the original
 * specification asked for, so the developer comparison is like-for-like.
 */
export const SAMPLE_RUN_FRAMES = 6;

/** The four directions of the first requested package, in row order. */
export const SAMPLE_IDLE_DIRECTIONS: readonly number[] = [0, 45, -45, 180];

function canvasOf(
  width: number,
  height: number,
): {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
} {
  const canvas = globalThis.document?.createElement('canvas');
  if (canvas === undefined) {
    throw new Error('no DOM available; the sample atlas requires a canvas');
  }
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('2D canvas context unavailable');
  }
  return { canvas, context };
}

/**
 * Draws one placeholder figure in a frame.
 *
 * Blocks and a label, in the working palette's Goku orange and blue so the
 * scene's colour relationships can be judged — which is a calibration job, not
 * a drawing one. `facingDegrees` rotates a pointer so the direction a frame
 * represents is unmistakable, and `phase` moves the limbs so an animation is
 * visibly animating.
 */
function drawFigure(
  context: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  facingDegrees: number,
  state: string,
  frame: number,
  phase: number,
): void {
  const size = FRAME_PIXELS;
  const centreX = originX + size * SAMPLE_ANCHOR.feetU;
  const feetY = originY + size * SAMPLE_ANCHOR.feetV;
  const figureHeight = size * SAMPLE_ANCHOR.characterHeightFraction;
  const headRadius = figureHeight * 0.13;
  const bodyHeight = figureHeight * 0.44;
  const legHeight = figureHeight * 0.34;
  const bodyWidth = figureHeight * 0.22;

  // Legs: the stride that makes the animation read.
  const swing = Math.sin(phase * Math.PI * 2) * figureHeight * 0.1;
  context.strokeStyle = '#304b88';
  context.lineWidth = Math.max(2, figureHeight * 0.07);
  context.lineCap = 'round';
  for (const side of [-1, 1]) {
    context.beginPath();
    context.moveTo(centreX, feetY - legHeight);
    context.lineTo(centreX + side * swing, feetY);
    context.stroke();
  }

  // Torso, in Goku orange.
  context.fillStyle = '#ec782e';
  context.fillRect(centreX - bodyWidth / 2, feetY - legHeight - bodyHeight, bodyWidth, bodyHeight);
  // Blue belt and wristbands, so the palette has more than one note.
  context.fillStyle = '#304b88';
  context.fillRect(
    centreX - bodyWidth / 2,
    feetY - legHeight - bodyHeight * 0.18,
    bodyWidth,
    bodyHeight * 0.12,
  );

  // Arms, counter-swinging.
  context.strokeStyle = '#ec782e';
  context.lineWidth = Math.max(2, figureHeight * 0.055);
  for (const side of [-1, 1]) {
    context.beginPath();
    context.moveTo(centreX + (side * bodyWidth) / 2, feetY - legHeight - bodyHeight * 0.9);
    context.lineTo(
      centreX + (side * bodyWidth) / 2 + side * figureHeight * 0.1,
      feetY - legHeight - bodyHeight * 0.45 - side * swing * 0.6,
    );
    context.stroke();
  }

  // Head and hair.
  const headY = feetY - legHeight - bodyHeight - headRadius;
  context.fillStyle = '#f2c89a';
  context.beginPath();
  context.arc(centreX, headY, headRadius, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#1b1410';
  context.beginPath();
  context.arc(centreX, headY - headRadius * 0.35, headRadius * 0.92, Math.PI, Math.PI * 2);
  context.fill();

  // The facing pointer: an arrow at the feet, in the plane of the sprite.
  const radians = (facingDegrees * Math.PI) / 180;
  context.strokeStyle = '#7fe8ff';
  context.lineWidth = Math.max(2, size * 0.014);
  context.beginPath();
  context.moveTo(centreX, feetY + size * 0.02);
  context.lineTo(
    centreX + Math.sin(radians) * size * 0.16,
    feetY + size * 0.02 - Math.cos(radians) * size * 0.05,
  );
  context.stroke();

  // Labels. Impossible to mistake for artwork in a screenshot.
  context.fillStyle = 'rgba(255,255,255,0.9)';
  context.textAlign = 'center';
  context.font = `bold ${Math.round(size * 0.075)}px monospace`;
  context.fillText('PLACEHOLDER', centreX, originY + size * 0.12);
  context.font = `${Math.round(size * 0.065)}px monospace`;
  context.fillText(`${state} d${facingDegrees}° f${frame}`, centreX, originY + size * 0.21);

  // Frame border, so frame boundaries and the 2 px margin rule are visible.
  context.strokeStyle = 'rgba(127,232,255,0.35)';
  context.lineWidth = 1;
  context.strokeRect(originX + 0.5, originY + 0.5, size - 1, size - 1);
}

function textureOf(canvas: HTMLCanvasElement, name: string, pixelated: boolean): Texture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  texture.magFilter = pixelated ? NearestFilter : LinearFilter;
  texture.name = name;
  return texture;
}

/**
 * The two atlases of the first requested package, at the specified sizes.
 *
 * Returned as `CharacterAtlas` values, so they travel the same path a real
 * delivery does — through `Renderer.setCharacterAtlases`, not through a
 * developer-only branch inside the sprite.
 */
export function buildSampleAtlases(pixelated = false): readonly CharacterAtlas[] {
  // character-idle-directions: 256 x 1024, four directions stacked.
  const idle = canvasOf(FRAME_PIXELS, FRAME_PIXELS * SAMPLE_IDLE_DIRECTIONS.length);
  idle.context.clearRect(0, 0, idle.canvas.width, idle.canvas.height);
  SAMPLE_IDLE_DIRECTIONS.forEach((degrees, row) => {
    drawFigure(idle.context, 0, row * FRAME_PIXELS, degrees, 'idle', 0, 0);
  });

  // character-run-rear: 2048 x 256, eight frames left to right.
  const run = canvasOf(FRAME_PIXELS * SAMPLE_RUN_FRAMES, FRAME_PIXELS);
  run.context.clearRect(0, 0, run.canvas.width, run.canvas.height);
  for (let frame = 0; frame < SAMPLE_RUN_FRAMES; frame += 1) {
    drawFigure(run.context, frame * FRAME_PIXELS, 0, 0, 'run', frame, frame / SAMPLE_RUN_FRAMES);
  }

  return [
    {
      assetId: 'character-idle-directions (PLACEHOLDER)',
      texture: textureOf(idle.canvas, 'placeholder:idle-directions', pixelated),
      states: ['idle'],
      directionDegrees: SAMPLE_IDLE_DIRECTIONS,
      framesPerRow: 1,
      frameCount: 1,
      anchor: SAMPLE_ANCHOR,
    },
    {
      assetId: 'character-run-rear (PLACEHOLDER)',
      texture: textureOf(run.canvas, 'placeholder:run-rear', pixelated),
      states: ['run'],
      directionDegrees: [0],
      framesPerRow: SAMPLE_RUN_FRAMES,
      frameCount: SAMPLE_RUN_FRAMES,
      anchor: SAMPLE_ANCHOR,
    },
  ];
}
