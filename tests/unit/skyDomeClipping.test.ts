/**
 * The sky dome must sit inside the camera's far plane, at every speed.
 *
 * A real defect, found in M1.4-D2-R while looking for the source of the
 * "exposed purple void" beneath the cloud ocean. The dome's radius was 9000 m
 * and the smallest value the speed-aware far plane takes is 4000 m, so every
 * triangle of the dome lay beyond the far plane and was clipped. The sky was
 * not a sky at all: it was the flat lavender `scene.background` showing
 * through, in every direction including downward.
 *
 * Two things made it survive three milestones of visual work:
 *
 *  - `ShaderMaterial({ depthTest: false })` reads as "this can never be
 *    occluded", and it is true of depth TESTING. Frustum clipping is a
 *    separate, earlier stage and is not affected by depth state at all.
 *  - `Renderer.skyDomeVisible` returned `mesh.visible`, which was `true`
 *    throughout. The one signal that claimed to report the sky's health could
 *    not tell "flagged visible" from "actually drawn".
 *
 * MEASURED in a real browser, at `straightaway`, 1440x900:
 *
 * | view                        | before (9000 m) | after (3000 m) |
 * | --------------------------- | --------------- | -------------- |
 * | upper sky, rows 0-160       | #A88BC0, flat   | gradient       |
 * | straight down, mean colour  | #A88CBE         | #F2CF5D        |
 * | straight down, purple pixels| 97.5%           | 0.0%           |
 *
 * "Flat" is literal: the upper sky was byte-identical #A88BC0 -- exactly
 * `skyColour` -- across 160 rows, which is what proved the gradient shader was
 * contributing nothing.
 *
 * This file asserts the geometric rule rather than any of those pixel values,
 * because the rule is what has to hold when the camera, the field of view or
 * the speed curve change next.
 */

import { describe, expect, it } from 'vitest';
import { CameraController } from '../../src/rendering/CameraController.js';
import { DEFAULT_CONFIG } from '../../src/config/GameConfig.js';

/**
 * Speeds spanning everything the game can reach, in metres per second.
 *
 * 0 standing, 11 the base speed the camera curve starts from, 277.8 the
 * 1000 km/h accelerated flight ceiling, and 27,778 the reference speed the
 * curve is normalised against. The far plane is smallest at the LOW end -- it
 * only ever grows with look-ahead -- so 0 is the case that matters and the
 * fast speeds are here to prove the rule is not accidentally satisfied only
 * when the camera has pushed the far plane out.
 */
const SPEEDS_METRES_PER_SECOND = [0, 1, 11, 100, 277.8, 1000, 27_778];

describe('the sky dome is never clipped by the far plane', () => {
  const camera = DEFAULT_CONFIG.camera;
  const sky = DEFAULT_CONFIG.visual.sky;

  it('sits inside the smallest far plane the camera can take', () => {
    // The configured far plane IS the minimum: `settingsForSpeed` returns
    // `max(farPlaneMetres, lookAhead * multiple)`, so it can only grow.
    expect(sky.domeRadiusMetres).toBeLessThan(camera.farPlaneMetres);
  });

  it('sits inside the far plane at every reachable speed', () => {
    const controller = new CameraController(camera, 16 / 9);
    for (const speed of SPEEDS_METRES_PER_SECOND) {
      const settings = controller.settingsForSpeed(speed);
      expect(
        sky.domeRadiusMetres,
        `dome radius ${sky.domeRadiusMetres} m against the far plane at ${speed} m/s`,
      ).toBeLessThan(settings.farPlaneMetres);
    }
  });

  it('keeps a margin, so a small camera change cannot clip it again', () => {
    // 25% of the minimum far plane. Not taste: the defect was invisible to
    // every automated check in the project, so the value needs enough room
    // that a field-of-view or far-plane adjustment cannot quietly re-create it
    // and go unnoticed for another three milestones. A dome that followed the
    // camera and merely touched the far plane would be clipped by rounding.
    const margin = 1 - sky.domeRadiusMetres / camera.farPlaneMetres;
    expect(margin).toBeGreaterThanOrEqual(0.2);
  });

  it('is far enough out that its curvature cannot be read as a ceiling', () => {
    // The dome follows the camera, so its radius is otherwise arbitrary -- but
    // it must stay large against the distances the player can SEE, or the
    // gradient bends visibly overhead and reads as a dome rather than a sky.
    // The road fades out by `fogFarMetres`, so that is the scale in view.
    //
    // Deliberately NOT asserted: that the radius exceeds the fog's far plane.
    // The dome is drawn with `fog: false` and cannot be tinted by fog at any
    // distance, so a radius inside the fog costs nothing. Requiring both that
    // and the far-plane bound would squeeze the radius into 3600-4000 m and
    // leave no margin against the clipping defect this file exists for.
    expect(sky.domeRadiusMetres).toBeGreaterThan(DEFAULT_CONFIG.presentation.fogFarMetres * 0.75);
  });
});
