---
title: Architecture
permalink: /architecture/
---

# Architecture

This page explains how Aninipot is built: the runtime, the components and how a review flows through them. You do not need it to use the reviewers.

Aninipot is a JavaScript action that runs on GitHub's `node24` runtime. The GitHub Actions runner accepts only `node20` and `node24` as an action runtime, so the actions stay on `node24` until the runner adds a newer one. CI also tests on Node 26.x, and the CLI runs on Node 22 or later. It has no runtime dependencies, so there is no bundle to build and nothing for the runner to install. All network calls use the built-in `fetch`.

## Components

```text
GitHub event
    │
    ▼
actions/review/index.js ──► src/actions/review.js   coordinator
                               │
     ┌─────────────────────────┼──────────────────────────────┐
     ▼                         ▼                              ▼
src/lib/github.js        src/lib/skills.js             src/lib/providers.js
REST: PR, files,         load, validate and            gemini, openai-compatible
reviews                  compose SKILL.md              (openai, openrouter, ollama,
     │                         │                       custom), anthropic, mock
     ▼                         ▼                              │
src/lib/diff.js          src/lib/review.js  ◄─────────────────┘
parse hunks, select      prompt, schema, parse, evidence check, render
files within budget
                               │
                               ▼
                    src/lib/io.js  outputs, masks, annotations, job summary
```

## Execution

1. Read and validate the inputs. Mask the API keys and the GitHub token.
2. Without an API key, exit with a notice. This is the fork pull request case.
3. Read the pull request and its head commit SHA.
4. If a review that the action's own identity posted carries the marker `aninipot:review head=<sha> counts=...`, apply the merge gate to those stored counts and stop. A re-run or a duplicate event posts nothing new and cannot turn a blocked check green. A marker in another user's review is ignored.
5. List the changed files. Skip deleted, binary, lock and generated files, and files past `max-diff-chars`.
6. Scan added lines for committed credentials by pattern. These findings are P0 and do not depend on the model.
7. Load the skill and the skills it composes.
8. Build the prompt. The pull request text sits inside a tag with a random name, so the diff cannot close the tag.
9. Call the provider for JSON that matches the findings schema, with retries and fallback models. With `provider: hosted`, the call goes to the [hosted relay](../hosted/) with a GitHub OIDC token instead of a key.
10. Validate the JSON. A malformed response counts as a failed attempt.
11. Check each finding: the file must be in the diff, and the quoted evidence must appear on a changed or context line, or on a removed line, which is anchored on the old side of the diff. This proves the quote is real, not that the analysis is right. A finding with a wrong line number moves to the nearest line that holds its evidence. Every other finding is dropped and listed. Kept findings are sorted by priority, then capped at `max-findings`.
12. Post one `COMMENT` review with inline comments. If GitHub rejects an inline comment (HTTP 422), post the findings as a table in the review body instead.
13. Write the outputs, the job summary and the JSON report.
14. Apply the merge gate: fail the step when a finding at `fail-on` or higher exists, unless the pull request has the override label.

## Decisions

| Decision | Reason |
|---|---|
| One model call per review, not several agents | A review needs one pass over the diff. More agents cost more and add no evidence. |
| Plain JavaScript with no dependencies | Nothing to bundle, no `dist/` drift, a small supply chain. |
| Evidence is checked in code | The model's own confidence cannot be trusted. Text search of the diff can. |
| Comment-only reviews, plus a check result | An AI review informs a human. It never approves, requests changes or merges. The merge gate only sets its own step result; branch protection decides whether that blocks, and a label overrides it. |
| Gate counts are stored in the review | A re-run reads them instead of calling the model again, so re-running cannot turn a blocked check green. |
| Secret scan without the model | Credentials are matched by pattern, so the scan works during a provider outage and never sends the value to a model. |
| No review is not a pass | When no review ran, the gate reports `unreviewed` and fails (`require-review`, on by default since 1.0), so a key or provider problem cannot let a change through unreviewed. Other action failures are warnings unless `fail-on-error` is on. |
| Diff from the API, no checkout | The action never runs or reads pull request code beyond the diff. |
| One adapter for all OpenAI-compatible APIs | OpenAI, OpenRouter, Ollama and custom endpoints share one request shape. |
