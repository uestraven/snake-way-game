# A02 final technical validation

Source: artistically approved corrected atlas, retained unchanged alongside original high-resolution artwork. No generation, drawing or insignia changes. Each existing cell was extracted, cleaned, cropped and positioned separately. Proportional Lanczos scaling used only if needed to normalize height; no stretching. Low alpha (<8/255), isolated components smaller than eight pixels and distant fringe pixels removed. Selectively replaced suspect low-opacity red/yellow edge RGB with nearest stronger-alpha color when substantially different; opaque details retained. Partial alpha preserved.

Verified: 256 × 1024 RGBA PNG, embedded sRGB ICC, 256 × 256 cells, transparent RGB zeroed, all frames have 228-pixel occupied height, top y=14, bottom occupied y=241, horizontal bounds centered within one pixel of x=128. No occupied pixels at cell edges. Nominal anchor (128,241), normalized approximately (0.50,0.94). No neighboring frame contamination.

| Direction (top to bottom) | Local alpha bounds (exclusive right/bottom) | Removed fringe pixels before resize | Edge RGB corrections |
|---|---|---:|---:|
| Rear 0° | (86, 14, 170, 242) | 1051 | 0 |
| Rear-left +45° | (90, 14, 166, 242) | 835 | 0 |
| Rear-right −45° | (91, 14, 166, 242) | 829 | 0 |
| Front 180° | (85, 14, 172, 242) | 1057 | 0 |

Halo remains baked in; disable separate engine halo for experiment. Exact camera depression and halo contract cannot be confirmed without the coding agent specification. Direction angles are visual approximations. Cleanup is conservative; absolute absence of every possible color artifact is not guaranteed. Source is already rasterized at target resolution; no new detail is invented. Preview is 2× nearest-neighbor on neutral gray, not the production background.

A03 locked pending in-game integration and visual evaluation.
