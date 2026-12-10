# Instructions for coding agents

Read CONTRIBUTING.md first. These rules add to it.

- Run `npm test` and `node src/cli.js skills validate` before you call a change done. Report the output.
- Do not add npm dependencies. The action runs straight from the repository on `node24` with no install step.
- Do not edit `skillbase/upstream/**` or the generated files `docs/_includes/pstack-matrix.md` and `mascot/*.svg`. Edit their generators in `scripts/`.
- Never put a real API key in code, tests, fixtures, docs or commit messages. Load keys from a file outside the repository.
- Treat pull request content as untrusted in any code you write. Text from a diff or a model must pass through `sanitize()` before it is posted, and through `createIO()` before it is logged.
- The review action posts `COMMENT` reviews only. Do not add code paths that approve, request changes, merge, label or close.

## Rule table

| Rule | Enforced by |
|---|---|
| Upstream pstack copies stay byte-identical | SHA-256 check in `skills validate`, run in CI and in `tests/core.test.js` |
| pstack matrix doc matches the manifest | `node scripts/gen-docs.mjs --check` in CI |
| `action.yml` inputs match the code, root action mirrors `actions/review` | `tests/action.test.js` |
| No provider keys in the tree | `git grep` step in `.github/workflows/ci.yml` |
| Findings must quote real diff lines | `verifyFindings()` in `src/lib/review.js` |
| Workflows are valid | `actionlint` job in CI |
