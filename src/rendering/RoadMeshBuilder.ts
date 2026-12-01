/**
 * Builds the road ribbon for one chunk as a Three.js geometry.
 *
 * Vertices are in CHUNK-LOCAL coordinates (relative to the chunk's own start
 * frame), so their magnitudes never exceed roughly the chunk length. The mesh
 * is then positioned by the chunk's frame relative to the current anchor. This
 * is the whole reason Float32 vertex attributes stay accurate at station
 * 999,999 km.
 *
 * ## M1.4-A: visual geometry, separated from collision (section 6)
 *
 * The brief asks for the visual road to be separated from the authoritative
 * collision geometry, and then — immediately and correctly — for the two to
 * stay aligned. Those are only compatible if the separation is about DETAIL
 * rather than about SHAPE, so that is what it is:
 *
 *  - the collision surface is the centreline sampled at `halfWidthAtStation`,
 *    and the mesh's surface vertices are placed on exactly that, from exactly
 *    those functions;
 *  - the mesh additionally has side walls, an underside, texture coordinates,
 *    three materials and a level of detail. None of those exist in collision
 *    and none of them move the surface.
 *
 * So `sampleStride` thins the *tessellation* and never the width or the
 * elevation. A test asserts the consequence directly: at a dense sweep of
 * stations, the geometry's interpolated surface sits within tessellation error
 * of the collision surface, at every level of detail.
 *
 * What is NOT permitted, and is called out here because it is the tempting
 * shortcut: widening the mesh so the player cannot see the edge they are
 * standing on, or lifting it so the character stops intersecting it. Section 6
 * forbids both. The character is anchored by its feet instead
 * (`SpriteDirection.ts`), and the rim colour makes the true edge legible.
 *
 * ## The three materials
 *
 * Index 0 is the surface, 1 the two side walls, 2 the underside. Triangles are
 * emitted grouped by material so the mesh needs one geometry and three
 * materials rather than three meshes — which matters, because this geometry is
 * rebuilt every time a chunk enters the window and there can be seven of them.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FrontSide,
  Mesh,
  MeshStandardMaterial,
  type Texture,
} from 'three';
import type { SerpentEdgeConfig } from '../config/GameConfig.js';
import type { RouteChunk } from '../world/PathGenerator.js';
import type { RoadMaterialConfig, WorldPresentationConfig } from '../config/GameConfig.js';
import { lateralU, longitudinalV, type RoadUvConfig } from './RoadUv.js';

export const ROAD_MATERIAL_SURFACE = 0;
export const ROAD_MATERIAL_SIDE = 1;
export const ROAD_MATERIAL_UNDERSIDE = 2;

export interface RoadMeshOptions {
  readonly halfWidthMetres: number;
  readonly thicknessMetres: number;
  readonly sampleStride: number;
  readonly presentation: WorldPresentationConfig;
  readonly uv: RoadUvConfig;
  /**
   * Absolute station of the chunk's first sample, metres.
   *
   * Only its remainder modulo the tile lengths is used, and with tile lengths
   * that divide the chunk length that remainder is zero — so V is computed
   * from the local station and stays small enough for Float32. See
   * `RoadUv.ts`; this parameter exists so a future non-dividing tile length
   * fails loudly in one place instead of seaming quietly everywhere.
   */
  readonly chunkStartStationMetres: number;
  /**
   * Radial segments from one road edge to the belly (M1.4-D1 §8).
   *
   * Supplied per chunk so the distant LOD can use fewer, which is the point
   * of §16: the silhouette has to stay recognisable while the vertex cost
   * falls.
   */
  readonly bodySegments: number;
  /** M1.5: the serpent's edge spikes. */
  readonly serpentEdge: SerpentEdgeConfig;
}

/**
 * One point on the visual cross-section, in the road's lateral/vertical frame.
 *
 * `lateral` is metres right of the centreline and `drop` is metres BELOW the
 * navigable surface, so the whole body is at or below the road by
 * construction -- §5's "the rounded visual body should remain at or below the
 * authoritative road surface" is a property of the parameterisation rather
 * than something checked afterwards.
 */
export interface CrossSectionPoint {
  readonly lateral: number;
  readonly drop: number;
  /** Outward normal in the same frame, unit length. */
  readonly normalLateral: number;
  readonly normalVertical: number;
  /** Arc length from the left road edge, metres. */
  readonly arcLength: number;
}

/**
 * The rounded serpent cross-section: a flattened semi-ellipse hanging below
 * the navigable surface (M1.4-D1 §5).
 *
 * Parameterised by an angle from the LEFT road edge round the belly to the
 * right, so
 *
 *   lateral = -halfWidth * cos(theta)
 *   drop    =  depth * sin(theta)
 *
 * which puts theta = 0 exactly on the left edge, theta = pi/2 at the lowest
 * point of the belly and theta = pi exactly on the right edge. Two properties
 * fall out of that and are the reason for choosing it:
 *
 *  - |lateral| <= halfWidth always, so the body never protrudes beyond the
 *    navigable edges (§5 forbids lateral protrusion);
 *  - drop >= 0 always, so nothing rises above the road surface.
 *
 * The outward normal of the ellipse is (-depth*cos, -halfWidth*sin)
 * normalised, which points left at the left edge and straight down at the
 * belly. Derived rather than approximated by differencing neighbours, so the
 * shading is correct at any tessellation -- §8 asks for smooth vertex normals
 * across the curved body and this gives the exact ones.
 *
 * Arc length is accumulated numerically. There is no closed form for an
 * ellipse's arc length, and §11 needs real arc length rather than a projected
 * height, so it is integrated over the segments actually emitted.
 */
export function roundedCrossSection(
  halfWidthMetres: number,
  depthMetres: number,
  segmentsPerSide: number,
): readonly CrossSectionPoint[] {
  const segments = Math.max(2, Math.round(segmentsPerSide)) * 2;
  const points: CrossSectionPoint[] = [];
  let arcLength = 0;
  let previousLateral = 0;
  let previousDrop = 0;
  for (let index = 0; index <= segments; index += 1) {
    const theta = (index / segments) * Math.PI;
    const lateral = -halfWidthMetres * Math.cos(theta);
    const drop = depthMetres * Math.sin(theta);
    if (index > 0) {
      arcLength += Math.hypot(lateral - previousLateral, drop - previousDrop);
    }
    previousLateral = lateral;
    previousDrop = drop;
    const rawLateral = -depthMetres * Math.cos(theta);
    const rawVertical = -halfWidthMetres * Math.sin(theta);
    const length = Math.hypot(rawLateral, rawVertical) || 1;
    points.push({
      lateral,
      drop,
      normalLateral: rawLateral / length,
      normalVertical: rawVertical / length,
      arcLength,
    });
  }
  return points;
}

/**
 * The previous rectangular slab, expressed as a cross-section.
 *
 * Retained as the developer comparison §6 asks for. Four points: down the
 * left wall, across the flat bottom, up the right wall. Its normals are the
 * true face normals rather than smoothed, because a box has creases.
 */
export function rectangularCrossSection(
  halfWidthMetres: number,
  depthMetres: number,
): readonly CrossSectionPoint[] {
  const wall = depthMetres;
  const width = halfWidthMetres * 2;
  return [
    { lateral: -halfWidthMetres, drop: 0, normalLateral: -1, normalVertical: 0, arcLength: 0 },
    {
      lateral: -halfWidthMetres,
      drop: wall,
      normalLateral: -1,
      normalVertical: 0,
      arcLength: wall,
    },
    {
      lateral: -halfWidthMetres,
      drop: wall,
      normalLateral: 0,
      normalVertical: -1,
      arcLength: wall,
    },
    {
      lateral: halfWidthMetres,
      drop: wall,
      normalLateral: 0,
      normalVertical: -1,
      arcLength: wall + width,
    },
    {
      lateral: halfWidthMetres,
      drop: wall,
      normalLateral: 1,
      normalVertical: 0,
      arcLength: wall + width,
    },
    {
      lateral: halfWidthMetres,
      drop: 0,
      normalLateral: 1,
      normalVertical: 0,
      arcLength: wall * 2 + width,
    },
  ];
}

/**
 * Body depth for a road of this width, bounded (§6).
 *
 * Depth is a fraction of WIDTH, so a wide stretch of road would get a deep
 * body -- and depth is exactly what costs clearance against road beneath it.
 * §6 asks for a bounded relationship rather than the ratio applied blindly,
 * so the cap is applied here, in one place, and reported.
 */
export function bodyDepthMetres(
  halfWidthMetres: number,
  fraction: number,
  maximumMetres: number,
): number {
  const proportional = halfWidthMetres * 2 * Math.max(0, fraction);
  return Math.min(Math.max(0.05, proportional), Math.max(0.05, maximumMetres));
}

/** Surface columns per mesh row. Eight, with duplicated rim boundaries (D-32). */
export const ROAD_SURFACE_COLUMNS = 8;

/**
 * Vertices in one longitudinal mesh row.
 *
 * The surface columns plus the swept body's cross-section points. Exported
 * because anything indexing the buffer by row -- the surface-height sampler,
 * the alignment tests -- has to agree with the builder, and this used to be a
 * hardcoded 14 in three places. When the body stopped being four wall
 * vertices and two underside ones, all three went wrong at once and the
 * sampler returned NaN.
 */
export function verticesPerMeshRow(
  bodySegments: number,
  bodyProfile: 'rectangular' | 'rounded',
): number {
  const bodyPoints =
    bodyProfile === 'rectangular' ? 6 : Math.max(2, Math.round(bodySegments)) * 2 + 1;
  return ROAD_SURFACE_COLUMNS + bodyPoints;
}

interface Columns {
  readonly lateralOffsets: readonly number[];
  readonly colourIndices: readonly number[];
}

function surfaceNormal(yawRadians: number, pitchRadians: number): [number, number, number] {
  const sp = Math.sin(pitchRadians);
  const cp = Math.cos(pitchRadians);
  return [-sp * Math.cos(yawRadians), cp, sp * Math.sin(yawRadians)];
}

export interface RoadGeometryStats {
  readonly rows: number;
  readonly vertices: number;
  readonly triangles: number;
  /** Largest V coordinate emitted, for the precision report. */
  readonly maximumV: number;
}

/** Built alongside the geometry so the report and the tests can read it. */
export function roadGeometryStats(geometry: BufferGeometry): RoadGeometryStats {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex();
  let maximumV = 0;
  if (uv !== undefined) {
    for (let i = 0; i < uv.count; i += 1) {
      maximumV = Math.max(maximumV, uv.getY(i));
    }
  }
  return {
    rows: 0,
    vertices: position?.count ?? 0,
    triangles: index === null ? 0 : index.count / 3,
    maximumV,
  };
}

export function buildRoadGeometry(chunk: RouteChunk, options: RoadMeshOptions): BufferGeometry {
  const presentation = options.presentation;
  const uvConfig = options.uv;
  const hw = options.halfWidthMetres;
  const rim = Math.min(presentation.roadRimWidthMetres, hw * 0.3);
  const stride = Math.max(1, Math.floor(options.sampleStride));
  const thickness = options.thicknessMetres;

  // ---- vertex colours are MODULATION, not colour -------------------------
  //
  // The base colour belongs to the texture, in exactly one place. Carrying it
  // in both the texture and the vertex colours multiplies it in twice, and
  // because the material multiplies them, pale ivory (233, 217, 185) came out
  // as mid-tan (213, 185, 134) -- a brown road where section 4 asks for "pale
  // ivory Snake Way surface". Looking at a screenshot is what caught it; no
  // test could have, because both values were individually correct.
  //
  // So the vertex attribute carries the RATIO of each feature's configured
  // colour to the surface colour: 1.0 for the surface itself, brighter for the
  // rim, lighter for the stripe, darker for the wall base. The structure that
  // makes the road's edge legible survives any texture, and the texture --
  // procedural today, painted later -- is the only thing that decides what
  // colour the road is.
  const surfaceColour = new Color(presentation.roadColour);
  const ratioTo = (colour: number): Color => {
    const target = new Color(colour);
    // Clamped: a configured colour far from the surface colour would produce a
    // modulation that blows out to white or crushes to black with a painted
    // texture, and the feature would stop reading as a tint of the road.
    const clamp = (value: number): number => Math.min(2.5, Math.max(0.15, value));
    return new Color(
      clamp(target.r / Math.max(1e-3, surfaceColour.r)),
      clamp(target.g / Math.max(1e-3, surfaceColour.g)),
      clamp(target.b / Math.max(1e-3, surfaceColour.b)),
    );
  };

  const surface = new Color(1, 1, 1);
  const rimColour = ratioTo(presentation.roadRimColour);
  // `roadEdgeColour` no longer modulates anything: it used to drive the side
  // wall, and the wall is now achromatic. It stays in the config because the
  // ENVIRONMENT specification still names it, and removing a configured
  // colour is a wider change than this milestone's §23 scope allows.
  const stripe = ratioTo(presentation.roadStripeColour);

  // ---- THE SIDE WALL'S MODULATION IS ACHROMATIC (M1.4-D1 §11) ------------
  //
  // It used to be `edge` -- a ratio of the warm road-detailing colour to the
  // warm ivory surface colour -- and `edge * 0.55` at the base. That is a
  // sensible modulation for a warm texture and a RECOLOURING of anything
  // else, because the ratio carries hue: MEASURED channel spread 1.243, with
  // blue multiplied 0.804x relative to red.
  //
  // E02 is blue-gray by explicit owner decision (§2, §29: "do not recolor the
  // serpent scales"). Through the old modulation the delivered #9FAAB6
  // rendered as #797D7E at the lip and #5B5E5F at the base -- warm
  // desaturated grey, with the blue identity gone. The placeholder hid this
  // completely, because its scale texture is GENERATED from that same warm
  // colour, so the tint was invisible for as long as there was no artwork.
  //
  // So the wall keeps a vertical shade and loses the hue -- and it does NOT
  // keep the old brightness either.
  //
  // A first attempt preserved the old value's luminance, on the reasoning
  // that a hue fix should not also be a brightness change. MEASURED, that
  // luminance is 0.512: it darkened the delivered #9EAAB6 to about #50575D
  // before the scene lights touched it, and the wall rendered #4F4A4C. The
  // old factor was never a property of the wall -- it was a darkening chosen
  // to make a WARM PLACEHOLDER read as a shadowed side, and applying it to
  // painted artwork is "baking additional lighting into the supplied
  // artwork", which §11 forbids in those words.
  //
  // So the lip is unmodulated and the artwork renders at its own value.
  // The flat wall's fixed-height mapping and its two shade colours are gone
  // with the rectangular profile: the swept body derives its transverse UV
  // from real arc length and its shade from depth, per sample. `RoadUv`'s
  // `sideHeightRepeats` survives only for the rectangular comparison, where
  // it is unused because that profile's arc length is its own geometry.
  const bandContrast = presentation.roadBandContrast;
  const surfaceBanded = surface.clone().multiplyScalar(bandContrast);
  const rimBanded = rimColour.clone().multiplyScalar(bandContrast);

  const stripeHalfWidth = Math.min(presentation.roadStripeHalfWidthMetres, hw * 0.12);

  // ---- the rim is a BAND, not a gradient (D-32) ---------------------------
  //
  // The boundary vertex at -hw + rim is DUPLICATED: once carrying the rim
  // modulation and once carrying the surface, so the quad between -hw and
  // -hw + rim is a constant-coloured band and the transition happens across a
  // zero-width quad instead of across the rim itself.
  //
  // With a single shared vertex -- which is what M0 had -- the rim colour
  // interpolated linearly to the surface colour over the whole 0.9 m of rim,
  // so the edge marker faded out and only the outermost pixel row carried any
  // contrast at all. Measured on a screenshot: 3% of luminance difference
  // across the edge region, for the one hazard in the game. The vertex colour
  // was correct and the interpolation threw it away.
  //
  // Eight columns, seven quads, two of which are degenerate and cost no
  // pixels. 14 vertices per row rather than 12.
  const palettes: readonly (readonly Color[])[] = [
    [rimColour, rimColour, surface, stripe, stripe, surface, rimColour, rimColour],
    [
      rimBanded,
      rimBanded,
      surfaceBanded,
      surfaceBanded,
      surfaceBanded,
      surfaceBanded,
      rimBanded,
      rimBanded,
    ],
  ];
  const columns: Columns = {
    lateralOffsets: [
      -hw,
      -hw + rim,
      -hw + rim,
      -stripeHalfWidth,
      stripeHalfWidth,
      hw - rim,
      hw - rim,
      hw,
    ],
    colourIndices: [0, 1, 2, 3, 4, 5, 6, 7],
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const uvs: number[] = [];

  const surfaceIndices: number[] = [];
  const sideIndices: number[] = [];
  const undersideIndices: number[] = [];

  /**
   * Pushes a vertex with a raw achromatic shade, allocating nothing.
   *
   * The body loop runs once per cross-section point per longitudinal sample:
   * 33 points x 1001 rows at the medium preset, so a `new Color` per vertex
   * was 33,000 allocations per chunk. MEASURED: chunk build went from 1.94 ms
   * to 9.92 ms at stride 2 -- 5.12x -- and that cost lands on the main thread
   * during chunk streaming, which showed up in CI as timeouts and short
   * distances rather than as a frame-rate number.
   */
  const pushShadedVertex = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    shade: number,
    u: number,
    v: number,
  ): number => {
    const index = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    colours.push(shade, shade, shade);
    uvs.push(u, v);
    return index;
  };

  const pushVertex = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    colour: Color,
    u: number,
    v: number,
  ): number => {
    const index = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    colours.push(colour.r, colour.g, colour.b);
    uvs.push(u, v);
    return index;
  };

  const rowStarts: number[] = [];
  const bodyRows: number[] = [];

  // ---- the cross-section, built once per chunk ---------------------------
  //
  // `halfWidthMetres` is one value for the chunk, so the profile is too. A
  // route whose width varied WITHIN a chunk would need this per sample; the
  // builder is handed a single half-width, so hoisting it is correct and
  // saves rebuilding an arc per sample.
  const bodyDepth =
    uvConfig.bodyProfile === 'rectangular'
      ? thickness
      : bodyDepthMetres(hw, uvConfig.bodyDepthFraction, uvConfig.bodyMaximumDepthMetres);
  const crossSection =
    uvConfig.bodyProfile === 'rectangular'
      ? rectangularCrossSection(hw, bodyDepth)
      : roundedCrossSection(hw, bodyDepth, options.bodySegments);
  const totalArc = crossSection[crossSection.length - 1]?.arcLength ?? 1;
  const totalArcV = totalArc / Math.max(1e-6, uvConfig.sideTileLengthMetres);
  // The belly shade, reusing the configured base factor. A rounded body needs
  // the gradient more than a flat wall did: it is what communicates volume.
  const bodyBaseShade = presentation.sideWallTopShade * presentation.sideWallBaseShade;

  // §9: which arc quads are ventral. Centred on the lowest point, spanning
  // `ventralArcFraction` of the arc, so E03 has its own material group.
  const ventralHalf = Math.max(0, Math.min(1, uvConfig.ventralArcFraction)) / 2;
  const ventralFrom = (0.5 - ventralHalf) * totalArc;
  const ventralTo = (0.5 + ventralHalf) * totalArc;

  for (let i = 0; i < chunk.sampleCount; i += stride) {
    const cx = chunk.positionX[i] ?? 0;
    const cy = chunk.positionY[i] ?? 0;
    const cz = chunk.positionZ[i] ?? 0;
    const yaw = chunk.yawRadians[i] ?? 0;
    const pitch = chunk.pitchRadians[i] ?? 0;
    const lx = Math.sin(yaw);
    const lz = Math.cos(yaw);
    const [nx, ny, nz] = surfaceNormal(yaw, pitch);

    const localStation = i * chunk.sampleSpacingMetres;
    const bandParity =
      Math.floor(localStation / presentation.roadBandLengthMetres) % 2 === 0 ? 0 : 1;
    const palette = palettes[bandParity] ?? palettes[0] ?? [];

    const surfaceV = longitudinalV(localStation, uvConfig.surfaceTileLengthMetres);
    const sideV = longitudinalV(localStation, uvConfig.sideTileLengthMetres);
    // The underside no longer has its own longitudinal mapping: the ventral
    // region is part of the swept body and shares its arc-length space, so
    // E03 will be authored at the same density as E02. The E03 request
    // records that, with the measured ventral arc length.

    // ---- road surface row --------------------------------------------------
    let rowStart = -1;
    for (let c = 0; c < columns.lateralOffsets.length; c += 1) {
      const offset = columns.lateralOffsets[c] ?? 0;
      const colourIndex = columns.colourIndices[c] ?? 1;
      const colour = palette[colourIndex] ?? surface;
      const index = pushVertex(
        cx + lx * offset,
        cy,
        cz + lz * offset,
        nx,
        ny,
        nz,
        colour,
        lateralU(offset, hw, uvConfig.surfaceWidthRepeats),
        surfaceV,
      );
      if (c === 0) {
        rowStart = index;
      }
    }
    rowStarts.push(rowStart);

    // ---- the swept serpent body -------------------------------------------
    //
    // One cross-section per longitudinal sample, swept along the route. The
    // first and last points of the arc sit EXACTLY on the navigable road
    // edges, at the same positions as the surface row's outermost columns, so
    // the body meets the roadway with no gap and no overlap. They are
    // separate vertices because the lip is a crease: the road's normal points
    // up and the flank's points outward.
    const bodyStart = positions.length / 3;
    for (const point of crossSection) {
      // §11: transverse V is accumulated CROSS-SECTION ARC LENGTH divided by
      // the physical repeat, not a projected height. On a curved body those
      // differ -- the straight-line drop from lip to belly is shorter than
      // the path over the shoulder -- and using the projection is what
      // compresses scales around the shoulders.
      const transverseV = point.arcLength / Math.max(1e-6, uvConfig.sideTileLengthMetres);
      const v = uvConfig.sideTextureFlipped ? totalArcV - transverseV : transverseV;
      // Shade from the lip down to the belly, achromatically. `drop` is
      // already metres below the surface, so this is a function of depth
      // rather than of the arc, and the belly is darkest wherever it is.
      const shadeMix = bodyDepth <= 1e-6 ? 0 : Math.min(1, point.drop / bodyDepth);
      const shade = presentation.sideWallTopShade * (1 - shadeMix) + bodyBaseShade * shadeMix;
      pushShadedVertex(
        cx + lx * point.lateral,
        cy - point.drop,
        cz + lz * point.lateral,
        lx * point.normalLateral,
        point.normalVertical,
        lz * point.normalLateral,
        shade,
        sideV,
        v,
      );
    }
    bodyRows.push(bodyStart);
  }

  const rows = rowStarts.length;
  const columnCount = columns.lateralOffsets.length;

  for (let r = 0; r < rows - 1; r += 1) {
    // ---- winding (D-31) ---------------------------------------------------
    //
    // Every triangle below is wound so its GEOMETRIC normal agrees with its
    // vertex normal attribute. That had been wrong since M0 and had two
    // consequences that hid each other:
    //
    //  - the surface is `DoubleSide`, so it still drew -- but the camera saw
    //    its back face, and a `DoubleSide` material FLIPS the shading normal
    //    for back faces. The road was therefore lit by the hemisphere light's
    //    warm GROUND colour instead of the lavender sky, which turned the pale
    //    ivory surface into a saturated brown: measured (146, 111, 68) against
    //    an albedo of (233, 217, 185);
    //  - the side walls are `FrontSide`, so they were back-face CULLED and
    //    never drew at all. The serpent-scale detailing M1.4-A added was
    //    invisible, and so was the road's thickness from the side.
    //
    // M0's terracotta road hid the first (warm light on a warm road still
    // looks like a warm road) and the second was mistaken for the slab simply
    // being thin. Both were found by sampling the pixels of a screenshot.
    const a = rowStarts[r];
    const b = rowStarts[r + 1];
    if (a !== undefined && b !== undefined) {
      for (let c = 0; c < columnCount - 1; c += 1) {
        surfaceIndices.push(a + c, a + c + 1, b + c);
        surfaceIndices.push(a + c + 1, b + c + 1, b + c);
      }
    }

    // ---- the body's quads -------------------------------------------------
    //
    // One quad per arc segment per longitudinal step. Winding is chosen so
    // the geometric normal agrees with the vertex normals emitted above --
    // the D-31 rule, and the reason the old side walls were invisible for
    // three milestones was getting exactly this wrong.
    //
    // Each quad goes to the FLANK group or the VENTRAL group by where its
    // midpoint sits along the arc, which is what gives E03 a region of its
    // own without splitting any vertices.
    const br = bodyRows[r];
    const br2 = bodyRows[r + 1];
    if (br !== undefined && br2 !== undefined) {
      for (let s = 0; s < crossSection.length - 1; s += 1) {
        const near = crossSection[s];
        const far = crossSection[s + 1];
        if (near === undefined || far === undefined) {
          continue;
        }
        // Degenerate segments are skipped rather than emitted as zero-area
        // triangles: the rectangular profile deliberately duplicates its
        // corner points to get creased normals, so it HAS zero-length arc
        // segments, and §24 asks for degenerate triangle detection.
        if (Math.abs(far.arcLength - near.arcLength) < 1e-9) {
          continue;
        }
        const midpoint = (near.arcLength + far.arcLength) / 2;
        const target =
          midpoint >= ventralFrom && midpoint <= ventralTo ? undersideIndices : sideIndices;
        target.push(br + s, br2 + s, br + s + 1);
        target.push(br2 + s, br2 + s + 1, br + s + 1);
      }
    }
  }

  // ---- the serpent's edge (M1.5 §3-§6, corrections §3) --------------------
  //
  // The lip FIRST, then the teeth on top of it. Order matters only for the
  // vertex layout the spike-apex assertions walk, and the lip is the thing
  // that is always present, so it goes first and the teeth stay last.
  const lipStats = appendEdgeLip({
    chunk,
    options,
    positions,
    normals,
    colours,
    uvs,
    indices: sideIndices,
  });
  const spikeStats = appendEdgeSpikes({
    chunk,
    options,
    positions,
    normals,
    colours,
    uvs,
    indices: sideIndices,
    lip: lipStats,
  });

  const geometry = new BufferGeometry();
  // Carried on the geometry so the renderer can report the §18 cost without
  // the builder needing a channel back to it.
  geometry.userData['edgeSpikes'] = spikeStats;
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex([...surfaceIndices, ...sideIndices, ...undersideIndices]);
  geometry.clearGroups();
  geometry.addGroup(0, surfaceIndices.length, ROAD_MATERIAL_SURFACE);
  geometry.addGroup(surfaceIndices.length, sideIndices.length, ROAD_MATERIAL_SIDE);
  geometry.addGroup(
    surfaceIndices.length + sideIndices.length,
    undersideIndices.length,
    ROAD_MATERIAL_UNDERSIDE,
  );
  geometry.computeBoundingSphere();
  return geometry;
}

/** What one chunk's edge spikes cost. */
export interface EdgeSpikeStats {
  readonly spikeCount: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
  /** False when the chunk was too distant to carry individual spikes. */
  readonly detailed: boolean;
  /** Longitudinal segments of continuous lip, per edge. */
  readonly lipSegments: number;
  readonly lipVertexCount: number;
  readonly lipTriangleCount: number;
}

/**
 * Appends the continuous supporting lip along both edges (corrections §3).
 *
 * ## The cross-section, and why it is a wedge
 *
 * Per edge, two quads per longitudinal segment:
 *
 *   inner ---- ramp ----> top          8 cm of rise over 25 cm of run
 *     |                    |           (about 18 degrees)
 *     |                 outer face     a vertical 8 cm face at halfWidth
 *     |                    |
 *   (roadway surface)   (flank below)
 *
 * The outer face is necessary rather than decorative: without it the 8 cm of
 * rise would leave the top of the serpent's flank floating 8 cm below the lip's
 * outer corner, with a sliver of sky visible through the gap. The ramp rather
 * than a second vertical face on the inboard side is what keeps this from
 * reading as a guardrail -- there is nothing to trip over and nothing
 * overhanging the road.
 *
 * ## Why the endpoints are forced
 *
 * The strip walks the chunk's own samples at the mesh stride, so it follows
 * every curve and grade exactly as the surface does. But `sampleCount - 1` is
 * not generally a multiple of the stride, so a plain strided walk would stop
 * short of the chunk's end and leave a gap at the boundary -- and would leave
 * a DIFFERENT gap when the neighbouring chunk had a different stride, which is
 * exactly what happens at an LOD transition.
 *
 * Both endpoints are therefore always emitted. Chunk N's last sample and chunk
 * N+1's first sample are the same station on the same route, so the two strips
 * meet exactly, whatever strides they were built at.
 */
function appendEdgeLip(args: {
  readonly chunk: RouteChunk;
  readonly options: RoadMeshOptions;
  readonly positions: number[];
  readonly normals: number[];
  readonly colours: number[];
  readonly uvs: number[];
  readonly indices: number[];
}): { segments: number; vertexCount: number; triangleCount: number } {
  const { chunk, options, positions, normals, colours, uvs, indices } = args;
  const edge = options.serpentEdge;
  const none = { segments: 0, vertexCount: 0, triangleCount: 0 };
  if (!edge.enabled || !edge.lipEnabled || edge.lipHeightMetres <= 0) {
    return none;
  }
  if (chunk.sampleCount < 2) {
    return none;
  }

  const stride = Math.max(1, Math.floor(options.sampleStride));
  const hw = options.halfWidthMetres;
  const lipHeight = edge.lipHeightMetres;
  const lipWidth = Math.max(0, Math.min(hw, edge.lipWidthMetres));
  const embed = edge.baseEmbedMetres;
  const shade = edge.lipShade;
  const uvConfig = options.uv;

  // The sample indices to emit: strided, with the final sample forced.
  const rows: number[] = [];
  for (let i = 0; i < chunk.sampleCount; i += stride) {
    rows.push(i);
  }
  const last = chunk.sampleCount - 1;
  if (rows[rows.length - 1] !== last) {
    rows.push(last);
  }
  if (rows.length < 2) {
    return none;
  }

  const startVertex = positions.length / 3;
  let triangleCount = 0;

  for (const side of [-1, 1] as const) {
    // Six vertices per row per edge: three cross-section points, each needed
    // twice because the ramp and the outer face meet at a crease and a shared
    // vertex cannot carry both normals.
    const rampInner: number[] = [];
    const rampTop: number[] = [];
    const faceTop: number[] = [];
    const faceBottom: number[] = [];

    for (const i of rows) {
      const cx = chunk.positionX[i] ?? 0;
      const cy = chunk.positionY[i] ?? 0;
      const cz = chunk.positionZ[i] ?? 0;
      const yaw = chunk.yawRadians[i] ?? 0;
      const pitch = chunk.pitchRadians[i] ?? 0;
      const lx = Math.sin(yaw);
      const lz = Math.cos(yaw);
      const [upX, upY, upZ] = surfaceNormal(yaw, pitch);
      const localStation = i * chunk.sampleSpacingMetres;
      const v = longitudinalV(localStation, uvConfig.sideTileLengthMetres);

      const innerLateral = side * (hw - lipWidth);
      const outerLateral = side * hw;
      // Sunk by the same embed the teeth use, so the ramp's inboard edge
      // cannot z-fight with the roadway surface it meets.
      const innerX = cx + lx * innerLateral;
      const innerY = cy - embed;
      const innerZ = cz + lz * innerLateral;
      const topX = cx + lx * outerLateral + upX * lipHeight;
      const topY = cy + upY * lipHeight;
      const topZ = cz + lz * outerLateral + upZ * lipHeight;
      const bottomX = cx + lx * outerLateral;
      const bottomY = cy - embed;
      const bottomZ = cz + lz * outerLateral;

      // Ramp normal: the surface normal tilted outward by the ramp's own
      // slope. Derived from the two edge vectors rather than assumed, so it
      // stays correct on grade and bank.
      const dx = topX - innerX;
      const dy = topY - innerY;
      const dz = topZ - innerZ;
      // Forward along the road, for the cross product.
      const fx = Math.cos(yaw) * Math.cos(pitch);
      const fy = Math.sin(pitch);
      const fz = -Math.sin(yaw) * Math.cos(pitch);
      let rnx = dy * fz - dz * fy;
      let rny = dz * fx - dx * fz;
      let rnz = dx * fy - dy * fx;
      // The cross product's sign flips with the side; force it to point up.
      if (rnx * upX + rny * upY + rnz * upZ < 0) {
        rnx = -rnx;
        rny = -rny;
        rnz = -rnz;
      }
      const rampLength = Math.hypot(rnx, rny, rnz);
      if (rampLength > 1e-9) {
        rnx /= rampLength;
        rny /= rampLength;
        rnz /= rampLength;
      } else {
        rnx = upX;
        rny = upY;
        rnz = upZ;
      }

      const outwardX = lx * side;
      const outwardZ = lz * side;

      const push = (
        px: number,
        py: number,
        pz: number,
        nx: number,
        ny: number,
        nz: number,
        u: number,
      ): number => {
        const index = positions.length / 3;
        positions.push(px, py, pz);
        normals.push(nx, ny, nz);
        colours.push(shade, shade, shade);
        uvs.push(u, v);
        return index;
      };

      rampInner.push(push(innerX, innerY, innerZ, rnx, rny, rnz, 0.5));
      rampTop.push(push(topX, topY, topZ, rnx, rny, rnz, 0.52));
      faceTop.push(push(topX, topY, topZ, outwardX, 0, outwardZ, 0.52));
      faceBottom.push(push(bottomX, bottomY, bottomZ, outwardX, 0, outwardZ, 0.54));
    }

    // Winding flips with the side, for the same reason the teeth's does: the
    // lateral axis reverses, so a fixed order would make one edge's faces
    // back-facing and they would vanish.
    const quad = (a: number, b: number, c: number, d: number): void => {
      if (side > 0) {
        indices.push(a, b, c);
        indices.push(a, c, d);
      } else {
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
      triangleCount += 2;
    };

    for (let r = 0; r + 1 < rows.length; r += 1) {
      quad(rampInner[r] ?? 0, rampInner[r + 1] ?? 0, rampTop[r + 1] ?? 0, rampTop[r] ?? 0);
      quad(faceTop[r] ?? 0, faceTop[r + 1] ?? 0, faceBottom[r + 1] ?? 0, faceBottom[r] ?? 0);
    }
  }

  return {
    segments: rows.length - 1,
    vertexCount: positions.length / 3 - startVertex,
    triangleCount,
  };
}

/**
 * Appends the serpent's edge spikes to a chunk's geometry (M1.5 §3-§6).
 *
 * ## Why they go into the side-wall index group
 *
 * They are emitted into the SAME geometry and the SAME material group as the
 * serpent's flank, which §6 asks for ("integration into the existing visual
 * roadway mesh") and which buys four things at once: the E02 scale material
 * and its lighting without choosing a colour here, no additional draw call per
 * chunk, batching and frustum culling that already exist, and disposal that
 * already happens when a chunk unloads. A separate object per spike -- which
 * §6 forbids outright -- would have been thousands of draw calls.
 *
 * ## Why placement comes from the GLOBAL station
 *
 * Each spike sits at `spikeIndex * spacing` along the route and belongs to
 * whichever chunk contains that station. That makes §5's requirements
 * properties of the construction rather than things to be checked afterwards:
 * spacing cannot drift, because every position is computed from an integer
 * index rather than accumulated; a spike cannot be duplicated at a chunk
 * boundary, because its index maps to exactly one chunk; and the pattern
 * cannot restart per chunk, because no chunk knows where the pattern began.
 *
 * The centreline is interpolated AT that station rather than snapped to the
 * nearest mesh sample, so the spacing is exact and independent of the LOD
 * stride.
 */
function appendEdgeSpikes(args: {
  readonly chunk: RouteChunk;
  readonly options: RoadMeshOptions;
  readonly positions: number[];
  readonly normals: number[];
  readonly colours: number[];
  readonly uvs: number[];
  readonly indices: number[];
  readonly lip: { segments: number; vertexCount: number; triangleCount: number };
}): EdgeSpikeStats {
  const { chunk, options, positions, normals, colours, uvs, indices, lip } = args;
  const edge = options.serpentEdge;
  const empty: EdgeSpikeStats = {
    spikeCount: 0,
    vertexCount: 0,
    triangleCount: 0,
    detailed: false,
    lipSegments: lip.segments,
    lipVertexCount: lip.vertexCount,
    lipTriangleCount: lip.triangleCount,
  };
  if (!edge.enabled || edge.spikeSpacingMetres <= 0) {
    return empty;
  }
  // DISTANT CHUNKS CARRY NO SPIKES (§6).
  //
  // Reusing the mesh's own stride as the distance signal rather than inventing
  // a second one: the road builder already raises the stride for chunks the
  // LOD considers far, so a chunk that is too coarse for its own surface
  // detail is too coarse for 0.45 m spikes. At that range a spike is a
  // fraction of a pixel, and submitting it would be the "unnecessary distant
  // geometry submission" §6 warns against -- as well as a shimmering one.
  if (Math.floor(options.sampleStride) > edge.detailStrideLimit) {
    return empty;
  }

  const spacing = edge.spikeSpacingMetres;
  const startStation = options.chunkStartStationMetres;
  const endStation = startStation + chunk.lengthMetres;
  const firstIndex = Math.ceil(startStation / spacing);
  const lastIndex = Math.floor(endStation / spacing);
  // A spike exactly on the boundary belongs to the chunk that STARTS there,
  // so the upper bound is exclusive. Without this the shared station would
  // emit a spike in both chunks and they would z-fight.
  const upperExclusive =
    Math.abs(lastIndex * spacing - endStation) < 1e-9 ? lastIndex - 1 : lastIndex;

  const halfLength = edge.spikeBaseLengthMetres / 2;
  const halfWidthAcross = edge.spikeBaseWidthMetres / 2;
  const height = edge.spikeHeightMetres;
  const embed = edge.baseEmbedMetres;
  const hw = options.halfWidthMetres;

  let spikeCount = 0;
  const startVertex = positions.length / 3;

  for (let index = firstIndex; index <= upperExclusive; index += 1) {
    const station = index * spacing;
    const local = station - startStation;
    const sample = interpolateChunkSample(chunk, local);
    if (sample === null) {
      continue;
    }
    const { x, y, z, yaw, pitch } = sample;
    // Road frame: forward along the tangent, lateral across it, up normal to
    // the surface. Using the surface normal rather than world up is what makes
    // the spikes stand correctly on banked and graded road (§4).
    const forwardX = Math.cos(yaw) * Math.cos(pitch);
    const forwardY = Math.sin(pitch);
    const forwardZ = -Math.sin(yaw) * Math.cos(pitch);
    const lateralX = Math.sin(yaw);
    const lateralZ = Math.cos(yaw);
    const [upX, upY, upZ] = surfaceNormal(yaw, pitch);

    for (const side of [-1, 1] as const) {
      // The base sits ENTIRELY INBOARD of the edge: its outer face is flush
      // with `halfWidth` and the whole footprint is on the roadway.
      //
      // It was centred ON the edge, which put half of every base out over the
      // drop. Measured: the base spanned 5.375 m to 5.625 m against a 5.5 m
      // half-width, so half of it had no road underneath -- and since the base
      // quad is not emitted, that overhanging half showed its open underside
      // and the sky through it. The owner read that as the spikes floating,
      // which is exactly what it looked like, even though the base was already
      // 2 cm BELOW the surface where it met the road.
      //
      // The navigable boundary is unchanged either way: it is
      // `|lateral| > halfWidth`, which no geometry here touches (§4, §9).
      const baseLateral = side * Math.max(0, hw - halfWidthAcross);
      const cx = x + lateralX * baseLateral;
      // Sunk slightly INTO the surface, not raised above it: the spikes are
      // part of the path, so the base belongs below the walking plane.
      const cy = y - embed;
      const cz = z + lateralZ * baseLateral;

      // Four base corners and an apex, directly above the base centre.
      //
      // NO OUTWARD LEAN. The apex used to be offset laterally, which made the
      // two long faces different shapes and gave each tooth a lopsided read;
      // the reference teeth are symmetric.
      const corners: [number, number, number][] = [
        [
          cx - forwardX * halfLength - lateralX * halfWidthAcross,
          cy - forwardY * halfLength,
          cz - forwardZ * halfLength - lateralZ * halfWidthAcross,
        ],
        [
          cx + forwardX * halfLength - lateralX * halfWidthAcross,
          cy + forwardY * halfLength,
          cz + forwardZ * halfLength - lateralZ * halfWidthAcross,
        ],
        [
          cx + forwardX * halfLength + lateralX * halfWidthAcross,
          cy + forwardY * halfLength,
          cz + forwardZ * halfLength + lateralZ * halfWidthAcross,
        ],
        [
          cx - forwardX * halfLength + lateralX * halfWidthAcross,
          cy - forwardY * halfLength,
          cz - forwardZ * halfLength + lateralZ * halfWidthAcross,
        ],
      ];
      // Height is measured from the SURFACE, not from the sunk base, so
      // changing the embed depth does not change how tall the spikes look.
      const apexRise = height + embed;
      const apex: [number, number, number] = [
        cx + upX * apexRise,
        cy + upY * apexRise,
        cz + upZ * apexRise,
      ];

      // EACH FACE GETS ITS OWN VERTICES AND ITS OWN TRUE NORMAL.
      //
      // This is the fix for a shape defect the owner reported as the spikes
      // having "a bit of an L-shape". Every vertex previously carried the road
      // SURFACE normal, so all four faces were shaded as though they were
      // horizontal: a pyramid lit as if flat reads as a plate with a foot
      // rather than as a tooth, and two adjacent faces at different angles
      // came out the same brightness and merged into one shape.
      //
      // Sharing vertices between faces cannot be made to work here -- a
      // pyramid's faces meet at hard creases, so a shared vertex would need
      // four different normals. Twelve vertices per spike instead of five is
      // the price of the creases being visible, and the creases are the shape.
      //
      // It also delivers §3.3's "subtle colour variation between spike faces"
      // for free, from the lighting rather than from an invented second
      // colour: the texture stays the sole colour authority (M1.4-D1 D-30).
      for (let face = 0; face < 4; face += 1) {
        const a = corners[face] ?? [0, 0, 0];
        const b = corners[(face + 1) % 4] ?? [0, 0, 0];

        // ORIENTATION IS DERIVED, NOT ASSUMED PER SIDE.
        //
        // This previously swapped the winding on `side > 0`, on the belief
        // that the lateral axis reversing meant the corner order reversed
        // with it. It does not: `corners` is built from fixed +/- multiples
        // of the local forward and lateral axes, and only the base CENTRE
        // moves with the side. So the swap did not correct anything -- it
        // inverted every normal on the right-hand edge.
        //
        // The consequence was visible and the owner reported it: the flank
        // material is `FrontSide`, so the right edge's outer faces were
        // back-face culled and the camera saw the lit interior of the far
        // faces instead. Hollow, inside-out teeth read exactly as the flat
        // "L-shaped" plates the left edge used to have before the per-face
        // normals went in.
        //
        // So the outward direction is MEASURED -- from the spike's own axis
        // to the midpoint of the base edge this face stands on -- and both
        // the winding and the normal are flipped together to agree with it.
        // That is correct for either side, on grade, on bank, and whatever
        // handedness the local frame turns out to have, which is what makes
        // it worth the extra arithmetic: the frame here is left-handed in
        // (forward, lateral, up), and assuming otherwise is what produced
        // the defect.
        const outX = (a[0] + b[0]) / 2 - cx;
        const outY = (a[1] + b[1]) / 2 - cy;
        const outZ = (a[2] + b[2]) / 2 - cz;

        const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
        const e2 = [apex[0] - a[0], apex[1] - a[1], apex[2] - a[2]] as const;
        let fnx = e1[1] * e2[2] - e1[2] * e2[1];
        let fny = e1[2] * e2[0] - e1[0] * e2[2];
        let fnz = e1[0] * e2[1] - e1[1] * e2[0];
        const length = Math.hypot(fnx, fny, fnz);
        if (length > 1e-9) {
          fnx /= length;
          fny /= length;
          fnz /= length;
        } else {
          fnx = upX;
          fny = upY;
          fnz = upZ;
        }
        // Flip the pair together: a normal without its winding would shade
        // correctly and still be culled, and a winding without its normal
        // would draw and still be lit from inside.
        const facesOutward = fnx * outX + fny * outY + fnz * outZ >= 0;
        const first = facesOutward ? a : b;
        const second = facesOutward ? b : a;
        if (!facesOutward) {
          fnx = -fnx;
          fny = -fny;
          fnz = -fnz;
        }

        const base = positions.length / 3;
        for (const [vertex, shade] of [
          [first, edge.spikeBaseShade],
          [second, edge.spikeBaseShade],
          [apex, edge.spikeTipShade],
        ] as const) {
          positions.push(vertex[0], vertex[1], vertex[2]);
          normals.push(fnx, fny, fnz);
          colours.push(shade, shade, shade);
          // Sampled from the scale texture's space so the teeth carry E02's
          // pattern at the same density as the flank beside them.
          uvs.push(0.5, (station % 1) * 0.5);
        }
        indices.push(base, base + 1, base + 2);
      }
      spikeCount += 1;
    }
  }

  const vertexCount = positions.length / 3 - startVertex;
  return {
    spikeCount,
    vertexCount,
    triangleCount: spikeCount * 4,
    detailed: true,
    lipSegments: lip.segments,
    lipVertexCount: lip.vertexCount,
    lipTriangleCount: lip.triangleCount,
  };
}

/**
 * Interpolates a chunk's centreline at an arbitrary local station.
 *
 * Linear between the two bracketing samples. The route is sampled finely
 * enough that linear interpolation between neighbours is well inside the
 * tolerance a 0.45 m decoration needs, and interpolating rather than snapping
 * to the nearest sample is what keeps the spacing exact and independent of the
 * mesh LOD stride.
 */
function interpolateChunkSample(
  chunk: RouteChunk,
  localStationMetres: number,
): { x: number; y: number; z: number; yaw: number; pitch: number } | null {
  const spacing = chunk.sampleSpacingMetres;
  if (spacing <= 0 || chunk.sampleCount < 2) {
    return null;
  }
  const position = localStationMetres / spacing;
  const lower = Math.floor(position);
  if (lower < 0 || lower >= chunk.sampleCount - 1) {
    return null;
  }
  const t = position - lower;
  const upper = lower + 1;
  const lerp = (array: Float64Array): number =>
    (array[lower] ?? 0) + ((array[upper] ?? 0) - (array[lower] ?? 0)) * t;
  return {
    x: lerp(chunk.positionX),
    y: lerp(chunk.positionY),
    z: lerp(chunk.positionZ),
    // Yaw is interpolated by shortest delta so a wrap between samples does not
    // spin a spike most of the way round.
    yaw:
      (chunk.yawRadians[lower] ?? 0) +
      shortestYawDelta(chunk.yawRadians[lower] ?? 0, chunk.yawRadians[upper] ?? 0) * t,
    pitch: lerp(chunk.pitchRadians),
  };
}

function shortestYawDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  } else if (delta < -Math.PI) {
    delta += Math.PI * 2;
  }
  return delta;
}

export interface RoadMaterials {
  readonly surface: MeshStandardMaterial;
  readonly side: MeshStandardMaterial;
  readonly underside: MeshStandardMaterial;
  readonly all: readonly MeshStandardMaterial[];
  dispose(): void;
}

export interface RoadTextureSet {
  readonly surface: Texture | null;
  readonly side: Texture | null;
  readonly underside: Texture | null;
}

/**
 * The three road materials.
 *
 * Vertex colours are kept and MULTIPLY the texture, but they carry modulation
 * rather than colour -- see the note in `buildRoadGeometry`. That is what keeps
 * the bright rim strip along each physical edge legible once a tiling texture
 * is applied: section 4 asks for "readable physical edges", the edge is the
 * only hazard in the game, so it is encoded in the geometry rather than left
 * to whichever texture happens to be loaded. And because it is a ratio rather
 * than a colour, it reads correctly over the procedural ivory today and over
 * painted artwork later.
 *
 * `side: FrontSide` for the walls and underside, `DoubleSide` for the surface:
 * the surface is seen from beneath during a fall and through the gap between
 * road sections, and a one-sided surface disappears from those angles.
 */
export function createRoadMaterials(
  config: RoadMaterialConfig,
  textures: RoadTextureSet,
): RoadMaterials {
  const surface = new MeshStandardMaterial({
    vertexColors: true,
    map: textures.surface,
    roughness: config.roughness,
    metalness: 0,
    side: DoubleSide,
  });
  surface.name = 'road-surface';
  const side = new MeshStandardMaterial({
    vertexColors: true,
    map: textures.side,
    roughness: config.roughness,
    metalness: 0,
    side: FrontSide,
  });
  side.name = 'road-side';
  const underside = new MeshStandardMaterial({
    vertexColors: true,
    map: textures.underside,
    // White, not the underside colour: the texture already carries it, and
    // setting both multiplies it in twice (see the modulation note in
    // `buildRoadGeometry`).
    color: new Color(0xffffff),
    roughness: 1,
    metalness: 0,
    side: FrontSide,
  });
  underside.name = 'road-underside';
  const all = [surface, side, underside];
  return {
    surface,
    side,
    underside,
    all,
    dispose(): void {
      for (const material of all) {
        material.dispose();
      }
    },
  };
}

export function createRoadMesh(
  chunk: RouteChunk,
  options: RoadMeshOptions,
  materials: RoadMaterials,
): Mesh {
  const mesh = new Mesh(buildRoadGeometry(chunk, options), [...materials.all]);
  mesh.name = `road-chunk-${chunk.chunkIndex}`;
  mesh.frustumCulled = true;
  return mesh;
}

/**
 * Samples the built geometry's surface at a local station, by interpolating
 * between tessellation rows.
 *
 * Exists for the alignment test: it answers "where did the MESH put the road
 * surface", which is the question that matters and cannot be answered by
 * re-running the same formula the builder used. Returns null outside the
 * chunk's tessellated range.
 */
export function sampleMeshSurfaceHeight(
  geometry: BufferGeometry,
  chunk: RouteChunk,
  localStationMetres: number,
  sampleStride: number,
  lateralFraction = 0.5,
  bodySegments = 16,
  bodyProfile: 'rectangular' | 'rounded' = 'rounded',
): number | null {
  const position = geometry.getAttribute('position');
  if (position === undefined) {
    return null;
  }
  const stride = Math.max(1, Math.floor(sampleStride));
  const verticesPerRow = verticesPerMeshRow(bodySegments, bodyProfile);
  const rowSpacing = chunk.sampleSpacingMetres * stride;
  const rowCount = Math.ceil(chunk.sampleCount / stride);
  const exact = localStationMetres / rowSpacing;
  const row = Math.floor(exact);
  if (row < 0 || row + 1 >= rowCount) {
    return null;
  }
  const t = exact - row;
  // Column 2 is the inner edge of the left rim and column 5 the right; the
  // surface between them is flat laterally, so either gives the surface
  // height. Use the centre pair for the mid-road case.
  const column = lateralFraction < 0.5 ? 2 : 5;
  const indexA = row * verticesPerRow + column;
  const indexB = (row + 1) * verticesPerRow + column;
  const yA = position.getY(indexA);
  const yB = position.getY(indexB);
  return yA + (yB - yA) * t;
}
