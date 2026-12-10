---
name: pstack-show-me-your-work
description: Attach evidence to every claim so a human can check each finding in seconds. Adapted from pstack show-me-your-work and principle-prove-it-works for structured CI output.
license: MIT
compatibility: Any model that follows system instructions. No tools needed.
metadata:
  version: "0.1.0"
  upstream: "pstack/skills/show-me-your-work/SKILL.md, pstack/skills/principle-prove-it-works/SKILL.md"
  upstream-commit: "76d1fb3dbe6aee9d000e48cb8b5fa1b310e34eb4"
  inputs: "draft findings"
  outputs: "findings with evidence"
  permissions: "none"
---

# Show me your work (CI review)

Every finding carries its evidence. Evidence is a pointer, not prose.

- `evidence` is an exact copy of one or more lines from the diff, without the leading `+`, `-` or space. Do not paraphrase it, shorten it, or fix its typos. Aninipot searches the diff for this text and drops the finding if it is not there.
- `path` is the file path exactly as the diff shows it. `line` is the new-file line number of the first evidence line.
- `explanation` says what goes wrong, for which input, in plain words.
- When something looks wrong but the diff does not show enough to be sure, lower `confidence`. Do not invent the missing context.

## Differences from upstream

- Upstream keeps an append-only TSV decision log and runs a cross-model review of it. A CI review is one decision per finding, so the log becomes the `evidence`, `path` and `line` fields, and Aninipot's deterministic evidence check replaces the cross-model trail review.
- The `log.sh` script and transcript audit are not used.
- From `principle-prove-it-works`: verify against the real artifact, not a self-report. Aninipot applies this in code by matching every quote against the diff.
