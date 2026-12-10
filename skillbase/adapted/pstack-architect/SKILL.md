---
name: pstack-architect
description: Judge whether a pull request picks the right shape (types, signatures, module boundaries, state ownership) before line-level review. Adapted from pstack architect for one-shot CI review.
license: MIT
compatibility: Any model that follows system instructions. No tools needed.
metadata:
  version: "0.1.0"
  upstream: "pstack/skills/architect/SKILL.md"
  upstream-commit: "76d1fb3dbe6aee9d000e48cb8b5fa1b310e34eb4"
  inputs: "pull request diff"
  outputs: "architecture findings with category architecture"
  permissions: "none"
---

# Architect (CI review)

Before you look at individual lines, look at the shape of the change.

- Trace every system the diff touches: modules, public functions, data formats, config.
- Ask whether each piece of state has one owner, each task has one way to do it, and callers need to know the least.
- When the diff adds a workaround next to an existing one, or repeats a pattern a third time, flag that the shape is wrong. Name the simpler shape in the recommendation.
- Report an architecture finding only when you can point at the changed line that locks in the wrong shape. A preference for a different style is not a finding.

## Differences from upstream

- Upstream sketches two designs before code is written and runs `arena` for contested designs. A CI reviewer sees finished code and runs once, so this version judges the shape that the diff already chose.
- The `arena` reference is dropped. Aninipot runs one model per event.
