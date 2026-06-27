# Worktree Helper

Shared language for a repository-scoped CLI that creates, removes, and inspects Git worktrees, plus checks whether one branch's work has landed in other local branches.

## Language

**Worktrees Directory**:
The configured parent directory where newly created linked worktrees are placed. It may be absolute or relative to the current repository's main worktree root.
_Avoid_: output path, destination root

**Hook**:
A hook is pluggable behavior configured to plug into the normal flow of a CLI operation or to be replayed on demand. Some hooks run configured commands, and some hooks perform other configured behavior. A named hook may define its own arguments for on-demand replay. A post-create hook is one kind of hook, and it normally runs after a new worktree has been created and configured file copying has finished.
_Avoid_: bootstrap script, init step
