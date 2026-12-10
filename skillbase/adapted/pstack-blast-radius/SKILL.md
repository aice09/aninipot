---
name: pstack-blast-radius
description: Find what a pull request could break outside the diff, and name the one fact its safety depends on. Adapted from pstack blast-radius for one-shot CI review without code execution.
license: MIT
compatibility: Any model that follows system instructions. No tools needed.
metadata:
  version: "0.1.0"
  upstream: "pstack/skills/blast-radius/SKILL.md"
  upstream-commit: "76d1fb3dbe6aee9d000e48cb8b5fa1b310e34eb4"
  inputs: "pull request diff"
  outputs: "regression findings"
  permissions: "none"
---

# Blast radius (CI review)

Find what the change breaks somewhere else. Listing callers is not the job. The job is the breakage a text search won't show.

1. Read what the diff now does differently, including the part it does not spell out: a changed default, a changed return shape, a removed check, a renamed field.
2. Find the one fact the change is safe because of. Most risky-looking changes are safe because of a single fact. If the diff shows that fact holds, do not report the risk.
3. Look past the diff: a JSON shape another service reads, a config key, a database column, a wire format, an exported function whose signature changed.
4. Rate each risk honestly. Report it only when the diff contains the line that causes it.

## How sure you are

You cannot run code here. Set `confidence` from how far down this list you got:

- `high`: you quote the changed line and walk the failure step by step to a concrete wrong result.
- `medium`: you quote the line and the failure depends on a caller or input you cannot see in the diff.
- `low`: you suspect a problem but cannot show the path. Prefer leaving these out.

## Differences from upstream

- Upstream proves the safety fact by running a script against real code. CI review has no execution, so the proof ladder stops at "pointed at the line" and "walked the failure", and maps to `confidence`.
- The `arena`, `how`, `why` and `unslop` references are dropped. Plain-words output is required by the `pr-review` skill instead.
- The writeup sections become structured findings. The schema is owned by `pr-review`.
