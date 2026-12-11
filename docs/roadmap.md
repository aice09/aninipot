---
title: Roadmap
permalink: /roadmap/
---

# Roadmap

Version 0.3.3 ships the pull request reviewer with priorities, fix suggestions and a merge gate, the issue, release and commit reviews, the `security-review`, `test-review` and `docs-review` skills, and the [hosted relay](../hosted/) for repositories without an API key. The items below are planned and do not exist yet.

| Item | Builds on |
|---|---|
| Dependency scanning in the security review | Deterministic scanners, then the `security-review` skill |
| Changelog file updates from the release review | `release-notes` skill |
| Issue review on new comments, not only new issues | `issue-triage` skill |
| Project skills loaded from the calling repository | SkillBase loader roots |
| Skill export for Claude Code, Codex and Gemini CLI, tested in each runtime | Agent Skills layout |
| Live tests for OpenAI, Anthropic, OpenRouter and Ollama | Provider contract tests |
| `aninipot init` to write a starter workflow | CLI |

Adapters for GitLab, Gitea, Forgejo and Bitbucket may come after the GitHub actions are stable.
