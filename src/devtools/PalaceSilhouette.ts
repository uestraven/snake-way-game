/**
 * A primitive palace silhouette at the reserved station (M1.1 §15).
 *
 * The owner's report was simply "could not locate Princess Snake", and the
 * reason was that M1 reserved kilometre 400,000 and put nothing there. A
 * reservation is invisible.
 *
 * This is the smallest thing that answers that: a recognisable palace
 * silhouette in primitive geometry, standing off the left side of the road at
 * the reserved station, visible from the road at a distance. It is a LANDMARK,
 * not architecture -- boxes and cones, no textures, no detail. Final artwork is
 * ChatGPT's (R13) and the quest is M8's.
 *
 * Developer-only, for the same reason the planet placeholder is: it stands in
 * for artwork that does not exist, and shipping a placeholder as if it were
 * the game would misrepresent what has been built.
 */

import {
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Scene,
} from 'three';

/** Where the palace stands, in anchor-frame metres. */
export interface PalacePlacement {
  readonly centre: { readonly x: number; readonly y: number; readonly z: number };
  readonly yawRadians: number;
}

/**
 * Offsets from the road, metres.
 *
 * Far enough to the side that the palace is clearly OFF the pathway (the
 * pathway is 11 m wide), and low enough that it reads as standing on
 * something below rather than floating at road height.
 */
export const PALACE_LATERAL_OFFSET_METRES = 170;
export const PALACE_VERTICAL_OFFSET_METRES = -34;

export class PalaceSilhouette {
  private readonly scene: Scene;
  private group: Group | null = null;
  /**
   * The meshes, kept typed.
   *
   * Walking `group.children` gives `Object3D`, and narrowing it with
   * `instanceof Mesh` yields a mesh whose geometry is `any` -- which the lint
   * rules rightly reject. Holding the list avoids casting.
   */
  private readonly meshes: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];

  constructor(scene: Scene) {
    this.scene = scene;
  }

  private add(
    group: Group,
    geometry: BufferGeometry,
    material: MeshStandardMaterial,
    position: readonly [number, number, number],
    rotationY = 0,
  ): void {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.y = rotationY;
    group.add(mesh);
    this.meshes.push(mesh);
  }

  private build(): Group {
    const group = new Group();
    group.name = 'princess-snake-palace-placeholder';

    // Deliberately flat, unlit-looking materials: this is a silhouette, and a
    // placeholder that looks like finished art invites being mistaken for it.
    const stone = new MeshStandardMaterial({ color: 0xcdbfd8, roughness: 0.95 });
    const roof = new MeshStandardMaterial({ color: 0x9a5b86, roughness: 0.9 });

    // A terrace, a central hall, four corner towers with conical roofs, and a
    // taller keep. Recognisable as a palace from a long way off, which is the
    // only requirement it has.
    this.add(group, new BoxGeometry(120, 6, 90), stone, [0, 3, 0]);
    this.add(group, new BoxGeometry(70, 26, 46), stone, [0, 19, 0]);
    this.add(group, new ConeGeometry(46, 20, 4), roof, [0, 42, 0], Math.PI / 4);
    this.add(group, new CylinderGeometry(13, 15, 58, 12), stone, [-16, 35, 0]);
    this.add(group, new ConeGeometry(18, 26, 12), roof, [-16, 77, 0]);

    for (const [x, z] of [
      [-48, -34],
      [-48, 34],
      [48, -34],
      [48, 34],
    ] as const) {
      this.add(group, new CylinderGeometry(8, 9, 40, 10), stone, [x, 26, z]);
      this.add(group, new ConeGeometry(11, 16, 10), roof, [x, 54, z]);
    }

    this.scene.add(group);
    return group;
  }

  /** Shows the silhouette at a placement in anchor-frame coordinates. */
  show(placement: PalacePlacement): void {
    this.group ??= this.build();
    this.group.position.set(placement.centre.x, placement.centre.y, placement.centre.z);
    this.group.rotation.y = placement.yawRadians;
    this.group.visible = true;
  }

  hide(): void {
    if (this.group !== null) {
      this.group.visible = false;
    }
  }

  dispose(): void {
    if (this.group === null) {
      return;
    }
    this.scene.remove(this.group);
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
    }
    this.meshes.length = 0;
    this.group = null;
  }
}
