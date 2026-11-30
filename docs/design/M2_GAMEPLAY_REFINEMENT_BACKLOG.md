# M2 Gameplay Refinement Backlog

**Status:** recorded, **not implemented**
**Recorded during:** M1.3 (persistence), per its section 2
**Authority:** the project owner's feedback, carried forward verbatim

M1.3 was a persistence milestone with a scope freeze on gameplay. The owner
gave movement feedback during it, and section 2 says to record it rather than
act on it:

> These are future gameplay requirements, not M1.3 implementation tasks.
>
> Do not interpret M1.3 as approval of the current experimental movement
> balance or outstanding gameplay ADRs.

Nothing in this file has been implemented. The notes under each item are
engineering context for whoever does the work — what the code does today, and
what it would take — not decisions.

---

## 1. Jump height should be independent of horizontal running speed

**The owner's words:** *"Jump height should be independent of horizontal
running speed. Goku should always be capable of a powerful vertical jump."*

**What happens today.** Jump height already is independent of horizontal
speed — the impulse is a constant 18 m/s and the hold window adds 26 m/s² for
0.28 s, neither of which consults the run speed. Measured apex is 13.35 m at
every speed from standing to 500 m/s (`docs/evidence/jump-capability.txt`).

So the owner is describing a **perception**, and the likely cause is in the
report's next column: flight *time* is also constant at 2.22 s, so a faster
jump is a longer one and the apex becomes a smaller fraction of the arc. At
30 m/s a jump is 80 m long and 13 m high; at 300 m/s it is 678 m long and the
same 13 m high. It reads as flatter because it is flatter, without being any
lower.

**Worth investigating before changing anything:** whether the complaint is
about the apex (which is already constant) or about the *shape* (which is not,
and cannot be while flight time is constant and horizontal speed varies).

## 2. Horizontal takeoff velocity should determine trajectory and reach

**The owner's words:** *"Horizontal takeoff velocity should determine jump
trajectory and horizontal reach."*

**What happens today.** It does: range is horizontal speed times flight time,
measured as very nearly linear in speed. What *also* happens, which may be the
real subject, is D-20's bound — airborne thrust is capped at
`max(takeoffSpeed, runSpeed + oneFlightsThrust)` so that holding forward in the
air cannot accelerate without limit. Takeoff velocity is therefore the dominant
term and the thrust is a nudge.

**Consider together with item 1.** "Constant height, speed-determined reach" is
precisely the current model, so the work here is probably to make it *legible*
rather than to change it.

## 3. Flight should support explicit ascending and descending

**The owner's words:** *"Flight should support explicit ascending and
descending."*

**What happens today.** `Space` ascends and `Ctrl` descends at 40 m/s, with
gravity suspended while flying (M1.2 §14). So this exists — and the fact that
the owner asked for it suggests it is not **discoverable**: the controls hint
at the bottom of the screen does not mention flight at all, and the HUD's
flight line only says `F to land`.

**Probable work:** the control hint and the flight HUD line, not the physics.

## 4. Holding Shift while flying should enable faster flight

**The owner's words:** *"Holding Shift while flying should enable faster
flight. Accelerated flight should consume additional stamina."*

**What happens today.** Shift in flight raises the ceiling from 72 m/s to
120 m/s and the cost from 8 to 15 units per second — which is item 5 as well.
Same conclusion as item 3: implemented, probably not discoverable.

## 5. Accelerated flight should consume additional stamina

See item 4. Implemented at 15 units per second against 8.

## 6. Further human fine-tuning of running, jumping, flying, braking and stamina

**The owner's words:** *"Existing running, jumping, flying, braking and stamina
mechanics require further human fine-tuning."*

Every parameter below is experimental and awaits the owner. The open questions
already recorded in `GAME_DESIGN.md` §10 as D16–D22 are the specific ones; the
measurements behind each are in `docs/evidence/`.

| Area | Current value | The question |
| --- | --- | --- |
| Running ceiling | 300 m/s (ADR-0016, `proposed`) | approved? It also decides how curved the road can be |
| Progression anchors | 11 anchors, 1,194 hours | is that the intended journey scale? |
| Braking | 70 m/s² (3.2 g) | responsive enough, predictable enough? |
| Stamina, running | 0.1 /s — a **2% tax** | too light to be a mechanic at all? |
| Stamina, flight | 8 /s, 11.3 s per bar | "extreme" enough? |
| Flight speed | 120 m/s | 300 would make flight the fastest travel for the first 7,000 km |
| Failure boundary in flight | applies | should flight get a deeper one? |

---

## Compatibility note for whoever picks this up

**Items 1 to 6 are all parameter changes, and parameters do not invalidate
saves.** A save is bound to the world's geometry
(`SAVE_COMPATIBILITY.md` §1), and jump impulses, flight speeds, stamina rates
and braking rates are not part of the world identity. So this backlog can be
worked through without breaking a pilgrimage in progress.

Two exceptions to watch:

1. **The progression curve.** Changing it changes what a given
   `experienceMetres` buys. That is *handled* — the derived maximum speed is
   recomputed on load rather than stored — but a player's speed will change
   under them, which is a design decision rather than a technical problem.
2. **Anything that touches the terrain generator.** That is the third
   compatibility category and it does invalidate saves. The ceiling change in
   M1.2 is the precedent: lowering it from 500 to 300 m/s moved the generator's
   minimum radius, which regenerated the world. If a future ceiling change is
   wanted, it should be understood as a world change.
