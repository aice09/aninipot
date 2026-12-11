---
title: Release review
permalink: /release/
---

{% raw %}
# Release review

`aice09/aninipot/actions/review/release` reads the commits and the changed file paths between the previous release tag and the new one, and writes release notes with:

- changes grouped as breaking changes, features, fixes, security, performance, documentation and maintenance, each citing its commits;
- a suggested semver bump (`major`, `minor` or `patch`) and why;
- a release risk (`low`, `medium` or `high`) with reasons;
- readiness checks with pass, warn or fail, for example whether `CHANGELOG.md` changed.

Every change must cite a commit in the compared range. A change that cites none is dropped. The previous tag is the newest `vX.Y.Z` tag below the new one; floating tags such as `v0` are ignored.

By default the notes go to the job summary and to a Markdown file (the `notes` output). Set `update-release: true` to add them to the GitHub release. Text that a person wrote above the notes is kept; earlier Aninipot notes are replaced.

Add it to your repository without forking (see [all setup commands](../reviewers/#add-a-reviewer-to-your-repository)):

```bash
gh secret set GEMINI_API_KEY
mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v0/examples/release-notes.yml -o .github/workflows/aninipot-release.yml
```

Or write the workflow yourself:

```yaml
name: Release notes
on:
  release:
    types: [published]
  workflow_dispatch:
    inputs:
      tag:
        description: Release tag
        required: true
permissions:
  contents: write
jobs:
  notes:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: aice09/aninipot/actions/review/release@v0
        with:
          ai-api-key: ${{ secrets.GEMINI_API_KEY }}
          tag: ${{ inputs.tag }}
          update-release: true
```

A release created by a workflow with `GITHUB_TOKEN` does not trigger `release: published`. In that case, call the action as a step in the workflow that creates the release, or use `workflow_dispatch`.

## Inputs

The provider inputs work as in the [configuration reference](../configuration/).

| Input | Default | Description |
|---|---|---|
| `skill` | `release-notes` | SkillBase skill that writes the notes. |
| `tag` | from the release event | Release tag to describe. |
| `update-release` | `false` | Add the notes to the GitHub release body. Needs `contents: write`. |

## Outputs

| Output | Description |
|---|---|
| `status` | `generated`, `skipped` or `failed`. |
| `notes` | Path to the Markdown notes. |
| `version-bump` | `major`, `minor` or `patch`. |
| `risk` | `low`, `medium` or `high`. |
| `base` | The previous tag the notes start from. |
| `release-url` | URL of the updated release. |
| `reason` | Why notes were not generated. |
{% endraw %}
