// Pull request review: diff -> secret scan + skills -> model -> evidence check -> one COMMENT review -> merge gate.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boolInput, enumInput, intInput, isOwn, readCommon, runAction } from '../lib/action.js';
import { selectFiles } from '../lib/diff.js';
import { getInput } from '../lib/io.js';
import { generate } from '../lib/providers.js';
import { blocks, buildPrompt, countPriorities, FINDINGS_SCHEMA, GATE_LEVELS, gateVerdict, parseMarker, parseReview, renderComment, renderSummary, SEVERITIES, verifyFindings } from '../lib/review.js';
import { maskCredentials, scanSecrets } from '../lib/secrets.js';

/**
 * Pull request reviewers that share this code. Each has its own skill, marker and gate, so several can run
 * on one pull request without one skipping the other. The secret scan runs in the general and security reviews.
 */
export const KINDS = {
	review: { skill: 'pr-review', title: 'Aninipot review', secretScan: true },
	security: { skill: 'security-review', title: 'Aninipot security review', secretScan: true },
	documentation: { skill: 'docs-review', title: 'Aninipot documentation review', secretScan: false },
};

import { loadSkills, renderInstructions, resolveSkill } from '../lib/skills.js';

export function readInputs(env) {
	const prRaw = getInput('pr-number', env);
	if (prRaw && !/^\d+$/.test(prRaw)) throw new Error('input pr-number must be a number');
	return {
		maxFindings: intInput(env, 'max-findings', 10, 1, 50),
		maxDiffChars: intInput(env, 'max-diff-chars', 100000, 1000, 1000000),
		post: boolInput(env, 'post-review', true),
		prNumber: prRaw ? Number(prRaw) : null,
		failOn: enumInput(env, 'fail-on', 'P1', GATE_LEVELS),
		overrideLabel: getInput('override-label', env) || 'aninipot-override',
		requireReview: boolInput(env, 'require-review', true),
	};
}

/** The common inputs plus the review inputs, for tests and the CLI. */
export const readAllInputs = (env) => ({ ...readCommon(env), ...readInputs(env) });

// The gate outcome when no review result exists (fork PR without secrets, provider failure).
function unreviewed(ctx, why) {
	if (ctx.inputs?.requireReview) {
		ctx.io.error(`Merge gate: no review (${why}). A maintainer can merge after reading the change, or set require-review: false to let unreviewed pull requests pass.`);
		process.exitCode = 1;
	} else ctx.io.notice(`Merge gate: unreviewed (${why}). This is not a clean result; require-review is false, so the check passes.`);
	return { gate: 'unreviewed', findings: 0 };
}

/** Apply the gate to priority counts. Fails the step when blocking findings exist and no override label is set. */
function applyGate(ctx, counts, labels) {
	const { failOn, overrideLabel } = ctx.inputs;
	const v = gateVerdict(counts, failOn);
	if (v.pass) return 'pass';
	if (labels.includes(overrideLabel)) {
		ctx.io.warning(`Merge gate overridden by label "${overrideLabel}": ${v.blocking} ${v.levels} finding(s) remain open.`);
		return 'overridden';
	}
	ctx.io.error(`Merge gate: blocked by ${v.blocking} ${v.levels} finding(s). Resolve them, or have a maintainer add the label "${overrideLabel}".`);
	process.exitCode = 1;
	return 'blocked';
}

async function main(ctx) {
	const { io, gh, repo, inputs, common, env } = ctx;
	const kind = ctx.kind ?? 'review';
	const spec = KINDS[kind];
	const number = inputs.prNumber ?? ctx.event.pull_request?.number;
	if (!number) throw new Error('no pull request: run on a pull_request event or set pr-number');
	const pr = await gh.getPull(repo, number);
	const sha = pr.head.sha;
	const labels = (pr.labels ?? []).map((l) => l.name);

	if (inputs.post) {
		// Only our own reviews count: anyone can paste the marker into a review to suppress this one.
		const [me, reviews] = await Promise.all([gh.whoami(), gh.listReviews(repo, number)]);
		const prior = reviews.find((r) => isOwn(r.user, me) && parseMarker(r.body, sha, kind));
		if (prior) {
			// A re-run re-applies the gate to the stored counts, so re-running a blocked check cannot turn it green.
			const counts = parseMarker(prior.body, sha, kind);
			io.notice(`${spec.title} already ran on ${sha.slice(0, 7)}: ${prior.html_url}`);
			const gate = applyGate(ctx, counts, labels);
			return { status: 'skipped', outputs: { findings: Object.values(counts).reduce((a, b) => a + b, 0), 'review-url': prior.html_url, gate } };
		}
	}
	const all = await gh.listFiles(repo, number);
	// The secret scan sees every text patch, including generated, vendored and over-budget files.
	const secretFindings = spec.secretScan ? scanSecrets(all.filter((f) => f.patch && f.status !== 'removed')) : [];
	const selected = selectFiles(all, inputs.maxDiffChars);
	const { skipped } = selected;
	// The model never sees a credential: it is masked in the prompt, and quotes are checked against the masked diff.
	const files = selected.files.map((f) => ({ ...f, patch: maskCredentials(f.patch) }));
	if (!files.length && !secretFindings.length) {
		io.notice(`${spec.title} skipped: no reviewable text changes.`);
		// Only deletions is a clean result; changed files that were skipped were not reviewed.
		if (skipped.every((s) => s.reason === 'deleted')) return { status: 'skipped', outputs: { findings: 0, gate: 'pass' } };
		return { status: 'skipped', outputs: unreviewed(ctx, `${skipped.length} changed file(s) skipped`) };
	}
	const resolved = resolveSkill(loadSkills(), common.skill || spec.skill);
	io.info(`skills: ${resolved.map((s) => `${s.name}@${s.meta.metadata?.version ?? 'upstream'}`).join(', ')}`);
	const { system, user } = buildPrompt({ instructions: renderInstructions(resolved), pr, files, maxFindings: inputs.maxFindings });
	io.info(`reviewing ${files.length} file(s), ${user.length} chars, with ${ctx.targets.map((t) => `${t.provider}/${t.model}`).join(' -> ')}`);

	let result;
	try {
		if (!files.length) throw new Error('no reviewable text changes besides the secret scan');
		result = await generate(ctx.targets, { system, user, schema: FINDINGS_SCHEMA, timeoutMs: common.timeoutMs, temperature: common.temperature, validate: parseReview, log: (m) => io.info(m) });
	} catch (e) {
		if (!secretFindings.length) throw e;
		io.warning(`AI review did not run (${io.redact(e.message)}); posting the pattern-scan findings only.`);
		result = { provider: 'none', model: 'pattern scan', usage: { input: 0, output: 0 }, parsed: { summary: 'The AI review did not run, so only the secret pattern scan ran.', findings: [] } };
	}
	const review = result.parsed;
	const checked = verifyFindings(review.findings, files);
	// Sort before the cap, so a low finding never pushes a blocker out of the review and the gate.
	const bySeverity = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);
	const kept = [...secretFindings, ...checked.kept.sort(bySeverity).slice(0, inputs.maxFindings)];
	const { dropped } = checked;
	io.info(`model: ${result.provider}/${result.model}; ${review.findings.length} findings, ${checked.kept.length} kept (quote found in diff), ${dropped.length} dropped; ${secretFindings.length} from the secret scan`);

	const counts = countPriorities(kept);
	const overridden = !gateVerdict(counts, inputs.failOn).pass && labels.includes(inputs.overrideLabel);
	const summary = () => renderSummary({ review, kept, dropped, skipped, result, sha, failOn: inputs.failOn, overridden, kind, title: spec.title });
	const unverified = dropped.filter((f) => blocks(f.severity, inputs.failOn)).length;
	if (unverified) io.warning(`${unverified} finding(s) at ${inputs.failOn} or higher were dropped because their quote is not in the diff. They do not count toward the gate; see the review.`);
	const report = { pr: number, sha, provider: result.provider, model: result.model, usage: result.usage, summary: review.summary, counts, findings: kept, dropped, skipped };
	const reportPath = join(env.RUNNER_TEMP || '.', `aninipot-${kind}.json`);
	writeFileSync(reportPath, io.redact(JSON.stringify(report, null, 2)));

	let url = '';
	let inline = false;
	if (inputs.post) {
		const comment = (f) => ({ path: f.path, line: f.line, side: f.side, ...(f.startLine ? { start_line: f.startLine, start_side: f.side } : {}), body: io.redact(renderComment(f)) });
		const post = (withComments) => gh.createReview(repo, number, { commit_id: sha, event: 'COMMENT', body: io.redact(summary()), comments: withComments ? kept.map(comment) : [] });
		try {
			url = (await post(kept.length > 0)).html_url;
			inline = kept.length > 0;
		} catch (e) {
			if (e.status === 403) throw new Error(`cannot post the review (${e.message}). Grant "pull-requests: write", or set post-review: false. Fork PRs get a read-only token.`);
			if (e.status !== 422 || !kept.length) throw e;
			io.warning(`inline comments rejected (${e.message}); the review body lists every finding`);
			url = (await post(false)).html_url;
		}
	}
	io.summary(summary());
	const gate = applyGate(ctx, counts, labels);
	return { status: 'reviewed', outputs: { findings: kept.length, 'review-url': url, report: reportPath, gate, inline } };
}

export const run = (opts, kind = 'review') => runAction(opts, { name: KINDS[kind].title.replace(/^Aninipot /, ''), setup: (ctx) => (ctx.kind = kind), readInputs, main, onNoKey: (ctx) => unreviewed(ctx, 'no AI API key'), onFailure: (ctx, msg) => unreviewed(ctx, msg) });
