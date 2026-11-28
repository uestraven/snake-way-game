# Dragon Ball Z: Snake Way

A third-person endurance adventure: a virtual pilgrimage along the entire
1,000,000 kilometres of Snake Way, on foot, held key by held key.

**Status: M0.1 — technical foundation plus high-speed validation. Development
complete, human validation pending.** This is not a game yet. It is a
prototype that answers "can this be built", and a set of documents that answer
"what would it cost".

---

## Quick start

```bash
npm install
npm run dev          # then open http://127.0.0.1:5173/
```

Controls: `W`/`↑` forward, `S`/`↓` back, `A`/`D` steer, `Shift` run (while
moving forward), `Space` jump (experiment), `Esc` pause, `F1` developer tools.

To play through it properly, follow
**[`docs/playtests/M0_HUMAN_VALIDATION.md`](docs/playtests/M0_HUMAN_VALIDATION.md)**.

---

## What M0 contains

- A finite, deterministic, procedurally generated pathway addressed by arc
  length, with a total authoritative length of exactly 1,000,000 km.
- Manual movement: walking, running, backward, steering, falling. No automatic
  movement and no automatic steering.
- A fixed 60 Hz simulation that is independent of the render frame rate and
  cannot be advanced by wall-clock time.
- A four-space coordinate strategy with a floating origin, measured and
  verified at 0, 100,000, 500,000, 999,999 and 1,000,000 km.
- Physical road edges with no invisible barriers, and a temporary reset on
  falling.
- A technical HUD and a developer panel.
- Ten developer speed fixtures from 40 km/h to 100,000 km/h, each in three
  geometry presets, with a speed-aware camera and two movement models.
- 244 unit and integration tests, 19 browser tests, a production build, and an
  automated check that no developer code reaches it.

## What M0 does not contain

No artwork, no Goku, no sound, no stamina, no persistence, no Princess Snake,
no King Kai's planet, and no generated full-length route. See
[`CLAUDE.md`](CLAUDE.md) §8 for the complete out-of-scope list.

---

## Read this before approving the milestone

Two documents contain decisions that only the project owner can make.

| Document | What it asks |
|---|---|
| [`docs/architecture/WORLD_SCALE_FEASIBILITY.md`](docs/architecture/WORLD_SCALE_FEASIBILITY.md) | A literal 1,000,000 km takes 2.9 years at prototype running speed. Finishing in a day needs roughly Mach 30, at which an 11 m road is about six pixels wide when you need to react to it. Four options; one recommendation; your call. |
| [`docs/art/CHARACTER_RENDERING_FEASIBILITY.md`](docs/art/CHARACTER_RENDERING_FEASIBILITY.md) | How Goku should be rendered. A working directional-sprite experiment now exists; the direction count, camera depression angle and download budget are waiting on you. |
| [`docs/milestones/M01.md`](docs/milestones/M01.md) | M0.1: four review findings, five defects fixed, ten speed fixtures, and the one new blocker — **the generated route passes through itself about 6,000 times.** |

Then play it: [`docs/playtests/M01_HIGH_SPEED_VALIDATION.md`](docs/playtests/M01_HIGH_SPEED_VALIDATION.md).

Twelve further open design decisions: [`docs/design/GAME_DESIGN.md`](docs/design/GAME_DESIGN.md) §10.

---

## Documentation map

```
CLAUDE.md                                        agent operating instructions, requirements, governance
docs/design/GAME_DESIGN.md                       approved requirements vs proposed decisions, open questions
docs/architecture/ARCHITECTURE.md                systems, coordinates, collision, risks
docs/architecture/WORLD_SCALE_FEASIBILITY.md     what 1,000,000 km actually costs
docs/architecture/decisions/ADR-*.md             consequential technical decisions
docs/art/CHARACTER_RENDERING_FEASIBILITY.md      sprite vs rigged 3D vs hybrid
docs/architecture/HIGH_SPEED_MOVEMENT.md         movement models, substepping, collision tiers, fixture geometry
docs/milestones/M0.md                            objectives, deliverables, acceptance matrix, defects
docs/milestones/M01.md                           M0.1 review findings, defects, acceptance matrix
docs/playtests/M01_HIGH_SPEED_VALIDATION.md      how to drive the ten speed fixtures
docs/playtests/M0_HUMAN_VALIDATION.md            how to play it and what to report
docs/evidence/                                   generated reports and screenshots
```

---

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | dev server on `127.0.0.1:5173` |
| `npm run build` | type-check, then production build to `dist/` |
| `npm run preview` | serve the production build on `127.0.0.1:4173` |
| `npm test` | unit and integration tests |
| `npm run test:e2e` | browser tests (needs a Playwright Chromium build) |
| `npm run verify` | format, lint, type-check, test, build |
| `npm run report:precision` | regenerate `docs/evidence/precision-report.txt` |
| `npm run report:generation` | regenerate `docs/evidence/generation-benchmark.txt` |
| `npm run report:fixtures` | regenerate the speed fixture geometry tables |
| `npm run report:topology` | route self-intersection experiment |
| `npm run report:drift` | full-route accumulation drift (~50 s) |
| `npm run check:production` | assert no developer code in a production build |
| `npm run find:seed` | re-derive the default world seed from its criteria |

A specific stretch of road can be reproduced with `?seed=snake-way-0003`.

---

## Stack

TypeScript 5.9 (strict) · Three.js 0.187 · Vite 8 · Vitest 5 ·
Playwright 1.62 · ESLint 10 · Prettier 3. No backend. Node 22.12+.

The dev and preview servers bind to `127.0.0.1` deliberately. Do not widen
them; use an SSH local port forward if the prototype needs to be shown
elsewhere.

---

## Division of responsibilities

| Agent | Owns |
|---|---|
| Claude Code | all software: architecture, physics, geometry, rendering, tests, tooling |
| ChatGPT | all final artwork: character, environment, textures, UI, effects |

The coding agent may create primitive placeholders and technical materials. It
must not produce final production artwork. No production artwork exists in this
repository.

---

**The road is the game.**
