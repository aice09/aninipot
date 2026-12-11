---
title: Reviewers
permalink: /reviewers/
---

{% raw %}
# Reviewers

Every reviewer is its own action. A repository adds only the reviewers it needs, each in its own workflow or job.

```text
actions/review                  pull request review
├── review/issue                new issues
├── review/release              releases
├── review/security             pull request, security only
├── review/commit               commit messages
└── review/documentation        pull request, documentation only
```

| Action | Event | Posts | Gate | Page |
|---|---|---|---|---|
| `aice09/aninipot/actions/review@v0` | `pull_request` | One review with inline findings | Yes | [Configuration](../configuration/) |
| `aice09/aninipot/actions/review/issue@v0` | `issues` | One triage comment | No | [Issue review](../issue/) |
| `aice09/aninipot/actions/review/release@v0` | `release`, `workflow_dispatch` | Release notes | No | [Release review](../release/) |
| `aice09/aninipot/actions/review/security@v0` | `pull_request` | One security review | Yes, its own | [below](#security) |
| `aice09/aninipot/actions/review/commit@v0` | `pull_request`, `push` | One comment per head commit | No | [Commit review](../commit/) |
| `aice09/aninipot/actions/review/documentation@v0` | `pull_request` | One documentation review | Yes, its own | [below](#documentation) |

All of them take the same provider inputs (`provider`, `model`, `ai-api-key`, `base-url`, `fallback-models`, `fallback-api-key`, `timeout-seconds`, `fail-on-error`, `github-token`).

## Security

`actions/review/security` reviews a pull request for security problems only: injection, authentication and authorization, data exposure, unsafe deserialization, SSRF, weak cryptography, dependency changes and CI workflow risks. It uses the `security-review` skill and runs the same secret scan as `actions/review`.

It has the same inputs and outputs as [`actions/review`](../configuration/), including `fail-on`, `override-label` and `require-review`. It posts its own review, marked as **Aninipot security review**, and keeps its own gate. Running it next to `actions/review` gives two reviews and two checks; neither one skips the other.

```yaml
name: Security review
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled, unlabeled]
permissions:
  contents: read
  pull-requests: write
jobs:
  security:
    if: ${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: aice09/aninipot/actions/review/security@v0
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
          fail-on: P1
```

When both reviews run, both post a secret-scan finding for the same line. Run the security review alone, or accept the duplicate.

## Documentation

`actions/review/documentation` reviews a pull request for documentation that the change makes wrong, missing or unclear: README, docs pages, docstrings and examples. It uses the `docs-review` skill. It does not run the secret scan.

It has the same inputs and outputs as [`actions/review`](../configuration/). Documentation findings are rarely P0 or P1, so the gate seldom blocks; set `fail-on: P2` to make it stricter, or `fail-on: none` for advice only.

```yaml
name: Documentation review
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled, unlabeled]
permissions:
  contents: read
  pull-requests: write
jobs:
  docs:
    if: ${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: aice09/aninipot/actions/review/documentation@v0
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
          fail-on: none
```

## Tests

The general review can also focus on tests: set `skill: test-review` on `actions/review`.
{% endraw %}
