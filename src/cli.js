#!/usr/bin/env node
// Developer CLI: skill authoring checks and local reviews. Not needed to use the GitHub Action.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { selectFiles, splitGitDiff } from './lib/diff.js';
import { github } from './lib/github.js';
import { generate, KEYLESS, parseTarget, PROVIDERS } from './lib/providers.js';
import { buildPrompt, countPriorities, FINDINGS_SCHEMA, GATE_LEVELS, gateVerdict, parseReview, priorityOf, SEVERITIES, verifyFindings } from './lib/review.js';
import { scanSecrets } from './lib/secrets.js';
import { temperatureInput } from './lib/action.js';
import { loadSkills, renderInstructions, resolveSkill, SKILLBASE, validateSkill } from './lib/skills.js';

const KEY_ENV = { gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', openrouter: 'OPENROUTER_API_KEY', custom: 'ANINIPOT_API_KEY' };
const HELP = `aninipot <command>

  --version                      print the Aninipot version
  doctor                         check Node, SkillBase and which provider keys are set
  skills list                    list skills with version and origin
  skills validate                validate every skill and the pstack provenance hashes
  skills show <name>             print the composed instructions a skill sends to the model
  review --diff <file|->         review a unified diff (git diff output)
  review --pr <owner/repo#n>     review a GitHub pull request without posting

review options: --provider <name> --model <id> --base-url <url> --fallback <provider:model,...>
                --max-findings <n> --fail-on <P0..P4|none> --temperature <0-2|default> --json   (exit 1 when the gate blocks)
Keys come from ${Object.values(KEY_ENV).join(', ')} (or ANINIPOT_API_KEY for any provider).`;

function validateAll() {
	const skills = loadSkills();
	let bad = 0;
	for (const s of skills.values()) {
		for (const e of validateSkill(s)) {
			console.log(`✗ ${s.rel}: ${e}`);
			bad++;
		}
	}
	for (const s of skills.values()) {
		try {
			resolveSkill(skills, s.name);
		} catch (e) {
			console.log(`✗ ${s.rel}: ${e.message}`);
			bad++;
		}
	}
	const prov = JSON.parse(readFileSync(`${SKILLBASE}upstream/pstack/PROVENANCE.json`, 'utf8'));
	for (const k of prov.skills.filter((x) => x.local_path)) {
		const hash = createHash('sha256').update(readFileSync(new URL(`../${k.local_path}`, import.meta.url))).digest('hex');
		if (hash !== k.sha256) {
			console.log(`✗ ${k.local_path}: changed since sync (upstream copies must stay byte-identical; put changes in skillbase/adapted)`);
			bad++;
		}
	}
	console.log(bad ? `${bad} problem(s) in ${skills.size} skills` : `✓ ${skills.size} skills valid; pstack @ ${prov.commit.slice(0, 7)} hashes match`);
	return bad ? 1 : 0;
}

async function review(opts) {
	const provider = opts.provider ?? 'gemini';
	if (!PROVIDERS.includes(provider)) throw new Error(`--provider must be one of ${PROVIDERS.join(', ')}`);
	const model = opts.model ?? (provider === 'gemini' ? 'gemini-3.5-flash-lite' : provider === 'mock' ? 'mock' : null);
	if (!model) throw new Error('--model is required for this provider');
	const keyFor = (p) => process.env[KEY_ENV[p]] || process.env.ANINIPOT_API_KEY || '';
	const targets = [{ provider, model, apiKey: keyFor(provider), baseUrl: opts['base-url'] ?? '' }, ...(opts.fallback ?? '').split(',').filter(Boolean).map(parseTarget).map((t) => ({ ...t, apiKey: keyFor(t.provider) }))];
	for (const t of targets) if (!t.apiKey && !KEYLESS.has(t.provider)) throw new Error(`no API key for ${t.provider}: set ${KEY_ENV[t.provider]}`);

	let pr = { title: '', body: '' };
	let raw;
	if (opts.pr) {
		const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(opts.pr);
		if (!m) throw new Error('--pr must look like owner/repo#123');
		const gh = github({ token: process.env.GITHUB_TOKEN ?? '' });
		pr = await gh.getPull(m[1], Number(m[2]));
		raw = await gh.listFiles(m[1], Number(m[2]));
	} else if (opts.diff) {
		raw = splitGitDiff(readFileSync(opts.diff === '-' ? 0 : opts.diff, 'utf8'));
	} else throw new Error('review needs --diff or --pr');
	const { files, skipped } = selectFiles(raw, 100000);
	if (!files.length) throw new Error('no reviewable text changes');
	const maxFindings = Number(opts['max-findings'] ?? 10);
	const failOn = opts['fail-on'] ?? 'P1';
	if (!GATE_LEVELS.includes(failOn)) throw new Error(`--fail-on must be one of ${GATE_LEVELS.join(', ')}`);
	const { system, user } = buildPrompt({ instructions: renderInstructions(resolveSkill(loadSkills(), 'pr-review')), pr, files, maxFindings });
	const result = await generate(targets, { system, user, schema: FINDINGS_SCHEMA, temperature: temperatureInput(opts.temperature ?? ''), validate: parseReview, log: (m) => console.error(m) });
	const { kept, dropped } = verifyFindings(result.parsed.findings, files);
	const findings = [...scanSecrets(files), ...kept.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)).slice(0, maxFindings)];
	const counts = countPriorities(findings);
	const gate = gateVerdict(counts, failOn);
	const report = { provider: result.provider, model: result.model, attempts: result.attempts, usage: result.usage, summary: result.parsed.summary, counts, gate: gate.pass ? 'pass' : 'blocked', findings, dropped, skipped };
	// Same gate as the action: exit 1 when a finding at fail-on or higher exists.
	const code = gate.pass ? 0 : 1;
	if (opts.json) return console.log(JSON.stringify(report, null, 2)), code;
	console.log(`${report.summary}\n`);
	for (const f of report.findings) {
		const p = priorityOf(f.severity);
		console.log(`[${p.id} ${p.name}] ${f.path}:${f.side === 'LEFT' ? 'removed ' : ''}${f.startLine ? `${f.startLine}-` : ''}${f.line}${f.moved ? ' (re-anchored)' : ''} ${f.title}\n    ${f.explanation}\n    resolution: ${f.recommendation}`);
		if (f.suggestion?.trim() && f.side === 'RIGHT' && !f.deterministic) console.log(`    suggested code:\n${f.suggestion.replace(/\n$/, '').replace(/^/gm, '      ')}`);
		console.log('');
	}
	for (const f of dropped) console.log(`[dropped] ${f.path}: ${f.title} (${f.reason})`);
	console.log(`\n${report.findings.length} kept (quote found in diff), ${dropped.length} dropped, ${skipped.length} files skipped · ${result.provider}/${result.model} · ${result.usage.input}+${result.usage.output} tokens`);
	console.log(gate.pass ? `gate: pass (fail-on ${failOn})` : `gate: blocked by ${gate.blocking} ${gate.levels} finding(s) (fail-on ${failOn})`);
	return code;
}

async function main(argv) {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: { diff: { type: 'string' }, pr: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' }, 'base-url': { type: 'string' }, fallback: { type: 'string' }, 'max-findings': { type: 'string' }, 'fail-on': { type: 'string' }, temperature: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' } },
	});
	const [cmd, sub, arg] = positionals;
	if (values.version) return console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
	if (values.help || !cmd) return console.log(HELP);
	if (cmd === 'doctor') {
		const major = Number(process.versions.node.split('.')[0]);
		console.log(`${major >= 22 ? '✓' : '✗'} node ${process.versions.node} (need 22+; CI tests 24 and 26; the action runtime is node24, the newest the runner supports)`);
		console.log(`✓ ${loadSkills().size} skills in ${SKILLBASE}`);
		for (const [p, v] of Object.entries(KEY_ENV)) console.log(`${process.env[v] ? '✓' : '·'} ${p}: ${v} ${process.env[v] ? 'is set' : 'not set'}`);
		return 0;
	}
	if (cmd === 'skills' && sub === 'list') {
		for (const s of loadSkills().values()) console.log(`${s.name.padEnd(48)} ${(s.meta.metadata?.version ?? '-').padEnd(8)} ${s.rel.split('/')[0]}`);
		return 0;
	}
	if (cmd === 'skills' && sub === 'validate') return validateAll();
	if (cmd === 'skills' && sub === 'show') return console.log(renderInstructions(resolveSkill(loadSkills(), arg ?? 'pr-review')));
	if (cmd === 'review') return review(values);
	console.error(`unknown command\n\n${HELP}`);
	return 2;
}

main(process.argv.slice(2)).then(
	(code) => (process.exitCode = typeof code === 'number' ? code : 0),
	(e) => {
		console.error(`aninipot: ${e.message}`);
		process.exitCode = 1;
	},
);
