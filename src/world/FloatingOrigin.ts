/**
 * Coordinate rebasing ("floating origin").
 *
 * The route is 1e9 metres long. Float32 — which is what every vertex
 * attribute, matrix and depth computation on the GPU ultimately uses — has a
 * spacing of 64 metres at 1e9, so a character standing at the far end of Snake
 * Way would be unrepresentable: it could not move less than 64 m, and its mesh
 * would collapse. Float64 (a JavaScript `number`) has a spacing of about
 * 1.2e-7 m at 1e9 and is perfectly adequate, so the split is:
 *
 *   authoritative route position  -> station, Float64 metres, never rebased
 *   chunk-relative world position -> (chunk index, offset within chunk)
 *   local simulation coordinates  -> metres relative to the anchor chunk
 *   local rendering coordinates   -> the same numbers, handed to Three.js
 *
 * The anchor is a chunk index. Every piece of geometry and the player are
 * expressed relative to the anchor chunk's start frame, which keeps all
 * rendered coordinates within a few chunk lengths of the origin. Rebasing
 * changes which chunk is the anchor. It never touches station, so journey
 * progress is rebase-invariant by construction rather than by careful
 * bookkeeping.
 */

export interface RebaseEvent {
  readonly previousAnchorChunkIndex: number;
  readonly anchorChunkIndex: number;
  readonly rebaseCount: number;
}

export class FloatingOrigin {
  private anchorIndex: number;
  private rebases = 0;

  constructor(anchorChunkIndex = 0) {
    this.anchorIndex = anchorChunkIndex;
  }

  get anchorChunkIndex(): number {
    return this.anchorIndex;
  }

  get rebaseCount(): number {
    return this.rebases;
  }

  /**
   * Moves the anchor to `chunkIndex` if it is not already there.
   *
   * Returns the rebase event, or `null` if nothing changed.
   */
  setAnchor(chunkIndex: number): RebaseEvent | null {
    if (chunkIndex === this.anchorIndex) {
      return null;
    }
    const previous = this.anchorIndex;
    this.anchorIndex = chunkIndex;
    this.rebases += 1;
    return {
      previousAnchorChunkIndex: previous,
      anchorChunkIndex: chunkIndex,
      rebaseCount: this.rebases,
    };
  }

  /** Resets the anchor without counting a rebase (used by the prototype reset). */
  resetAnchor(chunkIndex: number): void {
    this.anchorIndex = chunkIndex;
  }

  /**
   * Moves the anchor and ALWAYS counts a rebase, even if the chunk index is
   * unchanged.
   *
   * Needed because a world can have several sections: moving the anchor from
   * chunk 3 of one section to chunk 3 of another is a real change of frame
   * that `setAnchor` would not notice.
   */
  forceAnchor(chunkIndex: number): RebaseEvent {
    const previous = this.anchorIndex;
    this.anchorIndex = chunkIndex;
    this.rebases += 1;
    return {
      previousAnchorChunkIndex: previous,
      anchorChunkIndex: chunkIndex,
      rebaseCount: this.rebases,
    };
  }
}
