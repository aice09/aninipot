---
title: Home
permalink: /
---

<img src="{{ '/assets/logo-dark.svg' | relative_url }}" alt="Aninipot" width="360">

**Illuminate every change.** Aninipot is a set of reusable GitHub Actions and engineering skills that review pull requests with the AI model provider you choose.

Version 0.1.0 ships one action, the **AI pull request reviewer**. It reads a pull request diff, applies the review skills in the SkillBase, and posts one comment-only review. Before Aninipot posts a finding, it searches the diff for the code that the model quoted as evidence. Findings with no matching code are not posted. The check proves the quote is real. It does not prove the model's reasoning, so every review is labeled as AI-generated.

## What the reviewer does

- Reviews correctness, security, performance, maintainability, missing tests and architecture.
- Posts inline comments with severity, explanation and a suggested fix, on the exact changed line.
- Drops findings that cite a file or code that is not in the diff, and lists them in a collapsed section.
- Works with Gemini, OpenAI, Anthropic, OpenRouter, Ollama and any OpenAI-compatible API, with fallback models.
- Never approves, requests changes or merges. It only comments.
- Skips pull requests from forks, which receive no secrets, and never runs pull request code.

## Start here

1. [Add the reviewer to a repository](getting-started/) in about five minutes.
2. Look up every input and output in the [configuration reference](configuration/).
3. Pick a [model provider](providers/).
4. Read how the [SkillBase](skillbase/) and the [pstack integration](pstack-integration/) shape each review.

## What Aninipot is not

Aninipot is not a hosted service, a dashboard or a chatbot. It runs inside your own GitHub Actions jobs, with your own provider key, and keeps no data.
