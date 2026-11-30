# A04 — Jumping ascent: review candidate

- Atlas: 768 × 256 RGBA PNG, embedded sRGB ICC profile.
- Three distinct 256 × 256 frames, left to right: extension (x 0–255), rising (256–511), compact apex (512–767).
- Source artwork retained unmodified (2172 × 724 RGBA).
- Each source cell extracted individually; largest high-alpha connected silhouette retained with a two-source-pixel edge allowance, low-alpha debris removed, proportional Lanczos resampling. Actual alpha transparency; no background or baked shadow. Fine fringe defects may remain.
- Common scale factor 218/640 (~0.341), based on estimated launch hair-to-sole distance; not independently calibrated to A02 anatomy. No per-frame height normalization or stretching.
- Recommended airborne pivot: belt center near local (128,109), normalized top-left (0.5,0.4258). Relative to nominal A02 ground anchor (128,241), this is 132 pixels above the anchor. Engine must account for the pivot convention when switching states; do not add visual jump displacement on top of physical simulation. Source belt locations estimated visually, not rig-derived.
- Measured nonzero alpha bounding boxes (exclusive right/bottom): (68,14,179,244), (68,22,183,232), (71,28,180,180). All strictly inside frame; no inter-cell contamination. Occupied heights 230,210,152 px including halo.
- Golden halo baked in. Rear-facing art, intended Turtle School emblem; exact glyph fidelity and anatomical/perspective match require human review.
- Preview: non-looping GIF, requested delays 120,120,500 ms (last hold for inspection); suggested initial playback ~8.3 fps then hold frame 3 until apex. Engine determines timing.
- Enlarged contact sheet inspected on gray: distinct poses and readable silhouette. Frame 3 is a pronounced symmetric tuck; frame 2 is asymmetric. Exact biomechanics, motion smoothness, fringe quality against game background and transitions with existing sprites remain unverified. No in-engine tests performed.
- A05 and A06 not started; combined preview deferred until A05 approval candidate exists. A02/A03 unchanged.
