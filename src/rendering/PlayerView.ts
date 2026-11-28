/**
 * Placeholder character.
 *
 * Deliberately primitive geometry. Its only jobs are to establish the physical
 * relationship between character size, road width and camera distance, and to
 * make the character's facing direction unambiguous so that steering can be
 * evaluated. Production Goku artwork is the art agent's deliverable (M6) and
 * must not be generated here.
 *
 * The forward indicator points along the character's local +X, which is the
 * forward direction of the route frame convention (see world/Frames.ts).
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CircleGeometry,
  ConeGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
} from 'three';
import type { CharacterConfig } from '../config/GameConfig.js';

export interface PlayerViewParts {
  readonly root: Group;
  /** Flat disc placed on the road surface, to read grounding. */
  readonly groundShadow: Mesh;
}

export function createPlayerView(character: CharacterConfig): PlayerViewParts {
  const root = new Group();
  root.name = 'player-placeholder';

  const radius = character.radiusMetres;
  const bodyLength = Math.max(0.1, character.heightMetres - 2 * radius - 0.25);

  const body = new Mesh(
    new CapsuleGeometry(radius, bodyLength, 6, 12),
    new MeshStandardMaterial({ color: 0xe8732a, roughness: 0.7 }),
  );
  body.position.y = radius + bodyLength / 2;
  body.name = 'player-body';
  root.add(body);

  const head = new Mesh(
    new SphereGeometry(radius * 0.78, 16, 12),
    new MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.6 }),
  );
  head.position.y = character.heightMetres - radius * 0.7;
  head.name = 'player-head';
  root.add(head);

  // Forward indicator: a cone along local +X.
  const nose = new Mesh(
    new ConeGeometry(radius * 0.5, radius * 1.9, 10),
    new MeshStandardMaterial({ color: 0x2f6fd0, roughness: 0.5 }),
  );
  nose.rotation.z = -Math.PI / 2;
  nose.position.set(radius * 1.25, character.heightMetres * 0.56, 0);
  nose.name = 'player-forward-indicator';
  root.add(nose);

  // Back indicator: small dark block, so orientation reads from any angle.
  const back = new Mesh(
    new CapsuleGeometry(radius * 0.22, radius * 0.9, 4, 8),
    new MeshStandardMaterial({ color: 0x14212f, roughness: 0.8 }),
  );
  back.rotation.z = Math.PI / 2;
  back.position.set(-radius * 1.05, character.heightMetres * 0.62, 0);
  back.name = 'player-back-indicator';
  root.add(back);

  // Heading plate: a flat, unlit triangle lying on top of the shoulders,
  // pointing along local +X.
  //
  // The nose cone above is invisible from the follow camera, because the
  // camera is directly behind the character and the cone points away from it.
  // Steering cannot be evaluated without a facing cue that reads from an
  // elevated rear view, so this plate exists specifically for that.
  const plate = new BufferGeometry();
  plate.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([
        radius * 2.2,
        0,
        0,
        -radius * 0.9,
        0,
        radius * 1.1,
        -radius * 0.9,
        0,
        -radius * 1.1,
      ]),
      3,
    ),
  );
  plate.setAttribute(
    'normal',
    new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3),
  );
  const heading = new Mesh(plate, new MeshBasicMaterial({ color: 0x6fe3ff, side: DoubleSide }));
  heading.position.y = character.heightMetres * 1.02;
  heading.name = 'player-heading-plate';
  root.add(heading);

  // Shoulder bar: makes yaw readable from directly above or behind.
  const shoulders = new Mesh(
    new BoxGeometry(radius * 0.35, radius * 0.22, radius * 2.4),
    new MeshStandardMaterial({ color: 0x1d3b8c, roughness: 0.6 }),
  );
  shoulders.position.set(0, character.heightMetres * 0.8, 0);
  shoulders.name = 'player-shoulders';
  root.add(shoulders);

  const groundShadow = new Mesh(
    new CircleGeometry(radius * 1.5, 20),
    new MeshBasicMaterial({ color: 0x3a1a12, transparent: true, opacity: 0.38 }),
  );
  groundShadow.rotation.x = -Math.PI / 2;
  groundShadow.name = 'player-ground-shadow';

  return { root, groundShadow };
}
