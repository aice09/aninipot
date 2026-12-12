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
| `aice09/aninipot/actions/review@v1` | `pull_request` | One review with inline findings | Yes | [Configuration](../configuration/) |
| `aice09/aninipot/actions/review/issue@v1` | `issues` | One triage comment | No | [Issue review](../issue/) |
| `aice09/aninipot/actions/review/release@v1` | `release`, `workflow_dispatch` | Release notes | No | [Release review](../release/) |
| `aice09/aninipot/actions/review/security@v1` | `pull_request` | One security review | Yes, its own | [below](#security) |
| `aice09/aninipot/actions/review/commit@v1` | `pull_request`, `push` | One comment per head commit | No | [Commit review](../commit/) |
| `aice09/aninipot/actions/review/documentation@v1` | `pull_request` | One documentation review | Yes, its own | [below](#documentation) |

All of them take the same provider inputs (`provider`, `model`, `ai-api-key`, `base-url`, `fallback-models`, `fallback-api-key`, `timeout-seconds`, `fail-on-error`, `github-token`).

## Add a reviewer to your repository

You do not fork Aninipot. Your workflow points at the actions in `aice09/aninipot`, and GitHub runs them in your repository with your own API key, so nothing about your code or key passes through this project.

Run these from the root of your repository:

1. Save your provider key as a repository secret. `gh` asks for the value, so the key never appears in your shell history:

   ```bash
   gh secret set GEMINI_API_KEY
   ```

2. Download the workflow for each reviewer you want. Each command writes one file:

   **Pull request review** (`actions/review@v1`):

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/basic-review.yml -o .github/workflows/aninipot-review.yml
   ```

   **Issue review** (`actions/review/issue@v1`):

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/issue-triage.yml -o .github/workflows/aninipot-issues.yml
   ```

   **Release review** (`actions/review/release@v1`):

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/release-notes.yml -o .github/workflows/aninipot-release.yml
   ```

   **Security review** (`actions/review/security@v1`):

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/security-review.yml -o .github/workflows/aninipot-security.yml
   ```

   **Commit review** (`actions/review/commit@v1`):

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/commit-review.yml -o .github/workflows/aninipot-commits.yml
   ```

   **Documentation review** (`actions/review/documentation@v1`):

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/documentation-review.yml -o .github/workflows/aninipot-documentation.yml
   ```

3. Commit and push the files:

   ```bash
   git add .github/workflows && git commit -m "ci: add Aninipot reviewers" && git push
   ```

The examples use Gemini. For another provider, edit `provider`, `model` and the secret name in the file; see [providers](../providers/). To add every reviewer at once:

```bash
mkdir -p .github/workflows
for f in basic-review issue-triage release-notes security-review commit-review documentation-review; do
  curl -fsSL "https://raw.githubusercontent.com/aice09/aninipot/v1/examples/$f.yml" -o ".github/workflows/aninipot-$f.yml"
done
```

Without `gh`, add the secret in **Settings → Secrets and variables → Actions → New repository secret**.

## Versions

Every action takes the same version reference:

| Reference | Meaning | Use it for |
|---|---|---|
| `@v1` | Moves to each new 1.x release, after it passes the end-to-end suite | Getting fixes without editing the workflow; never a breaking change |
| `@v1.0.0` | One exact release | Updating only when you choose |
| `@<full commit SHA>` | One exact commit, cannot be moved | Production and security-sensitive repositories |

For example `aice09/aninipot/actions/review/security@v1.0.0`. Releases are listed on the [releases page](https://github.com/aice09/aninipot/releases). To pin a SHA and still get updates, see [Pin the version](../getting-started/#5-pin-the-version-for-production).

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
      - uses: aice09/aninipot/actions/review/security@v1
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
      - uses: aice09/aninipot/actions/review/documentation@v1
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
          fail-on: none
```

## Tests

The general review can also focus on tests: set `skill: test-review` on `actions/review`.
{% endraw %}
