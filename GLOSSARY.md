# Glossary

## General

**Worktrees Directory**:
The default parent directory where newly created linked worktrees are placed when no explicit worktree directory is given. It may be absolute or relative to the current worktree root, and defaults to that root's parent directory when unset.
_Avoid_: output path, destination root

**Hook**:
A hook is pluggable behavior configured to plug into the normal flow of a CLI operation or to be replayed on demand. Some hooks run configured commands, and some hooks perform other configured behavior. A named hook may define its own arguments for on-demand replay. A post-create hook is one kind of hook, and it normally runs during Worktree Initialization after the Copy Files Hook has finished.
_Avoid_: bootstrap script, init step

**Copy Files Hook**:
A hook that copies configured files and directories from a source worktree root into a target directory during Worktree Initialization or on-demand replay.
_Avoid_: copy hook, configured file copying

**Worktree Initialization**:
The setup flow that runs the Copy Files Hook and post-create hooks against a target worktree, used both after creating a new worktree and when initializing an existing worktree.
_Avoid_: worktree bootstrap, post-create phase

## Merge Classification

**Merge Classification**:
Merge Classification is the outcome of checking whether one local branch's work has landed in another local branch, reported as strongest available evidence rather than a yes-or-no flag. The current outcomes are exact, merged with changes, and partial or none. Callers ask for the outcome; they do not coordinate the comparison strategy themselves.
_Avoid_: merge check, containment boolean

**Merge Classification Orchestrator**:
The Merge Classification Orchestrator is the part of Merge Classification that runs evidence strategies in semantic priority order and stops as soon as one strategy proves the strongest remaining outcome. It preserves current behavior by short-circuiting instead of collecting peer results for later comparison.
_Avoid_: strategy aggregator, score combiner

**Exact Merge Classification**:
Exact Merge Classification means a target branch contained the classified branch's changes exactly at some point in relevant history. It is historical evidence of exact landing, not a statement that the target branch still matches those changes in its current state.
_Avoid_: current match, snapshot equality

**Merged-With-Changes Classification**:
Merged-With-Changes Classification means a target branch's history contains a point where merging the classified branch into that target would add no further changes, even though Exact Merge Classification could not be proven. It is historical evidence of integration without exact patch identity.
_Avoid_: merge commit detected, exact landing

**Partial-Or-None Classification**:
Partial-Or-None Classification is the fallback Merge Classification outcome when the tool cannot prove either Exact Merge Classification or Merged-With-Changes Classification. It is an evidence-gap bucket for partial landing or no landing, not proof that landing is absent.
_Avoid_: definitely not merged, proven absence
