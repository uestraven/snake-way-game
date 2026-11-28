/**
 * Rigid frames used to place chunks relative to one another.
 *
 * A frame is a position plus a yaw. Pitch is deliberately *not* part of the
 * frame: the route's pitch is defined as a function of global station, so it is
 * continuous across chunk boundaries without being carried along. Roll is
 * always zero in M0.
 *
 * Basis convention (right-handed, Y up, matching Three.js rotation about +Y):
 *
 *   forwardHorizontal(yaw) = ( cos yaw, 0, -sin yaw )
 *   lateral(yaw)           = ( sin yaw, 0,  cos yaw )   // the player's RIGHT
 *   up                     = ( 0, 1, 0 )
 *
 * So at yaw = 0 the route heads along +X, "right" is +Z, and a positive
 * curvature (increasing yaw) is a LEFT turn.
 */

export interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRadians: number;
}

export const IDENTITY_FRAME: Frame = { x: 0, y: 0, z: 0, yawRadians: 0 };

/** Rotates a vector about +Y by `yawRadians`. */
export function rotateAboutY(v: Vector3Like, yawRadians: number): Vector3Like {
  const c = Math.cos(yawRadians);
  const s = Math.sin(yawRadians);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

/**
 * Expresses `child` (given in `parent`'s coordinates) in `parent`'s parent
 * coordinates. `compose(a, b)` is "b, as seen from a's parent".
 */
export function composeFrames(parent: Frame, child: Frame): Frame {
  const rotated = rotateAboutY(child, parent.yawRadians);
  return {
    x: parent.x + rotated.x,
    y: parent.y + rotated.y,
    z: parent.z + rotated.z,
    yawRadians: parent.yawRadians + child.yawRadians,
  };
}

/** The frame that undoes `frame`. */
export function invertFrame(frame: Frame): Frame {
  const rotated = rotateAboutY({ x: -frame.x, y: -frame.y, z: -frame.z }, -frame.yawRadians);
  return { x: rotated.x, y: rotated.y, z: rotated.z, yawRadians: -frame.yawRadians };
}

/** Transforms a point given in `frame`'s coordinates into `frame`'s parent. */
export function transformPoint(frame: Frame, point: Vector3Like): Vector3Like {
  const rotated = rotateAboutY(point, frame.yawRadians);
  return { x: frame.x + rotated.x, y: frame.y + rotated.y, z: frame.z + rotated.z };
}

export function forwardHorizontal(yawRadians: number): Vector3Like {
  return { x: Math.cos(yawRadians), y: 0, z: -Math.sin(yawRadians) };
}

export function lateralDirection(yawRadians: number): Vector3Like {
  return { x: Math.sin(yawRadians), y: 0, z: Math.cos(yawRadians) };
}

/** Unit tangent for a yaw/pitch pair. Always unit length, so station is exact arc length. */
export function tangent(yawRadians: number, pitchRadians: number): Vector3Like {
  const cp = Math.cos(pitchRadians);
  return {
    x: cp * Math.cos(yawRadians),
    y: Math.sin(pitchRadians),
    z: -cp * Math.sin(yawRadians),
  };
}
