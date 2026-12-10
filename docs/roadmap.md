---
title: Roadmap
permalink: /roadmap/
---

# Roadmap

Version 0.1.0 ships the pull request reviewer only. The items below are planned and do not exist yet.

| Item | Builds on |
|---|---|
| Issue assistant: classification, duplicates, labels, priority | New `issue-triage` skill |
| Release assistant: notes, changelog, version recommendation | pstack `technical-writing` |
| Security reviewer: dependency and secret scanners first, AI second | Deterministic scanners, then a review skill |
| Commit assistant: message review and suspicious change detection | New `commit-review` skill |
| Documentation assistant | pstack `technical-writing` |
| Testing assistant: missing tests and regression test suggestions | pstack `tdd` |
| Project skills loaded from the calling repository | SkillBase loader roots |
| Skill export for Claude Code, Codex and Gemini CLI, tested in each runtime | Agent Skills layout |
| Live tests for OpenAI, Anthropic, OpenRouter and Ollama | Provider contract tests |
| `aninipot init` to write a starter workflow | CLI |

Adapters for GitLab, Gitea, Forgejo and Bitbucket may come after the GitHub actions are stable.
