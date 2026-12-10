#!/usr/bin/env node
// Copies the chosen pstack files byte-for-byte from a local checkout of cursor/plugins
// and writes skillbase/upstream/pstack/PROVENANCE.json.
// Usage: node scripts/sync-pstack.mjs <path-to-cursor-plugins-checkout>
// The script fails if upstream gains a skill that this table does not classify.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEST = join(ROOT, 'skillbase/upstream/pstack');

// status: adapted = verbatim copy kept + Aninipot adaptation in skillbase/adapted
//         included = verbatim copy kept, used as reference, not yet adapted
//         excluded = not copied, with reason
const ADAPT = {
	architect: 'pstack-architect',
	'blast-radius': 'pstack-blast-radius',
	interrogate: 'pstack-interrogate',
	'show-me-your-work': 'pstack-show-me-your-work',
	'principle-prove-it-works': 'pstack-show-me-your-work',
};
const INCLUDE_NOTE = {
	'poteto-mode': 'Workflow foundation and principle index. Its playbooks, worker.md and watch-pr scripts are Cursor-session workflows and are not copied.',
	'figure-it-out': 'Planned for multi-phase assistants. Needs a hypothesis loop that runs code, which a single CI call cannot do.',
	correct: 'Planned for a repository-lint assistant. Needs commit history access and repo edits.',
	reflect: 'Reference for lesson capture. Edits skills after human approval, so it has no unattended CI form.',
	tdd: 'Planned for the Testing Assistant.',
	'benchmark-checklist': 'Planned for performance review findings.',
	'technical-writing': 'Planned for the Documentation and Release assistants. Aninipot docs follow it.',
	unslop: 'Referenced by blast-radius and technical-writing.',
	'in-your-own-words': 'Referenced by interrogate.',
};
const EXCLUDE = {
	arena: 'Spawns N parallel candidate agents in worktrees. Aninipot runs one model per event.',
	swarm: 'Fans out parallel workers. Aninipot runs one model per event.',
	'automate-me': 'Writes a personal agent-style skill from chat history. Interactive.',
	'setup-pstack': 'Writes Cursor model-routing rules. Cursor-specific.',
	'poteto-help': 'Interactive pstack help in Cursor.',
	'make-bot-ui': 'UI generation for bots. Unrelated to repository automation.',
	ketchup: 'Chat catch-up summary. Interactive.',
	'ketchup-video': 'Renders a video catch-up. Interactive.',
	recall: 'Reads the agent\'s own chat history. No chat history in CI.',
	bro: 'Restates the last chat message. Interactive.',
	sharpen: 'Rewrites the operator prompt. Interactive.',
	reframe: 'Teaches vocabulary to the operator. Interactive.',
	teach: 'Long-form explanation for a person. Interactive.',
	how: 'Interactive code walkthrough Q&A.',
	why: 'Interactive design-rationale Q&A.',
	'create-verification-skill': 'Drives a running app. Needs a live UI session.',
	'maintain-verification-skill': 'Drives a running app. Needs a live UI session.',
	'create-formal-verification-skill': 'Needs TLA+/Lean toolchains and long runs.',
	'maintain-formal-verification-skill': 'Needs TLA+/Lean toolchains and long runs.',
	statechart: 'Needs TLC or Lean.',
	'no-comments': 'Spawns the comment-sicko agent and edits code.',
	'no-prose': 'Rewrites agent-facing prose in a repo. Edits code.',
	'typescript-best-practices': 'Language-specific style guide. Candidate for a later language pack.',
};

const src = process.argv[2];
if (!src) {
	console.error('usage: node scripts/sync-pstack.mjs <cursor-plugins-checkout>');
	process.exit(2);
}
const pstack = join(src, 'pstack');
const sha = execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const version = JSON.parse(readFileSync(join(pstack, 'plugin.json'), 'utf8')).version;
const upstreamSkills = readdirSync(join(pstack, 'skills')).sort();

const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const isPrinciple = (n) => n.startsWith('principle-');
const unclassified = upstreamSkills.filter((n) => !isPrinciple(n) && !ADAPT[n] && !INCLUDE_NOTE[n] && !EXCLUDE[n]);
if (unclassified.length) {
	console.error(`unclassified upstream skills: ${unclassified.join(', ')}`);
	process.exit(1);
}

rmSync(DEST, { recursive: true, force: true });
mkdirSync(DEST, { recursive: true });
copyFileSync(join(pstack, 'LICENSE'), join(DEST, 'LICENSE'));

const skills = upstreamSkills.map((name) => {
	const entry = { name, upstream_path: `pstack/skills/${name}/SKILL.md` };
	if (EXCLUDE[name]) return { ...entry, status: 'excluded', notes: EXCLUDE[name] };
	const local = `skillbase/upstream/pstack/${name}/SKILL.md`;
	mkdirSync(join(DEST, name), { recursive: true });
	copyFileSync(join(pstack, 'skills', name, 'SKILL.md'), join(ROOT, local));
	const base = { ...entry, local_path: local, sha256: sha256(join(ROOT, local)), license: 'MIT' };
	if (ADAPT[name]) {
		return { ...base, status: 'adapted', adapted_path: `skillbase/adapted/${ADAPT[name]}/SKILL.md`, notes: 'See the Differences section of the adapted skill.' };
	}
	return { ...base, status: 'included', notes: INCLUDE_NOTE[name] ?? 'Engineering principle. Indexed by poteto-mode.' };
});

const manifest = {
	repository: 'https://github.com/cursor/plugins',
	path: 'pstack',
	commit: sha,
	version,
	author: 'Lauren Tan',
	license: 'MIT',
	license_file: 'skillbase/upstream/pstack/LICENSE',
	not_copied: {
		'pstack/agents/': 'Cursor subagent definitions (poteto-agent, comment-sicko). Aninipot runs no subagents.',
		'pstack/automations/': 'Cursor automation templates (benny).',
		'pstack/skills/poteto-mode/playbooks/': 'Interactive Cursor-session playbooks.',
		'pstack/skills/poteto-mode/scripts/': 'watch-pr: Cursor PR babysitting tool.',
		'pstack/skills/show-me-your-work/scripts/': 'TSV logger for agent sessions. The CI adaptation reports evidence per finding instead.',
		'pstack/docs/': 'Guide. Read for context, linked from docs, not copied.',
	},
	skills,
};
writeFileSync(join(DEST, 'PROVENANCE.json'), `${JSON.stringify(manifest, null, '\t')}\n`);
const count = (s) => skills.filter((k) => k.status === s).length;
console.log(`pstack ${version} @ ${sha}: ${count('adapted')} adapted, ${count('included')} included, ${count('excluded')} excluded`);
