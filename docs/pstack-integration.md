---
title: pstack integration
permalink: /pstack-integration/
---

# pstack integration

[pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan is a set of agent skills, principles and playbooks for rigorous engineering work in Cursor. Aninipot reuses its review methodology in GitHub Actions. pstack is MIT licensed. Aninipot keeps its license and copyright notice in [`skillbase/upstream/pstack/LICENSE`](https://github.com/aice09/aninipot/blob/main/skillbase/upstream/pstack/LICENSE).

## Three kinds of skill

- **Upstream:** byte-identical copies of pstack `SKILL.md` files. A test fails if one changes.
- **Adapted:** Aninipot rewrites of upstream skills for a single CI model call. Each one names its upstream file and commit and lists its differences.
- **Aninipot:** original GitHub skills, such as `pr-review`.

## What changes in an adapted skill

pstack is built for an interactive agent that can run code, open worktrees and start subagents. A CI review has one model call, the diff, and no execution. So the adaptations follow three rules:

1. **"Prove it by a run" becomes "prove it with quoted diff lines".** Aninipot then checks every quote against the real diff in code, which carries out pstack's *prove it works* principle without trusting the model.
2. **Multi-agent steps become one sequential pass.** `arena`, `swarm` and the adversary fan-out in `interrogate` are not used.
3. **References to skills that are not copied are removed or inlined.** Each adapted skill lists these in its Differences section.

## How each capability is used

| pstack capability | Aninipot use |
|---|---|
| `poteto-mode` | Kept as the reference for the principle index. Its workflow rules shaped `pr-review`: name the data shape, verify the real artifact, plain words. |
| `architect` | `pstack-architect`: judge the shape of the change. |
| `blast-radius` | `pstack-blast-radius`: find breakage outside the diff, and name the one fact its safety depends on. |
| `interrogate` | `pstack-interrogate`: state the intent, then try to break the change. |
| `show-me-your-work` and `principle-prove-it-works` | `pstack-show-me-your-work`: exact evidence per finding, checked in code. |
| `tdd` | `pstack-tdd`: missing tests and the regression test that would catch the bug, in `test-review`. |
| `technical-writing` | `pstack-technical-writing`: plain, exact prose in `docs-review`, `release-notes` and `commit-review`. It also guides these docs. |
| `figure-it-out`, `correct`, `reflect`, `benchmark-checklist` | Copied unchanged for later assistants. |

## Full matrix

{% include pstack-matrix.md %}

## Updating the pin

```bash
git clone --filter=blob:none --sparse https://github.com/cursor/plugins.git /tmp/plugins
git -C /tmp/plugins sparse-checkout set pstack
node scripts/sync-pstack.mjs /tmp/plugins
node scripts/gen-docs.mjs
npm test
```

The sync script fails when upstream adds a skill that it does not classify. Review the diff of every copied file before you commit. An upstream change to an adapted skill needs a matching review of the adapted version.
