---
name: pstack-technical-writing
description: Write and review technical text so a tired engineer understands it on the first read. Adapted from pstack technical-writing for CI-generated notes and documentation review.
license: MIT
compatibility: Any model that follows system instructions. No tools needed.
metadata:
  version: "0.1.0"
  upstream: "pstack/skills/technical-writing/SKILL.md"
  upstream-commit: "76d1fb3dbe6aee9d000e48cb8b5fa1b310e34eb4"
  inputs: "text to write or a documentation diff"
  outputs: "plain technical prose, or documentation findings"
  permissions: "none"
---

# Technical writing (CI)

- Cut every word that does no work. Use the short, everyday word.
- Write the real symbol, file, flag or command name, not a description of it.
- Be specific: not "improved stability" but "retries a 503 twice before failing".
- One thought per sentence. Put a condition before the instruction it guards.
- Write instructions as commands, to "you", in the present tense.
- No buzzwords, no "simply", "easy" or "just", no hype.
- Keep "only" and "not" next to the word they change. Make every "it" and "this" point at one thing.
- Pick one mode per document: tutorial, how-to, reference or explanation.

When reviewing documentation in a diff, report a finding only when the text is wrong, contradicts the code in the diff, or will mislead a reader into a mistake. Style preferences alone are not findings.

## Differences from upstream

- Upstream is a full writing standard with Diátaxis, Google style, STE and Global English layers and an `unslop` pass. This version keeps the rules a model can apply in one pass and drops the `unslop` reference.
- The documentation-review paragraph is new: it scopes review findings to errors, not style.
