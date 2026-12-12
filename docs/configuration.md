---
title: Configuration
permalink: /configuration/
---
{% raw %}

# Configuration reference

The review action is `aice09/aninipot/actions/review`. The repository root `aice09/aninipot` is the same action.

## Inputs

| Input | Default | Description |
|---|---|---|
| `github-token` | `${{ github.token }}` | Token to read the pull request and post the review. Posting needs `pull-requests: write`. |
| `provider` | `gemini` | `gemini`, `openai`, `anthropic`, `openrouter`, `ollama`, `custom`, `hosted` or `mock`. `hosted` needs no key: see [No API key](../hosted/). |
| `model` | `gemini-3.5-flash-lite` for Gemini and hosted | Model ID. Required for every provider except `gemini`, `hosted` and `mock`. |
| `ai-api-key` | empty | Provider API key from a secret. When empty, the review is skipped with a notice. `ollama` and `custom` may run without a key. |
| `base-url` | provider default | API base URL. Required for `custom`. Must start with `http://` or `https://`; with `hosted`, only `https://`. |
| `fallback-models` | empty | Comma-separated `provider:model` list, tried in order when the main model fails. |
| `fallback-api-key` | empty | Key for fallback models on a different provider. `ai-api-key` is never sent to another provider, so a fallback on another provider without this key is skipped. A fallback on the same provider reuses `ai-api-key`. |
| `skill` | `pr-review` | SkillBase skill that drives the review, for example `pr-review` or `test-review`. For security or documentation, use the separate [reviewers](../reviewers/), which keep their own review and gate. |
| `max-findings` | `10` | Most findings to post, 1 to 50. |
| `max-diff-chars` | `100000` | Diff budget in characters, 1000 to 1000000. Files past the budget are listed as not reviewed. |
| `deterministic` | `false` | `true` turns on deterministic mode: requests are sent with temperature 0, so repeated runs on the same diff vary as little as the model allows. See [providers](../providers/#deterministic-mode). |
| `timeout-seconds` | `90` | Timeout for each model request, 5 to 600. |
| `post-review` | `true` | `false` runs a dry run: no review is posted, and the findings go to the job summary and the report. |
| `fail-on-error` | `false` | `true` fails the step when the review cannot run. By default a failure is a warning, but the gate still fails when no review ran, unless `require-review` is `false`. |
| `pr-number` | from the event | Pull request number for `workflow_dispatch` runs. |
| `fail-on` | `P1` | Merge gate: fail the step when a finding at this priority or higher exists. `P0` to `P4`, or `none`. See [the merge gate](../merge-gate/). |
| `override-label` | `aninipot-override` | A pull request label that lets the gate pass despite blocking findings. |
| `require-review` | `true` | Fails the gate when no review ran (no key, provider failure, every changed file skipped). `false` lets such pull requests pass as `unreviewed`. See [the merge gate](../merge-gate/#make-the-gate-block-merges). |

The action rejects an invalid input before it makes any network call.

## Outputs

| Output | Description |
|---|---|
| `status` | `reviewed`, `skipped` or `failed`. |
| `gate` | `pass`, `blocked`, `overridden` or `unreviewed`. |
| `inline` | `true` when findings were posted as inline comments, `false` when they are only in the review body. |
| `findings` | Number of findings posted. Each quotes code that Aninipot found in the diff. |
| `review-url` | URL of the review. When the commit was already reviewed, the URL of that review. |
| `report` | Path to a JSON report with the summary, findings, dropped findings, skipped files, model and token usage. |

## When a review is skipped

| Situation | Status | What you see |
|---|---|---|
| No API key, for example on a fork pull request | `skipped` | A notice that forks receive no secrets |
| This commit already has an Aninipot review | `skipped` | A notice with the link to that review. The gate is applied again to that review's findings. |
| Only deleted, binary, lock or generated files changed | `skipped` | A notice |

When no review ran, the gate is `unreviewed`, and with `require-review` on (the default) the check fails. A pull request that only deletes files passes. See [the merge gate](../merge-gate/).

## Retries and fallbacks

Each model request has its own timeout. Aninipot retries a request twice, with backoff, after a timeout, a network error, HTTP 408, HTTP 429 or a 5xx error. It retries a malformed response once. An invalid key (401, 403), an unknown or retired model (404) and a 429 that reports a zero quota fail at once and move to the next fallback model.

## Reusable workflow

To share one setup across repositories, call the reusable workflow:

```yaml
name: AI review
on:
  pull_request:
jobs:
  review:
    uses: aice09/aninipot/.github/workflows/ai-review.yml@v1
    permissions:
      contents: read
      pull-requests: write
    secrets:
      ai-api-key: ${{ secrets.GEMINI_API_KEY }}
```

It accepts the inputs `provider`, `model`, `fallback-models`, `max-findings`, `skill`, `fail-on` and `override-label`, and the secrets `ai-api-key` and `fallback-api-key`.

The reusable workflow runs `actions/review@v1` inside it, so it follows the latest 1.x release even when you pin the workflow itself to a SHA. To pin the review code, call the action directly with a commit SHA, as in the [quick start](../getting-started/#5-pin-the-version-for-production).

## Dry run on demand

```yaml
on:
  workflow_dispatch:
    inputs:
      pr:
        description: Pull request number
        required: true
permissions:
  contents: read
  pull-requests: read
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: aice09/aninipot/actions/review@v1
        with:
          pr-number: ${{ inputs.pr }}
          post-review: false
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
```

More workflows are in the [`examples/`](https://github.com/aice09/aninipot/tree/main/examples) folder.
{% endraw %}
