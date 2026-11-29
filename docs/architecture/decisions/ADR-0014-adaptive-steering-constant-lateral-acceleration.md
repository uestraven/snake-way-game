# ADR-0014: Steer at constant maximum lateral acceleration

Status: accepted
Date: 2026-11-29
Milestone: M1.1

## Context

M1 capped normal gameplay at 100 m/s because the owner reported movement
becoming unpredictable above it. The owner then reached ~500 m/s with developer
tools and identified the real variable:

> *"Movement at 500 m/s remained reasonably controllable on straightaways.
> Reducing steering sensitivity substantially improved high-speed control."*

So the ceiling was never about speed. It was about steering authority that did
not fall off with it.

The M0 model made this worse than it looks. Authority was a fraction of the
configured **run speed**:

```
speedFraction = |speed| / runSpeed
authority     = 1 + (authorityAtRunSpeed - 1) * speedFraction
```

Authority therefore depended on the ratio of the current speed to the maximum,
not on the speed. Raising the cap to 500 m/s would have made running at
100 m/s 48% twitchier than before — the same road at the same speed handling
differently because the player had *earned* a higher maximum. Nobody had
noticed, because the cap had never moved.

## Decision

**Maximum yaw rate is set so that maximum lateral acceleration is constant
above 100 m/s, and it depends on the actual speed and nothing else.**

```
sensitivity(v) = 1                                      v <= 30 m/s
                 linear taper 1 -> 0.6                   30 < v < 100
                 lateralBudget / (v * fullAuthority)     v >= 100
```

with `lateralBudget = 144 m/s^2` and `fullAuthority = 2.4 rad/s`. The two
regimes meet continuously at 100 m/s, where both give 60%.

This is **derived from the brief's own illustrative table**, not adopted from
it. Above 100 m/s that table's product of sensitivity and speed is constant at
60 relative units — which is `omega * v`, lateral acceleration. At 2.4 rad/s
full authority the constant is 144 m/s^2, and the derived curve reproduces the
brief's figures exactly from 100 to 500 m/s.

A player-facing sensitivity multiplier scales the whole curve.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Adopt the brief's table as a lookup** | It would work and it would be opaque. A table cannot be extrapolated past 500 m/s, cannot be reasoned about, and gives no account of why those numbers and not others. The derivation does all three. |
| **Keep the M0 fraction-of-run-speed model and retune it** | Preserves the latent defect: handling would still change when the player earns a higher maximum. |
| **A hard lateral-acceleration ceiling only** (the M0.1 `lateralAcceleration` model) | This is the `v >= 100` branch alone. Applied at all speeds it gives 2.4 rad/s only below 60 m/s and then falls away, which makes walking and early running feel sluggish for no reason — at 8 m/s there is nothing to protect the player from. |
| **Scale sensitivity with the road's curvature ahead** | Automatic steering assistance by another name, and forbidden by the architectural defaults. |

## Consequences

- **The speed ceiling can move**, which is what M1.1 §7 asked for. 500 m/s is
  measurably sustainable on a straightaway (23.2 km per simulated minute, no
  falls) and measurably not sustainable in tight terrain (it falls).
- A given stick deflection swerves the character equally hard at any speed, so
  the control's meaning stops depending on the speed.
- **The road must get gentler.** At the cap the authority is 0.288 rad/s, so
  the tightest followable radius at full stick is 1,736 m and the generator's
  high-speed radius — a third of that authority — becomes **5,208 m**, up from
  M1's 772 m. ADR-0014 and the terrain targets in §5 are the same requirement
  from two ends.
- Earning a higher maximum no longer changes how the character handles at
  speeds below it.
- Three M0.2 test fixtures had to be rewritten: they steered the character into
  position with held keys, and full authority at 30 m/s is now 2.4 rad/s where
  it was 1.08, so "step off the left edge" became "leap off sideways". They now
  place the character deliberately, which is what they were always testing.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **144 m/s^2 is 14.7 g, and it comes from the brief's table rather than from a principle.** It is the right *shape*; the magnitude is a number the owner proposed and nobody has validated by playing. |
| 2 | The taper below 100 m/s is linear because the brief's 80% at 60 m/s suggests it. Nothing derives the taper's shape. |
| 3 | Constant lateral acceleration means the *time* to change direction grows linearly with speed. At 500 m/s a 90-degree turn takes 5.5 seconds and 2.7 km. Whether that reads as "heavy" or as "unresponsive" is a human question. |
| 4 | The player-facing multiplier can be set low enough to make tight terrain untraversable. Nothing prevents it, and nothing warns. |
