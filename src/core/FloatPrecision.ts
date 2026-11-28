/**
 * Floating-point spacing helpers.
 *
 * These live in `core` rather than `devtools` because the technical HUD needs
 * them, and the HUD ships. Keeping them here is what lets the whole of
 * `src/devtools/` be dropped from a production build.
 */

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** Distance to the next representable Float64 above `value`. */
export function float64UlpMetres(value: number): number {
  const magnitude = Math.abs(value);
  if (!Number.isFinite(magnitude)) {
    return Number.NaN;
  }
  f64[0] = magnitude;
  u64[0] = (u64[0] ?? 0n) + 1n;
  const next = f64[0] ?? magnitude;
  return next - magnitude;
}

/** Distance to the next representable Float32 above `value`. */
export function float32UlpMetres(value: number): number {
  const magnitude = Math.abs(Math.fround(value));
  if (!Number.isFinite(magnitude)) {
    return Number.NaN;
  }
  f32[0] = magnitude;
  u32[0] = ((u32[0] ?? 0) + 1) >>> 0;
  const next = f32[0] ?? magnitude;
  return next - magnitude;
}

/** Error introduced by storing `value` in a Float32 (i.e. a GPU attribute). */
export function float32RoundTripErrorMetres(value: number): number {
  return Math.abs(Math.fround(value) - value);
}
