# Worktree Helper

Shared language for a repository-scoped CLI that creates, removes, and inspects Git worktrees, plus checks whether one branch's work has landed in other local branches.

## Language

**Worktrees Directory**:
The configured parent directory where newly created linked worktrees are placed. It may be absolute or relative to the current repository's main worktree root.
_Avoid_: output path, destination root

**Hook**:
A hook is one or more commands configured to plug behavior into the normal flow of a CLI operation or to be replayed on demand. A named hook may define its own arguments for on-demand replay. A post-create hook is one kind of hook, and it normally runs after a new worktree has been created and configured copies have finished.
_Avoid_: bootstrap script, init step
