# Proposal — isolating verification builds from production build commands

**Status:** recommendation only. Nothing implemented. Raised by the
M1.4-E05-D review §6 after the problem recurred during E05 integration.

---

## 1. The problem, stated precisely

`npm run test:e2e` builds `dist/` with `VITE_ENABLE_DEVTOOLS=true` and serves
it. `npm run build`, `npm run verify` and `npm run check:production` all write
to the **same** `dist/`, and `check:production` writes it *without* the
developer bridge.

So a production command run while the browser suite is live replaces the files
under the running preview server. Every test after that point hangs waiting for
`window.__snakeWay`, which no longer exists. The failures look like product
defects and are not.

CLAUDE.md documents this and records that it has cost two full suite runs. **I
then did it again during this milestone** — `check:production` and
`npm run build`, while the E05 suite was mid-flight — which is the evidence
that a written rule in a file is not the right control for this. It is a
sequencing hazard with a silent, misleading failure mode, and it should be
prevented mechanically.

---

## 2. What I recommend

**A separate output directory for the browser suite.** One line of config, no
new tooling, no build-system change.

The browser suite builds and serves `dist-e2e/`; production commands keep
`dist/`. They cannot collide because they do not share a path.

Concretely:

| Command | Writes | Serves |
| --- | --- | --- |
| `npm run build`, `verify` | `dist/` | — |
| `npm run check:production` | `dist-production-check/` *(already separate)* | — |
| `npm run test:e2e` | **`dist-e2e/`** | `dist-e2e/` |

`check:production` already does exactly this — it builds into
`dist-production-check` and removes it afterwards — so the pattern is
established in this repository and needs only to be extended to the e2e path.

Implementation sketch, for whoever picks it up:

- `playwright.config.ts`: set the web server's command and `outDir` to
  `dist-e2e`, via `vite build --outDir dist-e2e` and
  `vite preview --outDir dist-e2e`.
- `.gitignore`: add `dist-e2e/`.
- `playwright.production.config.ts` already targets its own build; leave it.

**Why this and not a lock.** A lock file (`.build-lock`, checked by each npm
script) would also work and would additionally catch two *production* commands
racing each other. But it introduces a new failure mode — a stale lock after a
crashed run, which blocks every build until someone deletes a file — and it
solves a problem that has not occurred. Separate directories remove the shared
resource rather than arbitrating access to it, which is the stronger fix and
the smaller change.

**Cost.** One extra `dist`-sized directory on disk (~5 MB) and a second build
when switching between production and e2e work. The e2e suite already rebuilds
every run, so in practice this is free.

---

## 3. What I am explicitly not proposing

The review says not to redesign the build system during E05, and I agree. So
not this:

- a build orchestration layer or task runner;
- content-hashed or versioned dist directories;
- a dev-server-based e2e suite (Playwright against `vite dev` would remove the
  build entirely, but it would also stop testing the *built* bundle, which is
  the thing `check:production` exists to police);
- changes to how `DEVTOOLS_ENABLED` is injected.

---

## 4. Interim control, in force now

Until the above is implemented, the rule stands as written in CLAUDE.md: no
`build`, `verify` or `check:production` while the browser suite is running.

What I changed in my own practice after breaking it twice in this milestone:
run the browser suite **last**, after `verify` and `check:production` have
both completed, and treat any build command issued while a suite is live as
grounds to stop the suite and discard its results rather than trusting a
partial pass. That is what I did here — the contaminated run was stopped and
its screenshots deleted before the final run.

---

## 5. Recommendation

Implement the `dist-e2e` split as a standalone chore, outside a milestone, at
whatever point it is convenient. It is roughly a ten-line change across
`playwright.config.ts`, `package.json` and `.gitignore`, and it retires a
documented recurring hazard permanently.
