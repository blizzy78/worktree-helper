# Coding Standards

## General

- Preserve uppercase acronyms in identifier names. Type example: `ModelAPI`, not `ModelApi`. Field/parameter example: `providerURL`, not `providerUrl`. Standalone field/parameter counterexample: `url`, not `URL`. Applies to route placeholders as well.
- Write domain concepts in user-facing and agent-facing prose with normal sentence capitalization. This includes messages, errors, logs, tool definitions, runtime-oriented skills etc. Domain concepts are important for maintainers of the codebase, not users nor agents.
  - Unrelated, headlines and buttons should be written in Chicago Manual of Style headline capitalization.
- Use `for (;;)` instead of `while (true)` for infinite loops.
- Avoid stuttering in names. Example: name a field `Model.id`, not `Model.modelID`.
- Construct objects using `satisfies` to ensure type safety, except where the type is already guaranteed.

### Organizing Code

- Keep the happy path to the left: return/break/continue early, avoid excessive control flow nesting.
- Separate related blocks of work in code with a blank lines. Example 1: validation, blank line, database access, blank line, return statement. Readability is good, compactness hurts readability. Example 2: setup, blank line, action, blank line, verification, blank line, teardown.
- Put helper functions below the function using them, not above.
- Prefer less-visible access modifiers for types, constructors, functions, fields, etc., but don't sacrifice clarity.

## Dependencies

- Pin exact dependency versions.

### Concurrency and Integrity

- Assume the user avoids unsupported concurrent lifecycle actions. Don't add concurrency control unless a task explicitly requires it.
- Add waiting, cancellation, retries, or race recovery only when a task explicitly requires it.

### Defensive Programming

- Default defensive programming posture: Treat the codebase and its dependencies as trusted. Functions always return what they say they do, or throw. Don't add defensive checks for things that should never happen.
  - Exception: Treat external inputs as untrusted, examples: user input, endpoint requests, agent responses (including tool call parameters), downloaded web content, file contents. Validate these as needed. Some parsers include automatic validation, example: JSON, YAML.
- Code smells for internal seams:
  - Defensive collection copies.
  - Unmodifiable wrappers for collections.
- CLI args must be validated as early as possible.

### Backward Compatibility

- Default backward compatibility posture: This codebase, with all its modules, is not a dependency for other codebases. Maintaining backward compatibility is not a priority and should be avoided, unless a task explicitly requires it.

### Testing

- Aggressively avoid low-quality tests.
  - Avoid tautological tests.
  - Avoid asserting `--help` output.
- Tests must test actual business behavior, not merely dependencies behaving correctly.
  - Exception: Tests may verify test support mechanics.
- Test the current contract: use currently defined fields, variants, and versions in accepted-input cases. Add cross-version cases only when two concrete, supported versions must interoperate.
- Don't test trivial functions. They are often tested implicitly by other tests.
- Mocks must behave like the real system. If a mocked function returns only X, the mock must never return Y.
  - Exception: Mocks may simulate only a subset of the real system, example: skip side effects that are not relevant to a test.
- Split large test files into multiple files, grouped by aspects of the system under test.
- Avoid implementing tests that treat parts of the codebase as untrusted. Example: Don't add a test that checks if a function returns something it never will.
- Name each test after one observable behavior. Use domain terms or name the exact returned data. Example: `returnsThreadMessagesInEntryOrder`, not `returnsOrderedProjections`.
- Give each test one reason to fail. When one claimed behavior can pass while another fails, write separate tests.
- A test name must claim only what its assertions prove.
- Create random UUIDs at runtime, not hardcoded.
- Test case names should not indicate the source of input data, except if strictly necessary. Example: `*FromGoldenJSON`.
- Test case names should not indicate exact values being asserted. Example: `rejectsMoreThan10Characters`
- Don't test that hypothetical machinery or inputs are absent.
