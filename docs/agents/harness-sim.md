# cw5 Harness Self-Improvement Memory (SIM)

Optimizer memory for Cytoscape Web's agent harness (`AGENTS.md`, `.claude/settings.json`, `.claude/commands/`, `.serena/memories/`, `scripts/`).

## Protocol

- **Optimizer memory, not task memory.** Do not load this file during ordinary coding tasks. Read it in full before editing `AGENTS.md`, `.claude/settings.json`, `.claude/commands/`, `.serena/memories/`, or shared harness scripts, and append an attempt whenever you add, revise, or prune a harness rule.
- **Group by root cause (`H<n>`).** Record **Provenance** (`claude`, `codex`, `agy`, or `shared`), **Layer** (`interface`, `threshold`, `model-quirk`, `runner-quirk`), **Predicted** fix, and **Observed** outcome.
- **Never delete history.** Keep failed, superseded, or pruned attempts so model upgrades and multi-runner edits don't repeat dead ends or break inherited guardrails.

Next ID: H8

---

## H1. Verbose passing-test output floods agent context

- **Layer:** `interface`
- **Status:** active

### Attempts
- **2026-11-30 (seeded from `AGENTS.md` §5)**
  - **Provenance:** shared (`claude`, `codex`, `agy`)
  - **Files:** `AGENTS.md`, `package.json`, `test/playwright/quiet-reporter.ts`
  - **Change:** Added `:quiet` variants (`test:checks:quiet`, `test:unit:quiet`, `test:coverage:quiet`, `e2e:spec`) using Vitest's `minimal` reporter, Playwright's `quiet-reporter.ts`, and `CYWEB_TEST_QUIET` to suppress `debug`-logger noise.
  - **Predicted:** Agents see failures and summaries without burning context on passing-test logs.
  - **Observed:** Pre-SIM rule (ported from `AGENTS.md`).

---

## H2. Local full-suite Playwright runs flake under worker contention and waste minutes

- **Layer:** `interface`
- **Status:** active

### Attempts
- **2026-11-30 (seeded from `AGENTS.md` §5, `.claude/settings.json`)**
  - **Provenance:** shared (`claude` deny list + `scripts/run-playwright.mjs` for `codex`/humans)
  - **Files:** `.claude/settings.json`, `scripts/run-playwright.mjs`, `AGENTS.md`
  - **Change:** Denied `npm test`, `npm run test:e2e*`, `e2e:run*`, and bare `npx playwright test` in `.claude/settings.json`; enforced spec-scoped runs in `scripts/run-playwright.mjs` (override: `CYWEB_FULL_E2E=1`). Local gate is `npm run test:checks:quiet` + targeted `npm run e2e:spec -- <spec>`.
  - **Predicted:** Eliminates multi-minute flaky local e2e runs while keeping CI as the full-suite owner.
  - **Observed:** Pre-SIM rule (ported from `AGENTS.md`).

---

## H3. Manual and spec docs drift silently when feature behavior changes

- **Layer:** `interface`
- **Status:** active

### Attempts
- **2026-11-30 (seeded from `AGENTS.md` §1)**
  - **Provenance:** shared + CI
  - **Files:** `scripts/check-manual-drift.mjs`, `AGENTS.md`
  - **Change:** Added `scripts/check-manual-drift.mjs` (run in CI on every PR) to map changed files to in-app manual pages (`src/features/Manual/pages.ts`), requiring either a manual update or a `Manual-Reviewed: <slug> (<reason>)` commit trailer.
  - **Predicted:** Catches undocumented behavior changes before merge.
  - **Observed:** Pre-SIM rule (ported from `AGENTS.md`).

---

## H4. `ticket.mjs` owns deterministic git/PR/CodeRabbit steps in `/work-on-ticket`

- **Layer:** `interface`
- **Status:** active

### Attempts
- **2026-11-30 (seeded from `.claude/commands/work-on-ticket.md`)**
  - **Provenance:** `claude`
  - **Files:** `.claude/commands/work-on-ticket.md`, `.claude/scripts/ticket.mjs`
  - **Change:** Moved branching off `origin/development`, clean-tree checks, test gate, push, PR creation, and CodeRabbit HTML parsing into `ticket.mjs`, forbidding hand-run `git checkout`/`commit`/`push`/`gh pr create` inside `/work-on-ticket`.
  - **Predicted:** Eliminates wrong-base-branch and malformed-PR mistakes across ticket runs.
  - **Observed:** Pre-SIM rule (ported from `work-on-ticket.md`).

---

## H5. Unbounded growth and mixed concerns in `.serena/memories/lessons.md`

- **Layer:** `threshold` + `interface`
- **Status:** active

### Attempts
- **2026-11-30 (this branch: `chore/harness-sim-and-lessons-index`)**
  - **Provenance:** shared (`claude`, `codex`, `agy`)
  - **Files:** `.serena/memories/lessons.md`, `.serena/memories/lessons-traps.md`, `scripts/lessons.mjs`, `AGENTS.md`
  - **Root cause:** `lessons.md` was read at the start of every session yet accumulated subsystem-specific traps, already-codified test invariants, duplicates (two `Allotment` entries), misplaced coding rules under `## Agent Workflow`, and runner-specific quirks (`codex` sandbox/quoting), growing to 22 KB on `development` (and 75+ KB on active feature branches).
  - **Change:** Split into a lean standing-rules `lessons.md` (<5 KB, repo-wide rules only) plus area-indexed `lessons-traps.md` with `Area:` and optional `Status: codified -> <test/lint>` / `Runner:` fields, queried via `node scripts/lessons.mjs --area <area> [--all]`. Moved runner-specific quirks here (see H6).
  - **Predicted:** Cuts session startup context sharply while keeping subsystem traps discoverable on demand and preserving rationale for codified invariants.
  - **Observed:** _Pending review on `chore/harness-sim-and-lessons-index`._

---

## H6. Runner-specific sandbox & tool quirks leaked into shared `lessons.md`

- **Layer:** `runner-quirk`
- **Status:** active (re-verify on runner/sandbox upgrades)

### Attempts
- **2026-07-15 → 2026-08-31 (ported from `lessons.md`)**
  - **Provenance:** `codex` / `agy` (not applicable to unsandboxed `claude`)
  - **Files:** `.serena/memories/lessons.md` (moved here)
  - **Change:** Isolated runner-specific quirks out of shared startup rules:
    - `codex` sandbox: `child_process` cannot spawn `git` (`EPERM`); branch merges may fail creating `.git/ORIG_HEAD.lock`; standalone `ruby` / `yaml` unavailable (use repo Prettier YAML parser); `apply_patch` on truncated output requires re-reading exact range; `Codex:` commit message prefix convention; tool wrapper JS quoting.
    - `agy` / plugin: `modern-web-guidance retrieve` takes guide IDs only (no `--section all`).
  - **Predicted:** Prevents non-Codex / non-agy sessions from burning tokens on irrelevant sandbox workarounds while keeping them recorded for those runners.
  - **Observed:** _Pending verification across runners._

---

## H7. Contradictory commit cadence and DB migration instructions across harness files

- **Layer:** `interface`
- **Status:** active

### Attempts
- **2026-11-30 (this branch: `chore/harness-sim-and-lessons-index`)**
  - **Provenance:** shared (`AGENTS.md`, `.agents/AGENTS.md`, `.serena/memories/lessons.md`)
  - **Files:** `AGENTS.md`, `.serena/memories/lessons.md`
  - **Root cause:** (1) `lessons.md` told agents to commit automatically without asking (old Max instruction), directly contradicting `.agents/AGENTS.md` (always wait for user approval) and `lessons.md`'s own brainstorming override; (2) `AGENTS.md` §7 said schema changes go in `src/data/db/migrations.ts`, contradicting `lessons.md` (Dexie ≥3 auto-diffs; `migrations.ts` is untested — avoid relying on it); (3) `AGENTS.md` §5 said Playwright "auto-starts dev server" while lines 174–176 clarified it builds and serves via `vite preview` on 5500.
  - **Change:** Reconciled `AGENTS.md` §5 and §7 with reality, fixed `DEBUG_GUIDE.MD` casing, and removed the conflicting automatic-commit rule from shared `lessons.md` (noting commit cadence is controlled by the user's local workflow / `.agents/AGENTS.md` or `/work-on-ticket`).
  - **Predicted:** Eliminates contradictory agent behavior on commits, Dexie migrations, and Playwright server assumptions.
  - **Observed:** _Pending review on `chore/harness-sim-and-lessons-index`._
