---
title: Home
permalink: /
---

<img class="logo-light" src="{{ '/assets/logo-light.svg' | relative_url }}" alt="Aninipot" width="360"><img class="logo-dark" src="{{ '/assets/logo-dark.svg' | relative_url }}" alt="Aninipot" width="360">

**Illuminate every change.** Aninipot is a set of reusable GitHub Actions and engineering skills that review pull requests with the AI model provider you choose.

Each reviewer is a separate action; add only the ones you need. See [all reviewers](reviewers/).

| Action | What it does |
|---|---|
| [Pull request review](configuration/) | Reviews the diff and posts one review. Each finding has a priority (P0–P4), a resolution and, where possible, a one-click suggested fix. The [merge gate](merge-gate/) fails the check on P0/P1 findings. |
| [Issue review](issue/) | Triages new issues: type, priority, duplicates, labels and next steps. |
| [Release review](release/) | Writes release notes from the commits since the last tag, with a semver bump and risk. |
| [Security review](reviewers/#security) | A pull request review for security problems only, with its own gate. |
| [Commit review](commit/) | Reviews commit messages and flags commits that do not match their message. |
| [Documentation review](reviewers/#documentation) | A pull request review for documentation only, with its own gate. |

Before Aninipot posts a review finding, it searches the diff for the code that the model quoted as evidence. Findings with no matching code are not posted as comments and cannot block a merge; they are listed in a collapsed section of the review. The check proves the quote is real. It does not prove the model's reasoning, so every post names the AI reviewer that wrote it.

## What the reviewer does

- Reviews correctness, security, performance, maintainability, missing tests and architecture. Specialised skills focus on security, tests or documentation.
- Posts inline comments with priority, finding, resolution and a suggested change, on the exact changed lines.
- Scans added lines for committed credentials without the model, so the scan works during a provider outage.
- Drops findings that cite a file or code that is not in the diff, and lists them in a collapsed section.
- Works with Gemini, OpenAI, Anthropic, OpenRouter, Ollama and any OpenAI-compatible API, with fallback models.
- Never approves, requests changes or merges. It posts comments and sets its own check result through the merge gate.
- Skips pull requests from forks, which receive no secrets, and never runs pull request code.

## Start here

1. [Add the reviewer to a repository](getting-started/) in about five minutes.
2. Look up every input and output in the [configuration reference](configuration/).
3. Pick a [model provider](providers/).
4. Learn what each [priority](merge-gate/) means and how to make the gate block merges.
5. Read how the [SkillBase](skillbase/) and the [pstack integration](pstack-integration/) shape each review.

## What Aninipot is not

Aninipot is not a hosted service, a dashboard or a chatbot. It runs inside your own GitHub Actions jobs, with your own provider key, and keeps no data. The optional [hosted relay](hosted/) for repositories without a key forwards requests to Gemini and keeps daily request counts per repository and account, and, for a relay pass, the repositories using it.
