/**
 * Builds the road ribbon for one chunk as a Three.js geometry.
 *
 * Vertices are in CHUNK-LOCAL coordinates (relative to the chunk's own start
 * frame), so their magnitudes never exceed roughly the chunk length. The mesh
 * is then positioned by the chunk's frame relative to the current anchor. This
 * is the whole reason Float32 vertex attributes stay accurate at station
 * 999,999 km.
 *
 * The geometry is intentionally crude: a coloured slab with visible side walls,
 * a bright strip along each physical edge, and alternating tonal bands along
 * the road. The bands and rims are technical materials, not artwork: a flat
 * single-colour road seen at a shallow camera angle gives the player neither a
 * sense of speed nor a cue for how far off-centre they are, and the edge — the
 * only hazard in the game — becomes invisible. Final materials are the art
 * agent's responsibility.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
} from 'three';
import type { RouteChunk } from '../world/PathGenerator.js';
import type { WorldPresentationConfig } from '../config/GameConfig.js';

export interface RoadMeshOptions {
  readonly halfWidthMetres: number;
  readonly thicknessMetres: number;
  readonly sampleStride: number;
  readonly presentation: WorldPresentationConfig;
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

export function buildRoadGeometry(chunk: RouteChunk, options: RoadMeshOptions): BufferGeometry {
  const presentation = options.presentation;
  const hw = options.halfWidthMetres;
  const rim = Math.min(presentation.roadRimWidthMetres, hw * 0.3);
  const stride = Math.max(1, Math.floor(options.sampleStride));

  const surface = new Color(presentation.roadColour);
  const rimColour = new Color(presentation.roadRimColour);
  const edge = new Color(presentation.roadEdgeColour);
  const stripe = new Color(presentation.roadStripeColour);
  const wallBase = edge.clone().multiplyScalar(0.55);

  // Pre-shaded band variants, so no Color is allocated inside the loop.
  const bandContrast = presentation.roadBandContrast;
  const surfaceBanded = surface.clone().multiplyScalar(bandContrast);
  const rimBanded = rimColour.clone().multiplyScalar(bandContrast);

  // Six columns across the surface: outer rim, inner, centre stripe pair,
  // inner, outer rim. The stripe is coloured only on alternate bands, so it
  // reads as a dashed centre line in phase with the tonal banding.
  const stripeHalfWidth = Math.min(presentation.roadStripeHalfWidthMetres, hw * 0.12);
  const palettes: readonly (readonly Color[])[] = [
    [rimColour, surface, stripe, stripe, surface, rimColour],
    [rimBanded, surfaceBanded, surfaceBanded, surfaceBanded, surfaceBanded, rimBanded],
  ];
  const columns: Columns = {
    lateralOffsets: [-hw, -hw + rim, -stripeHalfWidth, stripeHalfWidth, hw - rim, hw],
    colourIndices: [0, 1, 2, 3, 4, 5],
  };

  const indices: number[] = [];
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];

  const pushVertex = (
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    colour: Color,
  ): number => {
    const index = positions.length / 3;
    positions.push(px, py, pz);
    normals.push(nx, ny, nz);
    colours.push(colour.r, colour.g, colour.b);
    return index;
  };

  const rowStarts: number[] = [];
  const leftWallRows: number[] = [];
  const rightWallRows: number[] = [];

  for (let i = 0; i < chunk.sampleCount; i += stride) {
    const cx = chunk.positionX[i] ?? 0;
    const cy = chunk.positionY[i] ?? 0;
    const cz = chunk.positionZ[i] ?? 0;
    const yaw = chunk.yawRadians[i] ?? 0;
    const pitch = chunk.pitchRadians[i] ?? 0;
    const lx = Math.sin(yaw);
    const lz = Math.cos(yaw);
    const [nx, ny, nz] = surfaceNormal(yaw, pitch);

    // Tonal band parity from the station, so bands stay in phase across chunk
    // boundaries as long as the band length divides the chunk length.
    const localStation = i * chunk.sampleSpacingMetres;
    const bandParity =
      Math.floor(localStation / presentation.roadBandLengthMetres) % 2 === 0 ? 0 : 1;
    const palette = palettes[bandParity] ?? palettes[0] ?? [];

    // Road surface row.
    let rowStart = -1;
    for (let c = 0; c < columns.lateralOffsets.length; c += 1) {
      const offset = columns.lateralOffsets[c] ?? 0;
      const colourIndex = columns.colourIndices[c] ?? 1;
      const colour = palette[colourIndex] ?? surface;
      const index = pushVertex(cx + lx * offset, cy, cz + lz * offset, nx, ny, nz, colour);
      if (c === 0) {
        rowStart = index;
      }
    }
    rowStarts.push(rowStart);

    // Side walls: outward normal, top and bottom vertex per side.
    const leftTop = pushVertex(cx - lx * hw, cy, cz - lz * hw, -lx, 0, -lz, edge);
    pushVertex(cx - lx * hw, cy - options.thicknessMetres, cz - lz * hw, -lx, 0, -lz, wallBase);
    leftWallRows.push(leftTop);

    const rightTop = pushVertex(cx + lx * hw, cy, cz + lz * hw, lx, 0, lz, edge);
    pushVertex(cx + lx * hw, cy - options.thicknessMetres, cz + lz * hw, lx, 0, lz, wallBase);
    rightWallRows.push(rightTop);
  }

  const rows = rowStarts.length;
  const columnCount = columns.lateralOffsets.length;

  for (let r = 0; r < rows - 1; r += 1) {
    const a = rowStarts[r];
    const b = rowStarts[r + 1];
    if (a === undefined || b === undefined) {
      continue;
    }
    for (let c = 0; c < columnCount - 1; c += 1) {
      indices.push(a + c, b + c, a + c + 1);
      indices.push(a + c + 1, b + c, b + c + 1);
    }

    const lt = leftWallRows[r];
    const lt2 = leftWallRows[r + 1];
    if (lt !== undefined && lt2 !== undefined) {
      indices.push(lt, lt + 1, lt2);
      indices.push(lt2, lt + 1, lt2 + 1);
    }

    const rt = rightWallRows[r];
    const rt2 = rightWallRows[r + 1];
    if (rt !== undefined && rt2 !== undefined) {
      indices.push(rt, rt2, rt + 1);
      indices.push(rt + 1, rt2, rt2 + 1);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function createRoadMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: DoubleSide,
    flatShading: false,
  });
}

export function createRoadMesh(
  chunk: RouteChunk,
  options: RoadMeshOptions,
  material: MeshStandardMaterial,
): Mesh {
  const mesh = new Mesh(buildRoadGeometry(chunk, options), material);
  mesh.name = `road-chunk-${chunk.chunkIndex}`;
  mesh.frustumCulled = true;
  return mesh;
}
