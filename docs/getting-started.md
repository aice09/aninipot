---
title: Quick start
permalink: /getting-started/
---
{% raw %}

# Add the AI reviewer to a repository

In this tutorial you add Aninipot to a repository and get a review on a pull request. You need a repository where you can add secrets and workflows, and an API key from a model provider. This guide uses Google Gemini, which has a free tier.

## 1. Get a Gemini API key

1. Open [Google AI Studio](https://aistudio.google.com/apikey) and create an API key.
2. Copy the key. You add it to GitHub in the next step and nowhere else.

> A consumer subscription such as Gemini Advanced or ChatGPT Plus does not include API access. You need an API key from the provider's developer console.

## 2. Store the key as a repository secret

1. In your repository, open **Settings** > **Secrets and variables** > **Actions**.
2. Select **New repository secret**.
3. Enter `GEMINI_API_KEY` as the name and paste the key as the value.

You can also use the GitHub CLI:

```bash
gh secret set GEMINI_API_KEY --repo OWNER/REPO
```

## 3. Add the workflow

No fork is needed: the workflow points at `aice09/aninipot` and runs in your repository with your key. The fastest way is to download the example:

```bash
mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v0/examples/basic-review.yml -o .github/workflows/aninipot-review.yml
```

Commands for the other reviewers are on the [reviewers page](../reviewers/#add-a-reviewer-to-your-repository). To write the file yourself, create `.github/workflows/aninipot-review.yml`:

```yaml
name: AI review

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled, unlabeled]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: aninipot-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    if: ${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: aice09/aninipot/actions/review@v0
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
          fallback-models: gemini:gemini-flash-latest
```

The job needs no checkout. The action reads the diff through the GitHub API.

## 4. Open a pull request

Push a branch with a code change and open a pull request. After about a minute the **AI review** check finishes, and a review from `github-actions` appears on the pull request:

- A summary that starts with **🦚 Aninipot review**, gives the merge gate result and lists every finding with its priority, location and resolution. It ends with one line naming the model, for example `AI Reviewer: gemini/gemini-3.5-flash-lite · 2912 input + 66 output tokens`.
- One inline comment per finding, on the lines it quotes, with the finding, the resolution and, where possible, a suggested change.

Each finding quotes code that Aninipot found in the diff. The analysis itself is AI-generated and can be wrong, so read it as a pointer for a human reviewer.

If there is nothing to report, the summary says **No findings.**

## 5. Pin the version for production

`@v0` follows the latest 0.x release. For production, pin the full commit SHA that a release tag points to (`git rev-list -n 1 v0.3.8`), so that a new release cannot change your workflow without review:

```yaml
- uses: aice09/aninipot/actions/review@<full-commit-sha> # v0.3.8
```

## Next steps

- Make the review check required so P0/P1 findings block the merge: see [priorities and the merge gate](../merge-gate/).
- Change the model, the number of findings or the diff budget in the [configuration reference](../configuration/).
- Use OpenAI, Anthropic, OpenRouter or a local model: see [providers](../providers/).
- Reuse one workflow across many repositories: see the reusable workflow in [configuration](../configuration/#reusable-workflow).
{% endraw %}
