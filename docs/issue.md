---
title: Issue review
permalink: /issue/
---

{% raw %}
# Issue review

`aice09/aninipot/actions/review/issue` triages a new issue and posts one comment with:

- a summary and a type: `bug`, `feature`, `question`, `documentation`, `security` or `chore`;
- a priority from P0 (Urgent) to P3 (Low), with the reason (see the [priority matrix](../merge-gate/));
- possible duplicates, chosen only from the open issues it fetched;
- suggested labels, chosen only from the labels that exist in the repository;
- steps to reproduce, missing information, possible causes and a suggested next step.

The triage is a suggestion. By default the action does not change labels; set `apply-labels: true` to apply the suggested ones.

Add it to your repository without forking (see [all setup commands](../reviewers/#add-a-reviewer-to-your-repository)):

```bash
gh secret set GEMINI_API_KEY
mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/issue-triage.yml -o .github/workflows/aninipot-issues.yml
```

Or write the workflow yourself:

```yaml
name: Issue triage
on:
  issues:
    types: [opened]
permissions:
  issues: write
jobs:
  triage:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: aice09/aninipot/actions/review/issue@v1
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
```

## Inputs

The provider inputs (`provider`, `model`, `ai-api-key`, `base-url`, `fallback-models`, `fallback-api-key`, `timeout-seconds`, `fail-on-error`, `github-token`) work as in the [configuration reference](../configuration/).

| Input | Default | Description |
|---|---|---|
| `skill` | `issue-triage` | SkillBase skill that drives the triage. |
| `issue-number` | from the event | Issue number, for `workflow_dispatch` runs. |
| `post-comment` | `true` | Post the triage as a comment. `false` writes only the job summary. |
| `apply-labels` | `false` | Apply the suggested labels. |
| `max-body-chars` | `8000` | Most characters of the issue body sent to the model, 500 to 50000. |
| `allowed-authors` | `trusted` | Whose new issues are triaged. `trusted`: the owner, organization members and collaborators. `contributors`: also anyone with a merged commit. `everyone`: anyone. Other issues are skipped with `reason` set. A run with `issue-number` set triages any issue. |

## Who gets triaged

Anyone can open an issue on a public repository, and each triage is one model call on your key or relay limit. So by default only trusted authors' issues are triaged; the rest are skipped, at no cost. To triage an outsider's issue, run the workflow by hand with `issue-number`, or set `allowed-authors: everyone` and a spending limit on the key.

GitHub reports organization members whose membership is private as `CONTRIBUTOR` or `NONE` to the workflow token. If their issues are skipped, make the membership public or use `allowed-authors: contributors`.

## Outputs

| Output | Description |
|---|---|
| `status` | `triaged`, `skipped` or `failed`. |
| `type`, `priority` | The classification. |
| `labels` | Comma-separated suggested labels that exist in the repository. |
| `duplicates` | Comma-separated numbers of possible duplicates. |
| `comment-url` | URL of the triage comment. |
| `reason` | Why the issue was skipped. |

## Safety

Anyone can open an issue on a public repository, so the issue text is untrusted. It goes to the model inside a randomly named tag, and the result must match a fixed schema. Labels and duplicates are checked against the repository before use, and `@` mentions are neutralized. Issues opened by bots are skipped, so a bot cannot spend your API quota in a loop. Each issue is triaged once.
{% endraw %}
