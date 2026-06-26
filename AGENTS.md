# worktree-helper

## Commands

```bash
# lint + typecheck + build (produces minimal output, do not use head/tail to filter)
pnpm --silent lint && pnpm --silent build
```

## Boundaries

Always:
- Put helper functions below the function using it, never above
- Construct objects in TypeScript using `satisfies` to ensure type safety, except where the type is already guaranteed

## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature>/`. External PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

This repo uses default triage label strings for all five canonical roles. See `docs/agents/triage-labels.md`.

### Domain docs

This repo uses a single-context domain-doc layout. See `docs/agents/domain.md`.
