# Coding Standards

## Naming and Types

- Preserve uppercase acronyms in multi-word identifiers (`ModelAPI`, `providerURL`); lowercase standalone acronyms (`url`).
- Omit the enclosing type name from member names (`Model.id`, not `Model.modelID`).
- Name parameter objects with the `*Options` suffix (and `options` variable name) regardless of how many fields are optional.
- Write domain concepts with normal sentence capitalization in user-facing messages, errors, and logs.
- Use `satisfies` on object literals whose type is not already contextually fixed.

## Structure

- Separate logical phases with a blank line (validation, work, return; or setup, action, assertion, teardown).
- Place helper functions below their callers.
- Export only symbols used outside their module.

## Scope and Trust Boundaries

- Assume sequential user invocation; add concurrency control, waiting, cancellation, retries, or race recovery only when a task explicitly requires it.
- Trust internal modules and dependencies to uphold their types; validate only external inputs (CLI arguments, files, process output), validating CLI arguments as early as possible.
- Pass internal collections directly without defensive copies or read-only wrappers.
- Skip backward-compatibility shims unless a task explicitly requires them; no external codebase imports this repository.

## Testing

- Test observable business behavior of the current contract; skip tautological tests, trivial helpers, library behavior, and assertions that hypothetical inputs or machinery are absent. Test-support helpers may have their own tests.
- Test recognized inputs and explicit rejections; skip tests checking that unrecognized inputs (config keys, extra fields) are ignored.
- Keep mocks faithful to real return shapes; a mock may omit irrelevant side effects while staying within the real function's contract.
- Name each test after one observable behavior using domain terms or the exact returned shape, omitting input sources and literal threshold values.
- Give each test one reason to fail and keep its name scoped to what its assertions prove.
