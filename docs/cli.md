---
title: CLI
permalink: /cli/
---

# CLI

The CLI is for skill authors and for trying a review on your machine. You do not need it to use the GitHub Action. It needs Node.js 22 or later and no installation step.

```bash
git clone https://github.com/aice09/aninipot && cd aninipot
node src/cli.js --help
```

## Commands

| Command | What it does |
|---|---|
| `doctor` | Shows the Node.js version, the SkillBase location and which provider key variables are set. It never prints a key. |
| `skills list` | Lists every skill with its version and origin. |
| `skills validate` | Validates every skill and compares the pstack copies with their recorded hashes. Exits 1 on any problem. |
| `skills show [name]` | Prints the composed instructions that a skill sends to the model. The default is `pr-review`. |
| `review --diff <file>` | Reviews a unified diff. Use `-` to read standard input. |
| `review --pr <owner/repo#n>` | Reviews a GitHub pull request. It never posts. |

Options for `review`: `--provider`, `--model`, `--base-url`, `--fallback provider:model,...`, `--max-findings`, `--fail-on P0..P4|none` (default `P1`), `--deterministic` (temperature 0, off by default), `--json`.

`review` runs the same secret scan, evidence check and [merge gate](../merge-gate/) as the action. Each finding prints its priority, location, resolution and any suggested code. The last line is the gate result, and the command exits 1 when the gate blocks, so it can run in a pre-push hook:

```text
[P1 Critical] src/cart.js:6 Off-by-one
    reads past the end
    resolution: use <
    suggested code:
      for (let i = 0; i < items.length; i++) {

gate: blocked by 1 P0/P1 finding(s) (fail-on P1)
```

## Environment variables

| Variable | Used for |
|---|---|
| `GEMINI_API_KEY` | `--provider gemini` |
| `OPENAI_API_KEY` | `--provider openai` |
| `ANTHROPIC_API_KEY` | `--provider anthropic` |
| `OPENROUTER_API_KEY` | `--provider openrouter` |
| `ANINIPOT_API_KEY` | `--provider custom`, and any provider whose own variable is not set |
| `GITHUB_TOKEN` | `--pr` on private repositories, and higher API rate limits |
| `ANINIPOT_MOCK_RESPONSE` | JSON the `mock` provider returns |

Keep keys in a file outside the repository, readable only by you, and load them for one command:

```bash
chmod 600 ~/.config/aninipot/gemini.env
set -a; . ~/.config/aninipot/gemini.env; set +a
git diff main | node src/cli.js review --diff -
```

## Test a skill without a key

```bash
ANINIPOT_MOCK_RESPONSE='{"summary":"s","findings":[]}' node src/cli.js review --diff tests/fixtures/buggy.diff --provider mock
```
