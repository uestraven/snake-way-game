/**
 * Deterministic checksums for corruption detection (M1.3 section 15).
 *
 * **Not a security mechanism.** Section 15 says so and this file repeats it,
 * because a checksum in a save file invites exactly that misreading: a player
 * who edits their own save can recompute the checksum, and in a local
 * single-player game that is their business. What this catches is a truncated
 * write, a partially flushed IndexedDB transaction, a corrupted file, and a
 * save whose fields have been accidentally mutated between read and restore.
 *
 * ## Why canonical serialisation
 *
 * `JSON.stringify` preserves insertion order, so two records with identical
 * values can serialise differently and hash differently. That would make the
 * checksum depend on the order the serialiser happened to build an object in,
 * which is exactly the kind of accidental fragility this is supposed to
 * detect. So keys are sorted at every level before hashing.
 *
 * Numbers get the same treatment for a subtler reason: `JSON.stringify(0.1)`
 * and `JSON.stringify(1e-1)` agree, but `-0` stringifies as `0` while
 * `Object.is(-0, 0)` is false, and `NaN` and `Infinity` stringify as `null`.
 * A save containing `NaN` must FAIL validation rather than hash as if it
 * contained `null`, so this throws on a non-finite number instead of hashing
 * one -- the validator's job is to reject it, and the checksum's job is not to
 * paper over it first.
 */

/** Marker for a value that must never reach a checksum. */
export class NonFiniteNumberError extends Error {
  constructor(path: string, value: number) {
    super(`non-finite number at ${path}: ${String(value)}`);
    this.name = 'NonFiniteNumberError';
  }
}

/**
 * Serialises a value with sorted keys and explicit number handling.
 *
 * Exported because the export file format uses it too: an independently
 * validated file (section 16) needs the same canonical form to recompute the
 * checksum, and a second implementation would drift from this one.
 */
export function canonicalise(value: unknown, path = '$'): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new NonFiniteNumberError(path, value);
    }
    // `-0` is distinguishable from `0` in the simulation (a velocity of -0
    // carries a direction) but not in JSON, so it is normalised here rather
    // than left to produce two checksums for one value.
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item, index) => canonicalise(item, `${path}[${index}]`)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      // `undefined` members are dropped, matching JSON semantics, so an
      // optional field that is absent and one that is explicitly undefined
      // hash identically.
      .filter(([, member]) => member !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalise(member, `${path}.${key}`)}`)
      .join(',')}}`;
  }
  // Functions, symbols and bigints cannot appear in a save record. Reaching
  // here means the serialiser put something in that the schema does not allow.
  throw new TypeError(`cannot canonicalise ${typeof value} at ${path}`);
}

/**
 * FNV-1a, 64 bits as two 32-bit halves.
 *
 * The same construction as `worldIdentityHash`, for the same reason: it
 * detects accidental difference, it is a dozen lines, and it needs no
 * dependency. A cryptographic hash would imply a guarantee this does not make.
 */
export function checksumOf(value: unknown): string {
  const text = canonicalise(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((code << 3) | (i & 7)), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
