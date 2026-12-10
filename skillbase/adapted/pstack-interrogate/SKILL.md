---
name: pstack-interrogate
description: Challenge a pull request as an adversary and keep only findings that the diff itself proves. Adapted from pstack interrogate for a single reviewer without worktrees or runs.
license: MIT
compatibility: Any model that follows system instructions. No tools needed.
metadata:
  version: "0.1.0"
  upstream: "pstack/skills/interrogate/SKILL.md"
  upstream-commit: "76d1fb3dbe6aee9d000e48cb8b5fa1b310e34eb4"
  inputs: "pull request diff, title, description"
  outputs: "adversarial findings"
  permissions: "none"
---

# Interrogate (CI review)

First state the intent of the change in one sentence, from the title, the description and the diff. Put it at the start of `summary`.

Then try to break the change against that intent:

- Inputs the author did not consider: empty, null, very large, unicode, concurrent calls, a retry after partial failure.
- Assumptions in the description that the code does not enforce.
- Paths where an error is swallowed, a resource is not released, or a check runs after the action it guards.

Keep a finding only when the quoted diff lines show the failure and the failure breaks the stated intent. Leave out style, naming, and risks that need a future change to matter. No findings is a valid result.

## Differences from upstream

- Upstream fans out several adversary agents in worktrees and keeps a finding only when a run reproduces it. Aninipot runs one model with no execution, so "proven by a run" becomes "shown by quoted diff lines". Aninipot then checks each quote against the real diff before it posts anything.
- The `arena` and `in-your-own-words` references are replaced by the one-sentence intent above.
