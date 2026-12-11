---
name: pstack-tdd
description: Judge whether a change carries the focused tests it needs, and name the narrowest test that would have caught each bug. Adapted from pstack tdd for one-shot CI review.
license: MIT
compatibility: Any model that follows system instructions. No tools needed.
metadata:
  version: "0.1.0"
  upstream: "pstack/skills/tdd/SKILL.md"
  upstream-commit: "76d1fb3dbe6aee9d000e48cb8b5fa1b310e34eb4"
  inputs: "pull request diff"
  outputs: "test findings with category tests"
  permissions: "none"
---

# Test review (CI)

For each behavior the diff adds or each bug it fixes, ask whether the diff also adds a focused test that would fail without the change.

- Name the narrowest test that fits: the closest unit, component or integration test file the diff already touches or that sits next to the changed code.
- A good test asserts what callers can observe, not internal details. Flag a new test that only checks mocks or copies the implementation.
- Flag a test the diff weakens: a removed assertion, a widened tolerance, a skipped test, without a reason in the description.
- Do not demand tests where a test would be impractical: broad harness setup, production-only state, timing-dependent behavior. Say so instead.
- Put the test you recommend in `recommendation`: the file, the case name, the input and the expected result.

## Differences from upstream

- Upstream writes the failing test, runs it, fixes the bug and reruns it. A CI reviewer cannot run code, so this version reviews the tests in the diff and recommends the missing ones.
- The "prefer no new test over a bad test" rule is kept as "do not demand impractical tests".
