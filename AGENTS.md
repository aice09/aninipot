# Instructions for coding agents

Read CONTRIBUTING.md first. These rules add to it.

- Run `npm test` and `node src/cli.js skills validate` before you call a change done. Report the output.
- Do not add npm dependencies. The action runs straight from the repository on `node24` with no install step.
- Do not edit `skillbase/upstream/**` or the generated files: `action.yml`, `actions/*/action.yml`, `docs/_includes/*-matrix.md`, the README priority matrix and `mascot/*.svg`. Edit their generators in `scripts/` and the data in `src/`.
- Never put a real API key in code, tests, fixtures, docs or commit messages. Load keys from a file outside the repository.
- Treat pull request content as untrusted in any code you write. Text from a diff or a model must pass through `sanitize()` before it is posted, and through `createIO()` before it is logged.
- The review action posts `COMMENT` reviews only. Do not add code paths that approve, request changes, merge or close. The merge gate only sets the step result. Labels are applied only by the issue assistant with `apply-labels: true`.

## Rule table

| Rule | Enforced by |
|---|---|
| Upstream pstack copies stay byte-identical | SHA-256 check in `skills validate`, run in CI and in `tests/core.test.js` |
| pstack and priority matrices match their sources | `node scripts/gen-docs.mjs --check` in CI |
| Every `action.yml` is generated and matches the inputs the code reads | `node scripts/gen-actions.mjs --check` and `tests/action.test.js` |
| No provider keys in the tree | `git grep` step in `.github/workflows/ci.yml` |
| Findings must quote real diff lines | `verifyFindings()` in `src/lib/review.js` |
| Workflows are valid | `actionlint` job in CI |
