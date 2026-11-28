/**
 * Placeholder sphere standing in for King Kai's planet (M0.2 §9).
 *
 * DEVELOPER ONLY. It lives here rather than in `src/rendering/` for a concrete
 * reason: the renderer ships, so anything named in it survives into the
 * production bundle even if it is never called. Keeping the planet in
 * `src/devtools/` means the production-build check can prove it is absent.
 *
 * This is a primitive, not artwork, and not a landable surface. The owner
 * reported that King Kai's planet is missing at the end of the road; this gives
 * the endpoint fixture something to be the end OF, and something to jump at.
 * King Kai, the arrival sequence and any final artwork are M9 and are not
 * implemented.
 */

import { Mesh, MeshStandardMaterial, Scene, SphereGeometry } from 'three';

export interface PlanetPlacement {
  readonly centre: { readonly x: number; readonly y: number; readonly z: number };
  readonly radiusMetres: number;
}

export class PlanetPlaceholder {
  private readonly scene: Scene;
  private mesh: Mesh | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /** Shows the placeholder at a position in anchor-frame coordinates. */
  show(placement: PlanetPlacement): void {
    if (this.mesh === null) {
      this.mesh = new Mesh(
        new SphereGeometry(1, 28, 20),
        new MeshStandardMaterial({ color: 0x4fa3d8, roughness: 0.85 }),
      );
      this.mesh.name = 'planet-debug-sphere';
      this.scene.add(this.mesh);
    }
    this.mesh.position.set(placement.centre.x, placement.centre.y, placement.centre.z);
    this.mesh.scale.setScalar(placement.radiusMetres);
    this.mesh.visible = true;
  }

  hide(): void {
    if (this.mesh !== null) {
      this.mesh.visible = false;
    }
  }

  dispose(): void {
    if (this.mesh !== null) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
  }
}
