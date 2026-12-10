<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="mascot/logo-dark.svg">
    <img src="mascot/logo-light.svg" alt="Aninipot" width="420">
  </picture>
</p>

<p align="center"><strong>Illuminate every change.</strong><br>Reusable AI GitHub Actions and engineering skills.</p>

<p align="center">
  <a href="https://github.com/aice09/aninipot/actions/workflows/ci.yml"><img src="https://github.com/aice09/aninipot/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://aice09.github.io/aninipot/">Docs</a> ·
  <a href="https://aice09.github.io/aninipot/getting-started/">Quick start</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

*Aninipot* is Filipino for firefly. A firefly lights up what is hard to see. This toolkit does the same for pull requests.

## The pull request reviewer

Version 0.1.0 ships one action. It reviews a pull request diff with the model provider you choose and posts one comment-only review.

- **Evidence-checked.** Each finding must quote code from the diff. Aninipot searches the diff for the quote and drops any finding that does not match. The analysis is still AI-generated, and every review says so.
- **Any provider.** Gemini, OpenAI, Anthropic, OpenRouter, Ollama or any OpenAI-compatible API, with fallback models and retries.
- **Skill-driven.** The review follows versioned [SkillBase](skillbase/) instructions, including adapted [pstack](https://github.com/cursor/plugins/tree/main/pstack) skills by Lauren Tan.
- **Safe by default.** The action only comments. It skips fork pull requests, never runs pull request code, masks keys, and posts one review per commit.

## Quick start

1. Add a model API key as a repository secret, for example `GEMINI_API_KEY`. A free key is available from [Google AI Studio](https://aistudio.google.com/apikey).
2. Add `.github/workflows/aninipot-review.yml`:

```yaml
name: AI review
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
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

3. Open a pull request. The review appears after about a minute.

For production, pin a full commit SHA instead of `@v0`. Every input, output and provider is in the [documentation](https://aice09.github.io/aninipot/).

## Repository layout

```text
actions/review/      the review action (action.yml + entry point)
src/                 coordinator, provider adapters, GitHub client, skill loader, CLI
skillbase/           SKILL.md skills: github/, adapted/ (pstack for CI), upstream/pstack/ (verbatim, MIT)
mascot/              logo, icon, favicon, animated firefly, social preview
docs/                GitHub Pages site
examples/            ready-to-copy workflows
tests/               node:test suite with mocked providers and GitHub
scripts/             pstack sync, docs and brand generators
```

## Develop

Node.js 22 or later. No `npm install` is needed: there are no dependencies.

```bash
npm test                              # all tests, no network
node src/cli.js skills validate       # skills + pstack provenance hashes
node src/cli.js review --diff tests/fixtures/buggy.diff --provider mock
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## Credits and license

Aninipot is MIT licensed. See [LICENSE](LICENSE).

The files in [`skillbase/upstream/pstack/`](skillbase/upstream/pstack/) are unmodified copies from [pstack](https://github.com/cursor/plugins/tree/main/pstack), © 2026 Lauren Tan, under the MIT license in that folder. The skills in [`skillbase/adapted/`](skillbase/adapted/) are derived from them. [`PROVENANCE.json`](skillbase/upstream/pstack/PROVENANCE.json) records the pinned commit and the status of every upstream skill.
