# Lessons Learned — Standing Rules

> Read this at the start of every session. Kept intentionally short (<3 KB):
> only repo-wide workflow rules that are not already in `AGENTS.md`.
>
> - **Subsystem traps** (`stores`, `db`, `ui`, `app-api`, `testing`, `build`):
>   query `node scripts/lessons.mjs --area <area>` before editing an area
>   (`--all` includes codified traps whose rationale is preserved in
>   `lessons-traps.md`).
> - **Long-form investigations** (measurements, rejected attempts): grep
>   `lessons-archive.md` by keyword; do not read end to end.
> - **Harness/runner edits** (`AGENTS.md`, `.claude/`, `.serena/memories/`):
>   read and update `docs/agents/harness-sim.md` (optimizer memory — skip during
>   ordinary coding tasks).

## Repo-Wide Workflow

- **Single source of truth:** `AGENTS.md` owns architecture, style, and test
  commands (`CLAUDE.md` imports it via `@AGENTS.md`). Do not duplicate its rules
  here or in `lessons-traps.md`.
- **Inventory before proposing:** In architecture reviews, inventory existing
  host implementations and bridge contracts before proposing new integration
  layers, and verify where config thresholds are enforced before describing them
  as public API or rendering limits.
- **Commit cadence:** Do not commit brainstorming notes or exploratory design
  reports unless asked. For implementation work, follow the user's local
  workflow (`.agents/AGENTS.md` requires explicit user approval before
  committing; `/work-on-ticket` delegates git operations to
  `.claude/scripts/ticket.mjs`).
- **Shell quoting:** Put ripgrep patterns containing Markdown backticks in
  single quotes (or use `-F` fixed-string searches) so double-quoted shells do
  not trigger command substitution.
- **Adding new lessons:** Short repo-wide rules go here. Subsystem traps go in
  `lessons-traps.md` with an `Area:` line (and `Status: codified -> <test/lint>`
  once enforced by a test or lint rule — never delete the rationale). Runner-
  or harness-specific quirks go in `docs/agents/harness-sim.md`.
