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
