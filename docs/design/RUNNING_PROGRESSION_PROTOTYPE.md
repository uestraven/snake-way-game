# Running Progression — Prototype

**Milestone:** M0.2
**Status:** experimental; **not balance**, and explicitly not a decision about
the production curve, the speed cap, the stamina system or the journey duration.

This exists because of one line of playtest feedback — *"running at 60 m/s was
genuinely fun"* — and one approved requirement: **R08, running experience and
permanent physical improvements survive failed attempts.**

---

## 1. The formula

```
maxRunSpeed(xp) = min(cap, base · (1 + xp / scale) ^ exponent)
```

| Parameter | Normal (hypothesis) | ACCELERATED (testing only) |
|---|---|---|
| `baseRunSpeedMetresPerSecond` | 30 | 30 |
| `maximumRunSpeedMetresPerSecond` (cap) | 1000 | 1000 |
| `experienceScaleMetres` | 200,000 (200 km) | **1,000 (1 km)** |
| `growthExponent` | 0.5 | 0.5 |
| `experienceGainMultiplier` | 1 | 1 |

The accelerated configuration differs **only** in the scale. It is labelled
`ACCELERATED (testing only)` everywhere it appears, including in the HUD.

### Why this shape

| Property | Consequence |
|---|---|
| Monotonic and continuous | Every eligible metre makes you measurably faster. There are no tiers, no thresholds and nothing to farm. |
| Diminishing returns (exponent 0.5) | Doubling the speed costs 3 scales, then 8, then 15. Early improvement is felt quickly; late improvement is earned over the long haul. |
| Multiplicative, not additive | The curve has the same *shape* at every speed, so it does not need re-tuning if the base changes. |
| Capped | A prototype safety rail, not a balance decision. |

### What the numbers mean

Normal configuration:

| Running distance | Max run speed |
|---|---|
| 0 | 30 m/s (108 km/h) |
| 200 km | 42.4 m/s |
| **600 km** | **60 m/s** — the speed the owner enjoyed |
| 2,000 km | 95 m/s |
| 10,000 km | 212 m/s |
| 100,000 km | 671 m/s |
| 220,000 km | 1000 m/s (cap) |

Accelerated configuration (for a short playtest):

| Running distance | Max run speed | Time at the speed reached |
|---|---|---|
| 1 km | 42.4 m/s | ~30 s |
| **3 km** | **60 m/s** | **~90 s** |
| 10 km | 99.5 m/s | ~4 min |
| 100 km | 301 m/s | ~12 min |

So a human can feel the curve's shape inside a two-minute session, which is
the point of it.

---

## 2. Eligibility

> **Experience is earned per metre of ROUTE PROGRESS made while running.**

Not per metre of path travelled. That distinction is the whole of the
eligibility rule, and it was arrived at by finding a bug: an earlier version
earned experience whenever the character was running and the station had
advanced, and `cos(−π/2)` is 6.1 × 10⁻¹⁷ rather than zero, so pure sideways
movement advanced the station by a femtometre and banked **32 m of credit for
0 m of progress** (defect D-16).

Making experience route metres closes that and several other holes at once:

| Source | Earns experience? | Why |
|---|---|---|
| Grounded running that advances the route | **yes** | the intended case |
| Standing still | no | no route progress |
| Holding Shift without forward input | no | no movement at all; `wantsRun` is false without forward input (R05) |
| Walking | no | `wantsRun` is false |
| Running backward | no | route progress is negative |
| Strafing | no | route progress is ~0 |
| Paused simulation | no | no fixed steps run, so the integrator is never called |
| Browser suspension | no | the loop discards time rather than replaying it (ADR-0005) |
| Developer teleportation | no | `devJumpToStation` does not call the integrator |
| Coordinate rebasing | no | rebasing never touches any ledger |
| Falling / airborne | no | experience accrues only in the grounded integrator |
| **Distance bypassed by a shortcut** | **no** | the bypass is computed at landing; the grounded integrator is the only thing that awards experience, and it never sees it |

Each row has a test in `tests/unit/progression.test.ts` or
`tests/integration/jumping.test.ts`.

Running the outside of a curve covers more path for less route, and is
rewarded for the route it actually earns. `lifetimeRunningMetres` separately
records path length while running, so both figures remain visible.

---

## 3. What survives a fall

| Value | Survives | Notes |
|---|---|---|
| `experienceMetres` | **yes** | R08 |
| `maxRunSpeedMetresPerSecond` | **yes** | derived from experience, so it follows |
| `eligibleRunningMetres` | **yes** | lifetime figure |
| `attemptExperienceMetres` | no | per-attempt counter, reset by a fall |
| `routePositionMetres` | no | resets to zero (R07) |
| `furthestRoutePositionMetres` | yes | unchanged from M0 |

A fall therefore costs the journey and keeps the training. That is the shape
R08 asks for, and it is what makes running a risk worth taking: running is the
only thing that earns experience, and running is what gets you killed.

**No persistence.** Refreshing the page clears everything. Production
persistence is M4 and is explicitly not implemented here.

---

## 4. Configuration and controls

`GameConfig.progression`, with three presets in the developer panel:

- **normal** — the hypothesis above
- **ACCELERATED (testing)** — 200× faster, for playtesting
- **disabled** — the configured `movement.runSpeedMetresPerSecond` is used
  directly, which is what the M0.1 speed fixtures need

Also in the panel: clear experience, and grant exactly the experience needed to
reach 60 / 150 / 600 m/s (so retention across a fall can be tested without a
long run first).

Selecting a manual speed **disables** progression, because otherwise the curve
would immediately override the chosen value. The panel says so.

---

## 5. Open design decisions

| # | Decision | Needed from the owner |
|---|---|---|
| P1 | Is continuous improvement the right shape, or should there be visible milestones? | Direction after playing |
| P2 | Is 30 m/s the right starting speed? The owner said the old 11 m/s was too slow and 60 m/s was fun; 30 is a guess at the midpoint. | A number |
| P3 | What should the production scale be? 600 km to double is a guess with no journey-duration decision behind it. | Follows from the completion-time decision (still open from M0.1) |
| P4 | Should the cap exist at all, and where? | Direction |
| P5 | Should experience come only from running, or also from walking at a lower rate? | Direction |
| P6 | Should falling cost *any* experience? Currently it costs none. | Direction |
| P7 | What else should experience buy — acceleration, braking, air control, jump height? Currently only top speed. | Direction |
| P8 | Should the shortcut bypass policy interact with experience at all? Currently it cannot. | Follows from the shortcut decision |

**None of these is being decided in M0.2.**
