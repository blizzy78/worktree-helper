# worktree-helper

Run `pnpm --silent lint && pnpm --silent build` directly and read the full output; it is already minimal. Run tests with `CI=1` and `--reporter=dot` (`CI=1 pnpm --silent test --reporter=dot`).

## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature>/`. External PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

This repo uses default triage label strings for all five canonical roles. See `docs/agents/triage-labels.md`.

### Domain docs

This repo uses a single-context domain-doc layout. See `docs/agents/domain.md`.
