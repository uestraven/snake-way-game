/**
 * Developer-only inspection locations and view angles (M1.4-C1 §9).
 *
 * Developer-only: in `DEVELOPER_ONLY_MODULES`, reached through a dynamic
 * import behind `DEVTOOLS_ENABLED`, and its strings are in the production
 * build's forbidden list. Everything here is navigation and camera framing —
 * nothing in it can change the simulation's rules, and using any of it stops
 * the session saving, exactly as every other developer operation does
 * (§9: "developer operations must remain isolated from legitimate saved
 * progress").
 *
 * ## Why the stations are hard-coded rather than searched at runtime
 *
 * Each one was found by scanning the generated route for a formation of the
 * required kind and is recorded with the formation it landed in, so the
 * owner's inspection is reproducible and so a changed seed would make the
 * labels obviously wrong rather than quietly approximate. Searching at runtime
 * would take seconds per lookup and could silently pick a different place
 * between sessions.
 */

/** A place on the real route worth looking at the character in. */
export interface InspectionLocation {
  readonly id: string;
  readonly label: string;
  readonly stationMetres: number;
  /** What the route generator actually puts there, for the record. */
  readonly formation: string;
}

/**
 * The six locations §9 asks for, each measured on world generation 4, seed
 * `snake-way-0006`.
 */
export const INSPECTION_LOCATIONS: readonly InspectionLocation[] = [
  {
    id: 'straightaway',
    label: 'Straightaway (level)',
    stationMetres: 970_000,
    formation: 'straightaway (drift R=11,950 m), level (8 m relief)',
  },
  {
    id: 'sweeping',
    label: 'Sweeping curve',
    stationMetres: 70_000,
    formation: 'broad S (R=2,833 m, 60° each way), hilly (28 m relief)',
  },
  {
    id: 'rolling',
    label: 'Rolling hills',
    stationMetres: 170_000,
    formation: 'rolling (7 broad bends, R=2,852 m, 22° each), hilly (21 m relief)',
  },
  {
    id: 'ridge',
    label: 'Elevated ridge',
    stationMetres: 410_000,
    formation: 'winding (9 S-pairs, R=2,911 m, 20° bends), ridge (71 m relief)',
  },
  {
    id: 'cloud',
    label: 'Cloud-covered road',
    // The road is at -85 m here and the cloud surface at -60 m, so the deck is
    // 25 m inside the layer -- the only kind of place the cloud is enterable
    // at all, since flight cannot descend below the road.
    stationMetres: 249_000,
    formation: 'road elevation -85 m, cloud top -60 m',
  },
  {
    id: 'descending',
    label: 'Descending road',
    // The steepest sustained descent found by scanning the first 1,200 km:
    // -6.1% averaged over 400 m. M1.4-C1-V section 6 asks for a descending
    // scene, and a camera's depression reads differently going downhill --
    // the road falls away from the view ray, so a shallow camera sees less of
    // it.
    stationMetres: 829_600,
    formation: 'sustained -6.1% descent over 400 m',
  },
  {
    id: 'serpentine',
    label: 'Nearby serpentine formation',
    stationMetres: 890_000,
    formation: 'serpentine (16 lobes of 60°, R=888 m, closest approach 224 m)',
  },
];

/**
 * The four views the A02 package supplies, as a character heading relative to
 * the camera.
 *
 * §9 asks the owner to be able to inspect the character from the rear, the two
 * three-quarter rears and the front. The engine selects a direction from the
 * angle between the character's heading and the camera, so presenting a given
 * view means setting that relative angle — which is what
 * `relativeFacingRadians` measures and what these values are in.
 *
 * Positive is a LEFT turn by the character, matching `Frames.ts` and the A02
 * specification. At +45° the character's left side faces the camera and its
 * face appears toward screen-left.
 */
export interface InspectionView {
  readonly id: string;
  readonly label: string;
  readonly relativeDegrees: number;
  /** Which atlas row this should select, for verifying the mapping. */
  readonly expectedRow: number;
}

export const INSPECTION_VIEWS: readonly InspectionView[] = [
  { id: 'rear', label: 'Rear (0°)', relativeDegrees: 0, expectedRow: 0 },
  { id: 'rear-left', label: 'Rear-left (+45°)', relativeDegrees: 45, expectedRow: 1 },
  { id: 'rear-right', label: 'Rear-right (−45°)', relativeDegrees: -45, expectedRow: 2 },
  { id: 'front', label: 'Front (180°)', relativeDegrees: 180, expectedRow: 3 },
];

/**
 * Angles that fall BETWEEN the four supplied views, for judging the stepping.
 *
 * §5 asks how the selection system behaves across the missing angular ranges,
 * and the honest way to answer is to look at the worst cases rather than the
 * convenient ones. 112.5° is the midpoint between +45° and 180°: the single
 * worst relative angle the package can be asked for, 67.5° from the nearest
 * view it has.
 */
export const INSPECTION_GAP_ANGLES: readonly number[] = [
  22.5, 67.5, 112.5, 157.5, -22.5, -67.5, -112.5, -157.5,
];

/**
 * The character yaw that presents a given relative view, for a camera at a
 * known bearing.
 *
 * Derivation, because getting this backwards would present mirrored views and
 * look like an artwork fault. `relativeFacingRadians` returns the signed angle
 * from the camera-to-character direction to the character's forward vector, so
 * a character whose forward IS that direction reads zero — the rear view. Any
 * other view is that yaw plus the relative angle.
 *
 * `cameraBearingRadians` is `atan2(dx, dz)` of the camera-to-character vector,
 * and the yaw whose forward `(cos y, 0, -sin y)` matches a direction
 * `(sin b, 0, cos b)` is `y = atan2(-cos b, sin b)`.
 */
export function yawForView(cameraBearingRadians: number, relativeRadians: number): number {
  const awayYaw = Math.atan2(-Math.cos(cameraBearingRadians), Math.sin(cameraBearingRadians));
  return awayYaw + relativeRadians;
}
