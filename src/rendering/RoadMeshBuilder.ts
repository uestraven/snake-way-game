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
  // ---- EQUAL TEXEL DENSITY ON THE WALL (M1.4-D1 §3) ----------------------
  //
  // `verticalRepeat = wallHeight / physicalRepeat`, so one square texture
  // tile covers the same number of metres up the wall as it does along the
  // road, and the scales keep the proportions they were painted with.
  //
  // Derived from `thicknessMetres`, the thickness this chunk is ACTUALLY
  // built with, rather than from a config constant: the rendered slab is
  // `max(minimumThickness, roadThickness * scale, halfWidth * 0.18)`, so a
  // wider stretch of road has a taller wall and needs a larger vertical
  // repeat to keep its texels square.
  //
  // MEASURED before the change: 4 m along by 1.2 m up for one square tile is
  // a 3.33x horizontal stretch, and the serpent scales rendered as broad flat
  // arcs rather than scales.
  const sideHeightRepeats =
    uvConfig.sideHeightRepeats ??
    Math.max(1e-4, thickness / Math.max(1e-6, uvConfig.sideTileLengthMetres));

  const wallTopShade = presentation.sideWallTopShade;
  const wallTop = new Color(wallTopShade, wallTopShade, wallTopShade);
  const baseShade = wallTopShade * presentation.sideWallBaseShade;
  const wallBase = new Color(baseShade, baseShade, baseShade);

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
  const leftWallRows: number[] = [];
  const rightWallRows: number[] = [];
  const undersideRows: number[] = [];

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
    const undersideV = longitudinalV(localStation, uvConfig.undersideTileLengthMetres);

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

    // ---- side walls --------------------------------------------------------
    //
    // V runs 0 at the top to `sideHeightRepeats` at the bottom, so the scale
    // texture's shadowed band lands on the bottom of the slab where the light
    // does not reach, rather than on the lip the player is looking at.
    // §9: the wall's V runs 0 at the lip and `sideHeightRepeats` at the base,
    // or the reverse when the developer comparison is flipped. Flipping the V
    // the MESH asks for, rather than the texture, is what keeps §9's "do not
    // modify the source texture to compensate" true.
    const wallTopV = uvConfig.sideTextureFlipped ? sideHeightRepeats : 0;
    const wallBaseV = uvConfig.sideTextureFlipped ? 0 : sideHeightRepeats;
    const leftTop = pushVertex(
      cx - lx * hw,
      cy,
      cz - lz * hw,
      -lx,
      0,
      -lz,
      wallTop,
      sideV,
      wallTopV,
    );
    pushVertex(cx - lx * hw, cy - thickness, cz - lz * hw, -lx, 0, -lz, wallBase, sideV, wallBaseV);
    leftWallRows.push(leftTop);

    const rightTop = pushVertex(
      cx + lx * hw,
      cy,
      cz + lz * hw,
      lx,
      0,
      lz,
      wallTop,
      sideV,
      wallTopV,
    );
    pushVertex(cx + lx * hw, cy - thickness, cz + lz * hw, lx, 0, lz, wallBase, sideV, wallBaseV);
    rightWallRows.push(rightTop);

    // ---- underside ---------------------------------------------------------
    //
    // New in M1.4-A. Without it the slab was hollow, and from below — which is
    // exactly where the player looks during a fall, and from the air during
    // flight — the road read as a floating paper strip.
    const undersideLeft = pushVertex(
      cx - lx * hw,
      cy - thickness,
      cz - lz * hw,
      0,
      -1,
      0,
      wallBase,
      lateralU(-hw, hw, uvConfig.undersideWidthRepeats),
      undersideV,
    );
    pushVertex(
      cx + lx * hw,
      cy - thickness,
      cz + lz * hw,
      0,
      -1,
      0,
      wallBase,
      lateralU(hw, hw, uvConfig.undersideWidthRepeats),
      undersideV,
    );
    undersideRows.push(undersideLeft);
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

    const lt = leftWallRows[r];
    const lt2 = leftWallRows[r + 1];
    if (lt !== undefined && lt2 !== undefined) {
      sideIndices.push(lt, lt2, lt + 1);
      sideIndices.push(lt2, lt2 + 1, lt + 1);
    }

    const rt = rightWallRows[r];
    const rt2 = rightWallRows[r + 1];
    if (rt !== undefined && rt2 !== undefined) {
      sideIndices.push(rt, rt + 1, rt2);
      sideIndices.push(rt + 1, rt2 + 1, rt2);
    }

    const ub = undersideRows[r];
    const ub2 = undersideRows[r + 1];
    if (ub !== undefined && ub2 !== undefined) {
      // Wound so the outward normal points down.
      undersideIndices.push(ub, ub2, ub + 1);
      undersideIndices.push(ub + 1, ub2, ub2 + 1);
    }
  }

  const geometry = new BufferGeometry();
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
): number | null {
  const position = geometry.getAttribute('position');
  if (position === undefined) {
    return null;
  }
  const stride = Math.max(1, Math.floor(sampleStride));
  const columnsPerRow = 8;
  const verticesPerRow = columnsPerRow + 4 + 2;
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
