# CLAUDE.md — Dragon Ball Z: Snake Way

Operating instructions for the coding agent on this repository. Read this
before changing anything.

---

## 1. Project vision

A third-person endurance adventure built around Goku's journey along Snake Way
in the Other World.

The game is a **virtual pilgrimage**. The player manually traverses the entire
1,000,000 kilometres of Snake Way before reaching King Kai's planet. The
experience is about perseverance, isolation, atmosphere, physical improvement
and careful navigation — not combat and not conventional RPG systems.

Snake Way is a continuous, finite, procedurally generated three-dimensional
pathway suspended above an ocean of golden clouds. It is **not** an endless
runner: it has a definite beginning, a finite length and a definitive ending.

**The road is the game.**

---

## 2. Approved design requirements

Owner-approved. Do not change without explicit authorisation from the project
owner.

| ID  | Requirement                                                                     |
| --- | ------------------------------------------------------------------------------- |
| R01 | Goku is the playable character.                                                 |
| R02 | The game takes place on Snake Way in the Other World.                           |
| R03 | Snake Way has a total authoritative length of exactly 1,000,000 kilometres.     |
| R04 | The player must physically hold forward to move forward.                        |
| R05 | The player must hold Shift while moving forward to run.                         |
| R06 | Snake Way has physical edges from which the player can fall.                    |
| R07 | Falling from Snake Way resets the player's journey position to kilometre zero.  |
| R08 | Running experience and permanent physical improvements survive failed attempts. |
| R09 | Princess Snake is an entirely optional side quest.                              |
| R10 | King Kai's planet is the final destination.                                     |
| R11 | The game is designed as a virtual pilgrimage.                                   |
| R12 | Claude Code performs all software development.                                  |
| R13 | ChatGPT produces all final visual artwork.                                      |

### Architectural defaults (owner-established, same force as above)

Deterministic procedural generation. One universal world seed. Identical road
geometry across attempts. No automatic movement. No offline progression. No
fast travel. No distance-protecting checkpoints. No invisible barriers along
the road edges. No automatic steering. No conventional combat system. No
artificial obstacles or collectible currencies. Persistent single-player
progression. Third-person perspective. Browser-based execution.

**Do not implement mechanisms that contradict these.** If a technical problem
appears to require contradicting one, document the problem and escalate. Do
not silently change the design to make the code easier.

---

## 3. Development roadmap

| Milestone | Scope                                | Status                                         |
| --------- | ------------------------------------ | ---------------------------------------------- |
| M0        | Foundation and technical feasibility | development complete, human validation pending |
| M1        | Procedural Snake Way                 | development complete, human validation pending |
|           | M1.1–M1.3 refinements, persistence   | development complete, human validation pending |
|           | M1.4-A visual foundation             | development complete, human validation pending |
|           | M1.4-C1 static Goku artwork (A02)    | development complete, human validation pending |
|           | M1.4-C1-V camera visual evaluation   | evaluation complete, owner decision pending    |
|           | M1.4-C2 running animation (A03)      | development complete, browser suite run PARTIAL |
|           | M1.4-C3 airborne animation (A04–A07) | development complete, human validation pending |
|           | M1.4-D1 road materials, serpent body | development complete, human validation pending |
|           | M1.4-D2 golden cloud ocean (E04)     | development complete, visuals rejected by owner |
|           | M1.4-D2-R §4 golden foundation       | development complete, human validation pending |
|           | M1.4-D2-R P1 procedural cloud geometry | appearance approved by owner                   |
|           | M1.4-D2-O cloud density and culling  | development complete, density approval pending |
| M1.5      | Serpent edge geometry and deflection | development complete, human validation pending |
|           | M1.5 pre-playtest correction pass    | development complete, human validation pending |
|           | M1.4-E05-D/R/F celestial sky and horizon | sky approved by owner; E05 retained, not used   |
|           | M1.4-D3 environmental closure        | complete except E03; M1.4 closure BLOCKED      |
| M2        | Movement, camera and falling         | not started                                    |
| M3        | Running experience and stamina       | not started                                    |
| M4        | Persistence and attempt management   | not started                                    |
| M5        | Other World rendering                | not started                                    |
| M6        | Goku production assets               | not started                                    |
| M7        | Million-kilometre world validation   | not started                                    |
| M8        | Princess Snake optional side quest   | not started                                    |
| M9        | King Kai's planet and completion     | not started                                    |
| M10       | Journey interface and audio          | not started                                    |
| M11       | Human playtesting and balancing      | not started                                    |
| M12       | Release validation and deployment    | not started                                    |

---

## 4. Coding-agent responsibilities

Architecture, programming, physics, procedural geometry, rendering systems,
shaders and materials, camera systems, input handling, asset loading and
integration, persistence, testing, performance optimisation, build tooling,
deployment.

Permitted: simple geometric placeholders, debug meshes, temporary technical
materials.

**Not permitted:** generating, repainting or substituting final production
character artwork, environment artwork or textures. When final artwork is
needed, write a precise asset request instead.

---

## 5. Art-agent responsibilities (ChatGPT)

Art direction, character reference sheets, character sprites and animation
artwork, environment artwork, textures, sky assets, UI graphics, visual-effect
artwork, production asset specifications.

Asset requests live in `docs/art/`.

---

## 6. Milestone governance

These four states are distinct and must never be conflated:

1. **Development complete** — the code is written and the automated checks pass.
2. **Automated validation complete** — the recorded test results are real and
   were actually executed.
3. **Human validation pending** — the project owner has not yet played it.
4. **Milestone approved** — the project owner has explicitly approved it.

The coding agent may declare 1 and 2. **Only the project owner may declare 3
resolved and 4 reached.** Never mark human validation complete on the owner's
behalf. Do not begin the next milestone without explicit approval.

Report every acceptance criterion as `PASS`, `FAIL`, `PARTIAL`, `BLOCKED` or
`PENDING HUMAN VALIDATION`. Never use `PASS` for anything unverified. Never
conceal a defect to make a milestone look finished.

---

## 7. Testing expectations

- Tests must be meaningful, not coverage theatre. Test the rule, not the
  implementation detail.
- Every numerical tolerance in a test must be justified in a comment that says
  what the tolerance represents. "It passes" is not a justification.
- Never report a test as passing if it was not executed. If the environment
  cannot run something, say so and give reproducible manual instructions.
- `npm run verify` must be clean before a milestone is reported.
- Simulation logic must be testable without a browser. Anything that imports
  `three` or touches the DOM belongs in `src/rendering/`, `src/ui/` or
  `src/devtools/`.

---

## 8. Prohibited scope expansion

Do not implement a later milestone's production systems while working on an
earlier one. Architecture _planning_ for later milestones is encouraged;
production implementation is not.

Specifically out of scope until their milestone is approved: complete
million-kilometre route generation, production chunk streaming, the final
running-experience and stamina systems, production persistence, save
import/export, attempt history, Princess Snake's palace and quest logic, King
Kai's planet, the arrival sequence, production Goku artwork and animation,
production environmental artwork, music, final menus, final HUD, multiplayer,
leaderboards, combat, monetisation, public deployment.

Limited, clearly labelled technical experiments are permitted when they are
necessary to establish feasibility.

---

## 9. Recording architectural decisions

Any decision that constrains future work gets an ADR in
`docs/architecture/decisions/` named `ADR-NNNN-short-title.md` with sections:

```
# ADR-NNNN: Title
Status: proposed | accepted | superseded by ADR-MMMM
Date: YYYY-MM-DD
Milestone: M0
## Context
## Decision
## Alternatives considered
## Consequences
## Open risks
```

Rules:

- One decision per ADR. Do not edit an accepted ADR's decision; supersede it.
- An ADR that changes the meaning of an approved requirement is `proposed`
  until the owner approves it, and must say so in the first line.
- Link the ADR from `docs/architecture/ARCHITECTURE.md`.

---

## 10. Code conventions

- TypeScript strict mode, no `any`, no non-null assertions.
- **Units in identifiers.** `routePositionMetres`, `speedMetresPerSecond`,
  `deltaSeconds`, `yawRadians`. Never mix metres with kilometres or
  milliseconds with seconds without an explicit conversion at the boundary.
- **No scattered balance numbers.** Every tunable lives in
  `src/config/GameConfig.ts`.
- **No global mutable state.** The debug bridge on `window` is the single
  deliberate exception and is read-only.
- **Simulation does not depend on rendering.** The dependency arrow points one
  way: `rendering` → `core`/`world`/`player`, never back.
- Prefer boring, explicit code over clever abstraction. Do not add an
  abstraction layer for a second case that does not exist yet.

### Developer-only code

Anything developer-only lives behind `DEVTOOLS_ENABLED`
(`src/devtools/devtoolsEnabled.ts`) and is reached through a **dynamic import
inside that branch**, so a production build drops it. New developer-only
modules must be added to `DEVELOPER_ONLY_MODULES` in `vite.config.ts` and to
the forbidden-string list in `scripts/check-production-build.mjs`. Access
`import.meta.env.VITE_ENABLE_DEVTOOLS` with **dot notation only** — Vite does
not statically replace bracket access, which silently defeats the elimination.

### Sign conventions

Two signs were wrong in M0 and both are now load-bearing (see
`docs/milestones/M01.md` REV-01). Under the frame convention in
`src/world/Frames.ts`:

- increasing yaw is a **LEFT** turn, so steering right **lowers** the heading
  offset;
- the lateral velocity component is **`-sin(headingOffset)`**, not `+sin`;
- the Frenet arc-length factor is **`1 + lateral * curvature`**, because
  `dN/ds = +kT` here, not the textbook `-kT`.

Do not "simplify" any of these without re-deriving them. They have regression
tests that assert the geometry, not the implementation.

### Security

The dev server and preview server bind to `127.0.0.1` on purpose
(`vite.config.ts`). Do not change them to `0.0.0.0` or `true`. If the
prototype has to be shown on another machine, use an SSH local port forward.

---

## 11. Useful commands

```bash
npm install            # install dependencies
npm run dev            # dev server on http://127.0.0.1:5173
npm run build          # type-check then production build (no developer tools)
npm run verify         # format + lint + typecheck + tests + build
npm run check:production    # assert no developer code in a production build
npm test               # unit and integration tests
npm run test:e2e       # browser tests (needs a Chromium build)
npm run report:precision    # large-coordinate precision report
npm run report:generation   # chunk generation benchmark
npm run report:fixtures     # M0.1 speed fixture geometry, all presets
npm run report:topology     # route self-intersection experiment
npm run report:drift        # full-route accumulation drift (~50 s)
npm run find:seed           # re-derive the default world seed

# M1 and later: world build, validation and measurement
npm run build:manifest      # rebuild the route manifest (~15 min)
npm run validate:route      # 21 whole-route geometry and topology checks
npm run report:terrain      # formation distribution, by label
npm run report:geometry     # what the road ACTUALLY does, by length
npm run report:progression  # the curve, and the journey duration it implies
npm run report:braking      # measured stopping times and distances
npm run report:flight       # stamina and flight balance against running
npm run report:flight-topology  # what flight makes reachable
npm run report:shortcuts    # shortcut gap distribution
npm run report:jumps        # measured jump capability
npm run report:collision    # high-speed collision probe
npm run report:performance  # sustained simulation profile
npm run report:visual       # M1.4-A road/cloud/texture cost and UV precision
npm run report:pivots       # M1.4-C3 character pivot and scale table, A02-A07
```

Browser tests build with `VITE_ENABLE_DEVTOOLS=true`, because they assert
against the developer bridge. A plain `npm run build` excludes it.

**Do not run `npm run build`, `npm run verify` or `npm run check:production`
while the browser suite is running.** The preview server serves `dist/`, and
those commands rebuild it — `check:production` rebuilds it *without* the
developer bridge, so every test after that point fails waiting for
`window.__snakeWay`. This has cost two full suite runs; the failures look like
product defects and are not.
