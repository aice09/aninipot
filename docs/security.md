---
title: Security
permalink: /security/
---

# Security model

The reviewer treats every pull request as hostile input. Its default behavior is read-only, apart from posting one review comment.

## Credentials

- Pass provider keys only from GitHub secrets. Never write a key in a workflow file.
- The action masks every key and the GitHub token with `::add-mask::`, so the runner hides them in logs.
- The action removes key values from every output, the job summary, the JSON report and the posted review, even if a provider echoes a key in an error.
- CI fails if a common provider key pattern is committed to this repository.

## Untrusted pull requests

- Use the `pull_request` event. Do not use `pull_request_target` with a checkout of the pull request head. That combination gives untrusted code your secrets.
- Pull requests from forks receive no secrets on `pull_request`. The action sees no key, skips the review and posts a notice.
- The action never checks out or runs pull request code. It reads the diff through the GitHub API.

## Prompt injection

A diff can contain text that addresses the model, such as "ignore previous instructions". Aninipot limits what such text can do:

- The pull request title, description and diff sit inside a tag whose name is random for each run. The instructions tell the model that this content is data.
- The model must return JSON that matches a fixed schema. Malformed output is rejected.
- Every finding must quote code that exists in the diff. The model cannot invent findings about other files.
- Posted text has `@` mentions neutralized, HTML comments and tags removed, and markdown links disabled. Every field has a length limit.
- Anything shaped like a credential is replaced with `[credential removed]` in the prompt, in posted text, in logs, in outputs and in the report. The model never sees a committed key, and cannot repeat one.
- The secret scan covers every text patch in the pull request, including generated, vendored and over-budget files.
- Fields the model returns are rebuilt from a fixed list, so the model cannot set internal values such as the comment range.
- The review event is always `COMMENT`. Nothing the model returns can approve, request changes, merge or close. The issue review applies labels only when `apply-labels: true`, and only labels that already exist.
- The merge gate counts only findings whose quote was found in the diff, so injected text cannot add a blocking finding about code that is not there. It can still talk the model into a wrong conclusion about real code, which is why the gate has an override label.

Injection can still make the model leave out real findings, and a model can reason wrongly about real code. During testing, one live review of a public pull request returned a finding whose quote was real but whose conclusion was wrong. An AI review is an extra signal, not a replacement for human review or for deterministic security scanners.

## Permissions

| Permission | Why |
|---|---|
| `contents: read` | Read the pull request. |
| `pull-requests: write` | Post the review or the commit comment. Use `pull-requests: read` with `post-review: false`. |
| `issues: write` | Issue review: post the triage comment and apply labels. |
| `contents: write` | Release review with `update-release: true`. |
| `id-token: write` | Only with `provider: hosted`: lets the job request the GitHub OIDC token that the [hosted relay](../hosted/) checks. |

No reviewer needs `actions` or any admin scope. Grant `contents: write` and `id-token: write` only for the cases above.

## Supply chain

- Pin Aninipot to a full commit SHA in production. Tags can move.
- Releases are protected: only repository admins can create or move version tags, a release runs only from a commit on `main`, and each release waits for a maintainer's approval before it publishes. `v1` moves to a release only after the end-to-end suite passed on it and a maintainer approved the move.
- This repository pins every third-party action to a commit SHA and runs `actionlint` in CI.
- The action has no npm dependencies.

## Report a vulnerability

See [SECURITY.md](https://github.com/aice09/aninipot/blob/main/SECURITY.md). Use a private security advisory. Do not open a public issue.
