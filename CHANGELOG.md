# Changelog

All notable changes to this project are documented here. This project uses [semantic versioning](https://semver.org).

## [Unreleased]

### Added

- CLI: `--version` prints the Aninipot version.

### Fixed

- A finding that quotes several lines is posted as a multi-line comment covering the whole quote, instead of only the first quoted line.

## [0.1.0] - 2026-12-11

### Added

- AI pull request review action (`actions/review` and the repository root action) on the `node24` runtime, with no runtime dependencies.
- Evidence check: each finding must quote code from the diff. Findings with a wrong line move to the line that holds the quote. Findings that cite missing files or code are dropped and listed. Findings about removed lines anchor on the old side of the diff.
- Comment-only reviews with inline comments, a fallback to a body-only review when GitHub rejects an inline position, and one review per commit.
- Provider adapters for Gemini, OpenAI, Anthropic, OpenRouter, Ollama and custom OpenAI-compatible APIs, with timeouts, retries, fallback models and token usage reporting.
- SkillBase with the `pr-review` skill, four pstack skills adapted for CI, and 32 unmodified pstack skills pinned to `cursor/plugins@76d1fb3` with SHA-256 provenance.
- Reusable workflow `.github/workflows/ai-review.yml`.
- CLI: `doctor`, `skills list|validate|show`, `review --diff|--pr`.
- Firefly mascot, logos, icon, favicon, animated mascot and social preview.
- Documentation site for GitHub Pages.

### Known limitations

- Gemini and the OpenAI-compatible adapter are tested against a live API. The OpenAI, Anthropic, OpenRouter and Ollama endpoints are covered by contract tests only.
- The evidence check proves that a quote is in the diff, not that the analysis is right. Live testing produced one wrong finding with a real quote.
- The action has not yet posted a review from a GitHub-hosted runner. Live tests used the CLI and a dry run of the action entry point.
- Only the pull request reviewer exists. The other assistants are on the roadmap.
