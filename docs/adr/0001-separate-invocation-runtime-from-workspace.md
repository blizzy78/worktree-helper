# Separate CommandRuntime from RepositoryWorkspace

Per-invocation state (`cwd`, `stdout`, `stderr`) and runtime-bound operations (`ensureCWDOutside`, stream-mirrored `runBash`, `withTempDirectory`) live on a standalone `CommandRuntime` capability handle rather than on `RepositoryWorkspace`. `RepositoryWorkspace` owns only repository state (`rootPath`) and repository-scoped operations (`runGit` running in `rootPath`, `ensureDisjointTarget`).

Keeping these handles separate lets repository-only modules (`config`, `listWorktrees`) depend solely on `RepositoryWorkspace`, lets `cli` own resolved output streams before repository resolution, and keeps `process.cwd()` and `process.std*` fallbacks confined to `createCommandRuntime`. Callers that need both accept `(workspace, runtime)` explicitly instead of folding `cwd` back into `RepositoryWorkspace` when `resolveRepositoryWorkspace(runtime.cwd)` runs.
