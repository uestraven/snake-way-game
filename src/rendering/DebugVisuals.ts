/**
 * Developer-only visualisations.
 *
 * These are built from the same sample tables the simulation uses for
 * collision, so what is drawn is literally the collision boundary rather than
 * an approximation of it. They are hidden by default and are expected to be
 * excluded from a production build (see docs/milestones/M0.md, outstanding
 * issues).
 */

import { BufferAttribute, BufferGeometry, Line, LineBasicMaterial, LineSegments } from 'three';
import type { RouteChunk } from '../world/PathGenerator.js';

/** Lifted slightly so the lines are not z-fighting the road surface. */
const LIFT_METRES = 0.05;

export function buildCentrelineGeometry(chunk: RouteChunk, stride: number): BufferGeometry {
  const step = Math.max(1, Math.floor(stride));
  const points: number[] = [];
  for (let i = 0; i < chunk.sampleCount; i += step) {
    points.push(
      chunk.positionX[i] ?? 0,
      (chunk.positionY[i] ?? 0) + LIFT_METRES,
      chunk.positionZ[i] ?? 0,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  return geometry;
}

/**
 * The two lines |lateral| = halfWidth. Crossing one of these is exactly the
 * condition that makes the character airborne in PlayerPhysics.
 */
export function buildCollisionBoundaryGeometry(
  chunk: RouteChunk,
  halfWidthMetres: number,
  stride: number,
): BufferGeometry {
  const step = Math.max(1, Math.floor(stride));
  const segments: number[] = [];
  let previous: { lx: number; ly: number; lz: number; rx: number; ry: number; rz: number } | null =
    null;

  for (let i = 0; i < chunk.sampleCount; i += step) {
    const cx = chunk.positionX[i] ?? 0;
    const cy = (chunk.positionY[i] ?? 0) + LIFT_METRES;
    const cz = chunk.positionZ[i] ?? 0;
    const yaw = chunk.yawRadians[i] ?? 0;
    const lx = Math.sin(yaw) * halfWidthMetres;
    const lz = Math.cos(yaw) * halfWidthMetres;
    const current = {
      lx: cx - lx,
      ly: cy,
      lz: cz - lz,
      rx: cx + lx,
      ry: cy,
      rz: cz + lz,
    };
    if (previous !== null) {
      segments.push(previous.lx, previous.ly, previous.lz, current.lx, current.ly, current.lz);
      segments.push(previous.rx, previous.ry, previous.rz, current.rx, current.ry, current.rz);
    }
    previous = current;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(segments), 3));
  return geometry;
}

export function createCentrelineMaterial(): LineBasicMaterial {
  return new LineBasicMaterial({ color: 0xfff066 });
}

export function createCollisionMaterial(): LineBasicMaterial {
  return new LineBasicMaterial({ color: 0x33ff99 });
}

export function createCentrelineObject(
  chunk: RouteChunk,
  stride: number,
  material: LineBasicMaterial,
): Line {
  const line = new Line(buildCentrelineGeometry(chunk, stride), material);
  line.name = `centreline-${chunk.chunkIndex}`;
  return line;
}

export function createCollisionObject(
  chunk: RouteChunk,
  halfWidthMetres: number,
  stride: number,
  material: LineBasicMaterial,
): LineSegments {
  const segments = new LineSegments(
    buildCollisionBoundaryGeometry(chunk, halfWidthMetres, stride),
    material,
  );
  segments.name = `collision-${chunk.chunkIndex}`;
  return segments;
}
