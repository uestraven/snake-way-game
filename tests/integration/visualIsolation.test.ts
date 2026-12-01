/**
 * M1.4-A section 17: the visual layer cannot touch the game.
 *
 * Section 3 freezes gameplay and section 14 requires graphics settings not to
 * change authoritative geometry or physics. Those are claims about what CANNOT
 * happen, and the only honest way to test such a claim is to try to make it
 * happen: run the same inputs at every graphics preset, with visual features
 * on and off, and compare the authoritative state EXACTLY.
 *
 * Tolerances: **none**. Every comparison in this file is `toBe`. The
 * simulation is deterministic and the visual config is read only by
 * `src/rendering/` and `src/ui/`, so a single differing bit would mean
 * something crossed the boundary. A tolerance here would hide exactly the
 * defect the file exists to catch.
 *
 * The road-alignment tests do have a tolerance, and it is derived rather than
 * chosen: see the comment above `SAGITTA_TOLERANCE_MULTIPLE`.
 */

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  GRAPHICS_PRESETS,
  withGraphicsPreset,
  type GameConfig,
  type GraphicsPresetName,
} from '../../src/config/GameConfig.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { Route } from '../../src/world/Route.js';
import {
  buildRoadGeometry,
  bodyDepthMetres,
  ROAD_SURFACE_COLUMNS,
  sampleMeshSurfaceHeight,
  verticesPerMeshRow,
} from '../../src/rendering/RoadMeshBuilder.js';
import { sampleChunk } from '../../src/world/PathGenerator.js';
import { longitudinalV } from '../../src/rendering/RoadUv.js';
import { captureSave, restoreSave } from '../../src/persistence/SaveSerializer.js';

const FIXED_STEP = 1 / 60;

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

/**
 * The authoritative state, flattened for exact comparison.
 *
 * Deliberately everything the simulation calls authoritative, not a selection:
 * a hand-picked subset is how a test like this passes while the thing it was
 * protecting drifts.
 */
function authoritativeState(simulation: Simulation): readonly number[] {
  const player = simulation.state.player;
  const distances = simulation.state.distances;
  const progression = simulation.state.progression;
  return [
    player.stationMetres,
    player.lateralMetres,
    player.heightMetres,
    player.headingOffsetRadians,
    player.speedMetresPerSecond,
    player.verticalSpeedMetresPerSecond,
    player.staminaUnits,
    player.sectionIndex,
    player.grounded ? 1 : 0,
    player.flying ? 1 : 0,
    player.jumpArmed ? 1 : 0,
    player.jumpHoldRemainingSeconds,
    player.flightHorizontalMetres,
    player.runTargetMetresPerSecond,
    distances.routePositionMetres,
    distances.furthestRoutePositionMetres,
    distances.actualMovementMetres,
    distances.lifetimeRunningMetres,
    distances.successfulLandings,
    distances.failedJumps,
    distances.poweredFlightMetres,
    progression.experienceMetres,
    progression.attemptExperienceMetres,
    progression.maxRunSpeedMetresPerSecond,
    simulation.state.attemptNumber,
    simulation.state.fallCount,
    simulation.resetCount,
    simulation.state.tick,
  ];
}

/** A scripted session with enough variety to exercise every movement path. */
function runScriptedSession(config: GameConfig): readonly number[] {
  const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
  const script: readonly [InputSnapshot, number][] = [
    [held({ forward: true, run: true }), 6],
    [held({ forward: true, run: true, steerRight: true }), 2],
    [held({ forward: true, run: true, jump: true }), 1],
    [held({ forward: true, run: true }), 2],
    [held({ forward: true, run: true, brake: true }), 2],
    [held({ forward: true, run: true, steerLeft: true }), 2],
    [held({ forward: true }), 2],
    [EMPTY_INPUT, 1],
  ];
  for (const [input, seconds] of script) {
    const steps = Math.round(seconds / FIXED_STEP);
    for (let step = 0; step < steps; step += 1) {
      simulation.setInput(input);
      simulation.step(FIXED_STEP);
    }
  }
  return authoritativeState(simulation);
}

describe('graphics settings isolation (section 14)', () => {
  it('produces bit-identical gameplay at every preset', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const presets: readonly GraphicsPresetName[] = ['low', 'medium', 'high'];
    const reference = runScriptedSession(withGraphicsPreset(base, 'medium'));
    for (const preset of presets) {
      const observed = runScriptedSession(withGraphicsPreset(base, preset));
      // Exact. See the file header: a tolerance would defeat the test.
      expect(observed).toEqual(reference);
    }
  });

  it('produces bit-identical gameplay with every visual feature turned off', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const reference = runScriptedSession(base);
    const stripped: GameConfig = {
      ...base,
      visual: {
        ...base.visual,
        roadTestPattern: true,
        effects: {
          windStreaksEnabled: false,
          windStreakOnsetMetresPerSecond: 1,
          windStreakCount: 0,
          windStreakColour: 0,
          flightTrailEnabled: false,
          flightTrailColour: 0,
          brakeEffectEnabled: false,
          brakeEffectColour: 0,
          contactShadowEnabled: false,
          haloEnabled: false,
        },
        clouds: { ...base.visual.clouds, layerCount: 0, halfExtentMetres: 1 },
        sky: { ...base.visual.sky, domeRadiusMetres: 1 },
      },
      graphics: { ...GRAPHICS_PRESETS.low, skyDomeEnabled: false, effectsEnabled: false },
    };
    expect(runScriptedSession(stripped)).toEqual(reference);
  });

  it('leaves the simulation config untouched when a preset is applied', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const next = withGraphicsPreset(base, 'high');
    // Identity, not equality: these must be the SAME objects, which is what
    // makes it impossible for a preset to have edited them.
    expect(next.simulation).toBe(base.simulation);
    expect(next.movement).toBe(base.movement);
    expect(next.route).toBe(base.route);
    expect(next.character).toBe(base.character);
    expect(next.progression).toBe(base.progression);
    expect(next.stamina).toBe(base.stamina);
    expect(next.flight).toBe(base.flight);
    expect(next.presentation).toBe(base.presentation);
  });
});

describe('rendering independence from simulation (section 17)', () => {
  it('never imports rendering or UI from the simulation layers', async () => {
    // The dependency arrow in CLAUDE.md points one way: rendering -> core,
    // world, player, and never back. This reads the source rather than
    // trusting it, because an accidental import compiles perfectly and the
    // consequence (a simulation that behaves differently depending on what is
    // being drawn) would be nearly impossible to debug from a symptom.
    const layers = ['src/core', 'src/world', 'src/player', 'src/persistence'];
    const offences: string[] = [];
    for (const layer of layers) {
      for (const file of await readdir(layer)) {
        if (!file.endsWith('.ts')) {
          continue;
        }
        const text = await readFile(join(layer, file), 'utf8');
        for (const match of text.matchAll(/from '([^']+)'/g)) {
          const target = match[1] ?? '';
          if (/\/rendering\/|\/ui\/|\bthree\b/.test(target)) {
            offences.push(`${layer}/${file} imports ${target}`);
          }
        }
      }
    }
    expect(offences).toEqual([]);
  });

  it('never reads the visual or graphics config from the simulation layers', async () => {
    // The structural half of section 14. `config.visual` and `config.graphics`
    // exist on the same object the simulation holds, so nothing but a rule
    // stops a physics function reading them -- and this is that rule, checked.
    const layers = ['src/core', 'src/world', 'src/player'];
    const offences: string[] = [];
    for (const layer of layers) {
      for (const file of await readdir(layer)) {
        if (!file.endsWith('.ts')) {
          continue;
        }
        const text = await readFile(join(layer, file), 'utf8');
        if (/config\.(visual|graphics)\b/.test(text) || /\.(visual|graphics)\./.test(text)) {
          offences.push(`${layer}/${file}`);
        }
      }
    }
    expect(offences).toEqual([]);
  });
});

describe('road rendering and collision alignment (section 6)', () => {
  const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
  const visual = DEFAULT_CONFIG.visual.road;

  const BODY_SEGMENTS = DEFAULT_CONFIG.graphics.bodySegments;

  function geometryFor(chunkIndex: number, stride: number, uv = visual) {
    const chunk = route.getChunk(chunkIndex);
    const chunkStart = chunkIndex * route.config.chunkLengthMetres;
    const halfWidth = route.halfWidthAtStation(chunkStart);
    return {
      chunk,
      halfWidth,
      geometry: buildRoadGeometry(chunk, {
        halfWidthMetres: halfWidth,
        thicknessMetres: 1.2,
        sampleStride: stride,
        presentation: DEFAULT_CONFIG.presentation,
        uv,
        chunkStartStationMetres: chunkStart,
        bodySegments: BODY_SEGMENTS,
        // SPIKES OFF for the roadway and body invariants below.
        //
        // Not a weakening: those assertions are about the navigable surface
        // and the serpent's body, and they are kept at full strength on
        // exactly that geometry. M1.5's edge spikes deliberately stand ABOVE
        // the surface and reach a little beyond the collision half-width --
        // that is the feature -- so including them would make the invariants
        // untestable rather than test them. The spikes have their own
        // assertions in `serpentEdgeGeometry.test.ts`, including that nothing
        // else in the mesh rises above the surface.
        serpentEdge: { ...DEFAULT_CONFIG.visual.serpentEdge, enabled: false },
      }),
    };
  }

  /**
   * The exact tessellation error for a stride: the largest vertical distance
   * between the collision polyline and the chord the mesh draws across it.
   *
   * Computed from the chunk's own samples rather than estimated, so the test
   * has no chosen tolerance at all. A coarse mesh MUST differ from collision by
   * exactly this much -- that is what a level of detail is -- and it must not
   * differ by more, because anything more means the surface moved.
   */
  function worstChordDeviation(chunk: ReturnType<typeof route.getChunk>, stride: number): number {
    let worst = 0;
    for (let row = 0; row + stride < chunk.sampleCount; row += stride) {
      const y0 = chunk.positionY[row] ?? 0;
      const y1 = chunk.positionY[row + stride] ?? 0;
      for (let offset = 1; offset < stride; offset += 1) {
        const actual = chunk.positionY[row + offset] ?? 0;
        const chord = y0 + ((y1 - y0) * offset) / stride;
        worst = Math.max(worst, Math.abs(actual - chord));
      }
    }
    return worst;
  }

  it('puts the mesh surface on the collision surface at every level of detail', () => {
    // Strides 1, 2, 4, 6 and 8 cover every value the three presets use near
    // and far.
    for (const stride of [1, 2, 4, 6, 8]) {
      for (const chunkIndex of [0, 1, 7, 23]) {
        const { chunk, geometry } = geometryFor(chunkIndex, stride);
        const rowSpacing = chunk.sampleSpacingMetres * stride;
        let worstError = 0;
        let samples = 0;
        for (let local = 0; local < chunk.lengthMetres - rowSpacing * 2; local += 37) {
          const meshHeight = sampleMeshSurfaceHeight(
            geometry,
            chunk,
            local,
            stride,
            0.5,
            BODY_SEGMENTS,
            visual.bodyProfile,
          );
          if (meshHeight === null) {
            continue;
          }
          // The collision surface, from the same function the simulation uses
          // to decide whether the character is standing on the road.
          const collisionHeight = sampleChunk(chunk, local).position.y;
          worstError = Math.max(worstError, Math.abs(meshHeight - collisionHeight));
          samples += 1;
        }
        expect(samples).toBeGreaterThan(10);

        // Float32 vertex attributes at chunk-local magnitudes of ~1e3 m carry
        // an ULP of about 6e-5 m; two of them plus the interpolation is the
        // only slack this bound needs beyond the exact chord deviation.
        const float32Slack = 2e-4;
        const allowed = worstChordDeviation(chunk, stride) + float32Slack;
        expect(worstError).toBeLessThanOrEqual(allowed);

        // At stride 1 the mesh and collision interpolate the same lattice, so
        // they must agree to Float32 precision and nothing more.
        if (stride === 1) {
          expect(worstError).toBeLessThanOrEqual(float32Slack);
        }
      }
    }
  });

  it('never makes the mesh wider than the collision width', () => {
    // The specific failure section 6 forbids: widening the visual road so the
    // player cannot see the edge they are about to fall off.
    for (const chunkIndex of [0, 5, 19]) {
      const { geometry, halfWidth } = geometryFor(chunkIndex, 2);
      const position = geometry.getAttribute('position');
      // Chunk-local coordinates start at the chunk frame, so the lateral
      // extent of the first row is measurable directly: columns 0 and 7 are
      // the two outermost surface vertices.
      const width = Math.hypot(
        position.getX(7) - position.getX(0),
        position.getZ(7) - position.getZ(0),
      );
      // Within a micrometre of exactly the collision width -- not wider.
      expect(width).toBeLessThanOrEqual(halfWidth * 2 + 1e-6);
      expect(width).toBeGreaterThanOrEqual(halfWidth * 2 - 1e-6);
    }
  });

  it('never lifts the mesh above the collision surface', () => {
    // The other tempting shortcut section 6 forbids: raising the road so the
    // character stops intersecting it. The mesh surface must sit ON the
    // centreline height, not above it.
    const { chunk, geometry } = geometryFor(11, 1);
    const position = geometry.getAttribute('position');
    // Fourteen vertices per tessellation row: eight surface columns (the two
    // rim boundaries are duplicated so the rim is a band), two per side wall,
    // two for the underside.
    // The row stride is no longer a constant 14: M1.4-D1's swept body emits
    // `2 * bodySegments + 1` cross-section points instead of four wall
    // vertices and two underside ones. Asked of the builder rather than
    // hardcoded, which is what stopped three call sites going wrong at once.
    const VERTICES_PER_ROW = verticesPerMeshRow(BODY_SEGMENTS, visual.bodyProfile);
    expect(position.count % VERTICES_PER_ROW).toBe(0);
    for (let row = 0; row < 40; row += 1) {
      const expected = chunk.positionY[row] ?? 0;
      for (const column of [0, 1, 2, 3, 4, 5, 6, 7]) {
        // Four decimal places: 0.1 mm, which is the Float32 noise floor on a
        // chunk-local coordinate of order 1e3 m, and three orders of magnitude
        // below any lift a player could perceive.
        expect(position.getY(row * VERTICES_PER_ROW + column)).toBeCloseTo(expected, 4);
      }
    }
  });

  it('emits three material groups, so the underside is a surface of its own', () => {
    const { geometry } = geometryFor(3, 2);
    expect(geometry.groups).toHaveLength(3);
    const total = geometry.groups.reduce((sum, group) => sum + group.count, 0);
    expect(total).toBe(geometry.getIndex()?.count ?? 0);
    for (const group of geometry.groups) {
      // Every group must have triangles. An empty group means a surface that
      // was specified and never built -- which is how an underside silently
      // fails to exist.
      expect(group.count).toBeGreaterThan(0);
      expect(group.count % 3).toBe(0);
    }
  });

  it('hangs the rounded body below the surface, reaching its full depth', () => {
    const { chunk, halfWidth, geometry } = geometryFor(3, 1);
    const position = geometry.getAttribute('position');
    expect(chunk.sampleCount).toBeGreaterThan(0);
    const surfaceY = position.getY(0);
    // The body's points follow the eight surface columns. The arc runs from
    // the left road edge round the belly to the right, so its midpoint is the
    // lowest vertex and the two ends sit exactly ON the surface.
    const bodyStart = ROAD_SURFACE_COLUMNS;
    const bodyPoints = BODY_SEGMENTS * 2 + 1;
    const expectedDepth = bodyDepthMetres(
      halfWidth,
      visual.bodyDepthFraction,
      visual.bodyMaximumDepthMetres,
    );
    // The belly reaches the full depth.
    const bellyY = position.getY(bodyStart + Math.floor(bodyPoints / 2));
    expect(surfaceY - bellyY).toBeCloseTo(expectedDepth, 4);
    // And the arc's ends meet the road surface exactly, so there is no gap
    // and no overlap between the roadway and the body (§7).
    expect(surfaceY - position.getY(bodyStart)).toBeCloseTo(0, 6);
    expect(surfaceY - position.getY(bodyStart + bodyPoints - 1)).toBeCloseTo(0, 6);
    // Every body vertex is at or below the surface -- §5 requires the visual
    // body never to rise above the navigable road.
    for (let point = 0; point < bodyPoints; point += 1) {
      expect(position.getY(bodyStart + point)).toBeLessThanOrEqual(surfaceY + 1e-6);
    }
  });

  it('keeps the navigable edges exactly where they were (§5)', () => {
    // The authoritative road edges must not move. The body's arc ENDS on
    // them, so this checks the two against each other rather than against a
    // remembered number.
    const { halfWidth, geometry } = geometryFor(3, 1);
    const position = geometry.getAttribute('position');
    const bodyPoints = BODY_SEGMENTS * 2 + 1;
    const leftEdge = { x: position.getX(0), z: position.getZ(0) };
    const rightEdge = {
      x: position.getX(ROAD_SURFACE_COLUMNS - 1),
      z: position.getZ(ROAD_SURFACE_COLUMNS - 1),
    };
    const bodyLeft = {
      x: position.getX(ROAD_SURFACE_COLUMNS),
      z: position.getZ(ROAD_SURFACE_COLUMNS),
    };
    const bodyRight = {
      x: position.getX(ROAD_SURFACE_COLUMNS + bodyPoints - 1),
      z: position.getZ(ROAD_SURFACE_COLUMNS + bodyPoints - 1),
    };
    expect(bodyLeft.x).toBeCloseTo(leftEdge.x, 6);
    expect(bodyLeft.z).toBeCloseTo(leftEdge.z, 6);
    expect(bodyRight.x).toBeCloseTo(rightEdge.x, 6);
    expect(bodyRight.z).toBeCloseTo(rightEdge.z, 6);
    // And the edges are a full road width apart.
    expect(Math.hypot(rightEdge.x - leftEdge.x, rightEdge.z - leftEdge.z)).toBeCloseTo(
      halfWidth * 2,
      4,
    );
  });

  it('is UV-continuous across a real chunk boundary', () => {
    const maximumVOf = (chunkIndex: number): number => {
      const { geometry } = geometryFor(chunkIndex, 1);
      const uv = geometry.getAttribute('uv');
      let maximum = 0;
      for (let index = 0; index < uv.count; index += 1) {
        maximum = Math.max(maximum, uv.getY(index));
      }
      return maximum;
    };

    // Both chunks span the same V range, because V is local -- which is what
    // keeps it inside Float32's useful precision at station 999,999 km.
    expect(maximumVOf(5)).toBeCloseTo(maximumVOf(4), 9);
    // And the V the next chunk's zero has to match is a whole number of tiles.
    const atChunkEnd = longitudinalV(
      route.config.chunkLengthMetres,
      visual.surfaceTileLengthMetres,
    );
    expect(Math.abs(atChunkEnd - Math.round(atChunkEnd))).toBeLessThan(1e-9);
  });

  it('winds every triangle to agree with its normal attribute', () => {
    // D-31. A triangle whose geometric normal disagrees with its vertex normal
    // is either lit from the wrong side (a `DoubleSide` material flips the
    // shading normal for back faces) or culled entirely (a `FrontSide` one).
    // Both happened: the road was lit by the hemisphere light's warm ground
    // colour and came out brown, and the side walls never drew at all.
    //
    // This checks the property directly, for every triangle in every group, so
    // it covers the surface, the walls and the underside at once.
    const { geometry } = geometryFor(2, 2);
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const index = geometry.getIndex();
    if (index === null) {
      throw new Error('expected an indexed geometry');
    }
    let checked = 0;
    let disagreeing = 0;
    for (let triangle = 0; triangle < index.count / 3; triangle += 1) {
      const i0 = index.getX(triangle * 3);
      const i1 = index.getX(triangle * 3 + 1);
      const i2 = index.getX(triangle * 3 + 2);
      const edge1 = [
        position.getX(i1) - position.getX(i0),
        position.getY(i1) - position.getY(i0),
        position.getZ(i1) - position.getZ(i0),
      ] as const;
      const edge2 = [
        position.getX(i2) - position.getX(i0),
        position.getY(i2) - position.getY(i0),
        position.getZ(i2) - position.getZ(i0),
      ] as const;
      const geometric = [
        edge1[1] * edge2[2] - edge1[2] * edge2[1],
        edge1[2] * edge2[0] - edge1[0] * edge2[2],
        edge1[0] * edge2[1] - edge1[1] * edge2[0],
      ] as const;
      const length = Math.hypot(geometric[0], geometric[1], geometric[2]);
      if (length < 1e-9) {
        // A degenerate triangle has no normal to agree with.
        continue;
      }
      const attribute = [normal.getX(i0), normal.getY(i0), normal.getZ(i0)] as const;
      const dot =
        (geometric[0] * attribute[0] + geometric[1] * attribute[1] + geometric[2] * attribute[2]) /
        length;
      checked += 1;
      if (dot <= 0) {
        disagreeing += 1;
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(disagreeing).toBe(0);
  });

  it('carries modulation in the vertex colours, not the base colour', () => {
    // D-30. The base colour must live in exactly one place -- the texture --
    // because the material multiplies the two. Carrying it in both turned pale
    // ivory (233, 217, 185) into mid-tan (213, 185, 134): a brown road where
    // section 4 asks for pale ivory. A screenshot caught it; this makes sure it
    // stays caught.
    const { geometry } = geometryFor(2, 2);
    const colour = geometry.getAttribute('color');
    // Columns 2 and 5 are the plain road surface between rim and stripe, on an
    // unbanded row. They must be NEUTRAL, so the texture alone decides the
    // colour of the road.
    for (const column of [2, 5]) {
      expect(colour.getX(column)).toBeCloseTo(1, 6);
      expect(colour.getY(column)).toBeCloseTo(1, 6);
      expect(colour.getZ(column)).toBeCloseTo(1, 6);
    }
    // And the rim must CONTRAST with the surface, in either direction, or the
    // only hazard in the game stops being legible. Direction is a palette
    // choice -- on the old terracotta road a lighter rim was right, on pale
    // ivory a darker one is -- so the assertion is on the ratio.
    //
    // 1.2 is the floor: the first M1.4-A palette shipped a rim at 1.10, a 10%
    // difference marking the edge of a road the player falls off, and nothing
    // caught it.
    const rimLuminance =
      colour.getX(0) * 0.2126 + colour.getY(0) * 0.7152 + colour.getZ(0) * 0.0722;
    const contrast = rimLuminance > 1 ? rimLuminance : 1 / rimLuminance;
    expect(contrast).toBeGreaterThanOrEqual(1.2);

    // And the rim must be a BAND: both vertices of the rim quad carry the same
    // modulation, so the colour does not interpolate away across it (D-32).
    for (const channel of ['getX', 'getY', 'getZ'] as const) {
      expect(colour[channel](1)).toBeCloseTo(colour[channel](0), 6);
      expect(colour[channel](6)).toBeCloseTo(colour[channel](7), 6);
    }
  });

  it('keeps U within one repeat across the road, at every width', () => {
    const { geometry } = geometryFor(13, 2);
    const uv = geometry.getAttribute('uv');
    // Surface columns 0 and 7 are the physical edges, so U must be exactly 0
    // and exactly one repeat -- never clipped, never past the edge.
    expect(uv.getX(0)).toBeCloseTo(0, 6);
    expect(uv.getX(7)).toBeCloseTo(visual.surfaceWidthRepeats, 6);
  });
});

describe('save compatibility across the visual change (section 19)', () => {
  it('round-trips a save without the visual config appearing in it', () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
    for (let step = 0; step < 240; step += 1) {
      simulation.setInput(held({ forward: true, run: true }));
      simulation.step(FIXED_STEP);
    }
    const record = captureSave({
      state: simulation.state,
      anchor: simulation.anchor,
      profileId: 'default',
      revision: 1,
      attemptEpoch: 0,
      world: {
        generationVersion: 4,
        worldSeed: DEFAULT_WORLD_SEED,
        worldIdentityHash: 'a027a568c1923e4e',
        manifestIdentity: '',
      },
      attemptId: 'attempt-1',
      attemptStartTick: 0,
      attemptStartedAtIso: '2026-11-30T00:00:00.000Z',
      attemptStatus: 'active',
      createdAtIso: '2026-11-30T00:00:00.000Z',
      savedAtIso: '2026-11-30T00:00:00.000Z',
      gameVersion: 'test',
      resetCount: 0,
      lifetimeFurthestRoutePositionMetres: simulation.state.distances.furthestRoutePositionMetres,
    });
    // The save must contain nothing visual. If a colour or a preset ever
    // reached a save, M1.4-A would have broken every existing save by
    // changing the palette -- which section 21 forbids.
    const serialised = JSON.stringify(record);
    expect(serialised).not.toMatch(/graphics|cloudLayerCount|surfaceTileLength|zenith/i);

    // And a save restores identically regardless of the graphics preset in
    // force when it is loaded.
    const lowConfig = withGraphicsPreset(cloneConfig(DEFAULT_CONFIG), 'low');
    const highConfig = withGraphicsPreset(cloneConfig(DEFAULT_CONFIG), 'high');
    const lowSimulation = new Simulation(DEFAULT_WORLD_SEED, lowConfig);
    const highSimulation = new Simulation(DEFAULT_WORLD_SEED, highConfig);
    restoreSave(record, lowSimulation.state, lowConfig);
    restoreSave(record, highSimulation.state, highConfig);
    expect(authoritativeState(highSimulation)).toEqual(authoritativeState(lowSimulation));
  });
});
