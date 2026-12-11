---
title: Commit review
permalink: /commit/
---

{% raw %}
# Commit review

`aice09/aninipot/actions/review/commit` reviews the commits of a pull request or a push:

- a type for each commit (feature, fix, refactor, docs, test, build, ci, chore, security, revert);
- message quality: good, needs work or poor, with the problems and a suggested message;
- a 🚩 flag when the message does not match what the commit changes, for example "fix typo" on a commit that edits a workflow.

The model sees each commit's message and the names of the files it changed (for the last 20 commits). Flags are prompts for a human look, not verdicts. On a pull request the result is one comment per head commit; on a push it goes to the job summary only.

Add it to your repository without forking (see [all setup commands](../reviewers/#add-a-reviewer-to-your-repository)):

```bash
gh secret set GEMINI_API_KEY
mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v0/examples/commit-review.yml -o .github/workflows/aninipot-commits.yml
```

Or write the workflow yourself:

```yaml
name: Commit review
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: write
jobs:
  commits:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: aice09/aninipot/actions/review/commit@v0
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
```

## Inputs

The provider inputs work as in the [configuration reference](../configuration/).

| Input | Default | Description |
|---|---|---|
| `skill` | `commit-review` | SkillBase skill that drives the review. |
| `post-comment` | `true` | On pull requests, post the result as a comment. |

## Outputs

| Output | Description |
|---|---|
| `status` | `reviewed`, `skipped` or `failed`. |
| `flagged` | Number of commits with a weak message or a suspicious change. |
| `suspicious` | Number of commits flagged as suspicious. |
| `comment-url` | URL of the comment. |
{% endraw %}
