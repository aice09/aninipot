# Security policy

## Report a vulnerability

Report vulnerabilities through a [private security advisory](https://github.com/aice09/aninipot/security/advisories/new). Do not open a public issue or pull request for an unfixed vulnerability.

Include the affected version or commit, the steps to reproduce, and the impact. You get an acknowledgement within seven days.

## Supported versions

Only the latest `1.x` release gets security fixes. `v0` stays at 0.3.8 and gets none: move to `@v1`.

## Scope

In scope: the actions, the reusable workflows, the CLI, the SkillBase loader and the provider adapters. Examples of in-scope issues:

- An API key or the GitHub token reaches a log, output, report or posted comment.
- Pull request content makes the action perform a write it should not, such as approving or merging.
- Pull request content injects a workflow command through the action's output.

Out of scope: a model that misses a bug or reports a weak finding, and vulnerabilities in the model providers themselves.

The security model is described in [docs/security.md](docs/security.md).
