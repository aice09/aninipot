---
title: Priorities and merge gate
permalink: /merge-gate/
---

# Priorities and the merge gate

## Priorities

Every review finding has a priority from P0 to P4. The model picks a severity, and Aninipot maps it to a priority with this table. Issue triage uses its own P0–P3 scale, because issue priority is about urgency, not about code.

{% include priority-matrix.md %}

## How a finding is shown

Each inline comment has the same shape:

- **Priority**, name and category, for example `🟠 P1 · Critical · correctness`.
- **Finding:** what is wrong and why, citing the quoted code.
- **Resolution:** what to change.
- A **suggested change** block, when the model can give the exact replacement for the quoted lines. GitHub shows a *Commit suggestion* button for it. Aninipot adds the block only when the quote covers whole added lines, so the suggestion replaces exactly those lines. Findings from the secret scan never carry a suggestion.

The review body gives the gate result, then a table of every finding with its priority, location and resolution. Its last line names the model: `AI Reviewer: <provider>/<model> · <n> input + <n> output tokens`.

## The gate

After posting the review, the action sets the step result:

| Gate | When | Step result |
|---|---|---|
| `pass` | No finding at `fail-on` or higher | success |
| `blocked` | At least one finding at `fail-on` or higher, and no override label | **failure** |
| `overridden` | Blocking findings exist, and the pull request has the `override-label` | success, with a warning |
| `unreviewed` | No review ran: no API key (fork pull requests), every provider failed, or every changed file was skipped (generated, vendored, binary or over the size budget) | **failure**; success, with a notice, when `require-review: false` |

The gate is in the `gate` output and at the top of the review body.

- `fail-on` is `P1` by default: P0 and P1 findings block. Use `P0` to block only on blockers, `P2` to be stricter, or `none` to never fail.
- Only findings whose quote was found in the diff count. A finding with an invented quote is dropped before the gate, so it cannot block a merge. A finding with a real quote and a wrong conclusion can still block; the override label exists for that case.
- A finding whose quote was not found is listed under the dropped findings. When it is at `fail-on` or higher, the review shows a warning and the step logs one, because a person should still look at it.
- A re-run of the same commit does not call the model again. It reads the counts stored in the earlier review and applies the gate again, so re-running a blocked check does not turn it green. When the token cannot read its own identity (the default `GITHUB_TOKEN` and GitHub App tokens), only reviews posted by a bot count as earlier runs.

Each pull request reviewer has its own gate: `actions/review`, `actions/review/security` and `actions/review/documentation` each pass or fail their own check.

## Make the gate block merges

A failing check blocks a merge only when the check is required. In **Settings → Rules → Rulesets** (or **Branches → Branch protection rules**), add a rule for the default branch, enable **Require status checks to pass**, and add the job that runs the review, for example `review`.

By default a pull request that got no review (a fork without secrets, a provider failure, or only skipped files) fails the check as `unreviewed`, so nothing merges without a review by mistake. Pull requests from forks and from Dependabot get no repository secrets or OIDC tokens, so their check fails too. The override label does not clear that; a maintainer merges them through a ruleset bypass after reading the change.

If that is too strict, set `require-review: false` so unreviewed pull requests pass with a notice. To relax it only for Dependabot:

```yaml
          require-review: ${{ github.event.pull_request.user.login != 'dependabot[bot]' }}
```

The workflow must also run when labels change, so that adding the override label re-checks the gate:

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled, unlabeled]
```

## Override

When a person decides a blocking finding is wrong, or accepts the risk, they add the label `aninipot-override` (or the name set in `override-label`). The labeled event re-runs the workflow, the gate becomes `overridden`, and the check passes. The finding stays in the review for the record.

Anyone with triage access can add a label. If that is too broad, keep the gate as an advisory check, or protect the label with your own workflow.

## Resolving findings

1. Read the **Finding** and the **Resolution**.
2. Use **Commit suggestion** where one is offered, or push your own fix.
3. The new commit gets a new review. The gate is computed from that review only, so a fixed finding no longer blocks.
