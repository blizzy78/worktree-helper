# Reject Duplicate Entries for Single-Valued Configuration Keys

Recognized repository configuration properties marked `multiValued: false` (such as `wth.worktrees.dir`) fail with a `UserError` when multiple entries exist, rather than picking the first entry or following git's last-value-wins convention. The typed repository configuration reader validates every recognized single-valued key eagerly on read, so broken configuration surfaces immediately even from commands that do not use that specific property (such as `run-hook` or `new --dir`).

To prevent creating invalid state through the CLI, `addConfigValue` (`config add`) also rejects recognized single-valued keys with a `UserError` directing callers to `config set`, while remaining open to recognized multi-valued keys and arbitrary custom `wth.*` keys. Raw `config get`, `config set`, and `config unset` remain unrestricted so users can inspect and repair hand-edited `.git/config` files.
