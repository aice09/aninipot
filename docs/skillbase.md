---
title: SkillBase
permalink: /skillbase/
---

# SkillBase

The SkillBase is the versioned set of instructions that tells the model how to do a task. Each skill is a folder with a `SKILL.md` file in the [Agent Skills](https://agentskills.io) format: YAML frontmatter, then Markdown instructions. Skills hold no provider-specific code, so one skill works with every provider.

## Layout

```text
skillbase/
├── github/                    Aninipot skills for GitHub tasks:
│                              pr-review, security-review, test-review, docs-review,
│                              issue-triage, release-notes, commit-review
├── adapted/pstack-*/          pstack skills rewritten for one-shot CI runs
└── upstream/pstack/           byte-identical pstack copies, LICENSE, PROVENANCE.json
```

## How a review uses skills

The review action loads `pr-review` unless `skill` names another review skill (`security-review`, `test-review`, `docs-review`). The issue, release and commit actions load `issue-triage`, `release-notes` and `commit-review`. A skill's `metadata.composes` field lists the skills it builds on, and Aninipot resolves that list in order. For `pr-review`:

1. `pr-review`: rules, order of work and severity scale.
2. `pstack-show-me-your-work`: exact evidence for every claim.
3. `pstack-architect`: judge the shape of the change.
4. `pstack-blast-radius`: find breakage outside the diff.
5. `pstack-interrogate`: challenge the change against its intent.

One model call applies all five skills in sequence. To print the exact text the model receives, run:

```bash
node src/cli.js skills show pr-review
```

## Frontmatter

```yaml
---
name: pr-review                     # lowercase-hyphenated, must match the folder name
description: What the skill does and when to use it.
license: MIT
compatibility: What the skill needs from the model or runtime.
metadata:
  version: "0.1.0"                  # semver, required for Aninipot skills
  composes: "skill-a, skill-b"      # optional, resolved in order, cycles are an error
  inputs: "what the skill reads"
  outputs: "what the skill returns"
  permissions: "GitHub permissions the calling action needs"
  tools: "tools the skill expects, or none"
  upstream: "path of the upstream skill"           # adapted skills only
  upstream-commit: "pinned upstream commit SHA"    # adapted skills only
---
```

Aninipot keeps every custom field under `metadata`, so the files stay valid Agent Skills for other tools.

## Write a skill

1. Create `skillbase/<category>/<name>/SKILL.md` with the frontmatter above.
2. Write the instructions as numbered steps and short rules. Say what counts as evidence.
3. Run `node src/cli.js skills validate`.
4. Run `node src/cli.js review --diff <file> --provider mock` to check that the skill loads, then try a real provider.

An adapted skill must also name its upstream file and commit, and end with a `## Differences from upstream` section. That section is for reviewers. Aninipot removes it from the text it sends to the model.

## Versioning

- Each Aninipot skill has its own semver `metadata.version`. Raise the minor version when the output changes, and the major version when the inputs or the output format change.
- The review footer and the action log name every skill and version used.
- Upstream copies never change in place. `skills validate` fails if a copied file differs from the SHA-256 in `PROVENANCE.json`. To update upstream, run `node scripts/sync-pstack.mjs <cursor-plugins checkout>` and review the diff.

## Compatibility

The `SKILL.md` files follow the Agent Skills layout. Tools that read that layout can load them directly. For example, copy a skill folder into `.claude/skills/` for Claude Code.

Aninipot tests these skills only through its own GitHub Action. It has not been tested inside Claude Code, Codex, Gemini CLI, Cursor or GitHub Copilot. Agent-specific export commands are on the [roadmap](../roadmap/).
