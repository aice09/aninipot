// Pull request review: diff -> secret scan + skills -> model -> evidence check -> one COMMENT review -> merge gate.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boolInput, enumInput, intInput, readCommon, runAction } from '../lib/action.js';
import { selectFiles } from '../lib/diff.js';
import { getInput } from '../lib/io.js';
import { generate } from '../lib/providers.js';
import { buildPrompt, countPriorities, FINDINGS_SCHEMA, GATE_LEVELS, gateVerdict, parseMarker, parseReview, renderComment, renderSummary, SEVERITIES, verifyFindings } from '../lib/review.js';
import { scanSecrets } from '../lib/secrets.js';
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
		requireReview: boolInput(env, 'require-review', false),
	};
}

/** The common inputs plus the review inputs, for tests and the CLI. */
export const readAllInputs = (env) => ({ ...readCommon(env), ...readInputs(env) });

// The gate outcome when no review result exists (fork PR without secrets, provider failure).
function unreviewed(ctx, why) {
	if (ctx.inputs?.requireReview) {
		ctx.io.error(`Merge gate: no review (${why}), and require-review is true.`);
		process.exitCode = 1;
	} else ctx.io.notice(`Merge gate: unreviewed (${why}). This is not a clean result. Set require-review: true to fail instead.`);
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
	const number = inputs.prNumber ?? ctx.event.pull_request?.number;
	if (!number) throw new Error('no pull request: run on a pull_request event or set pr-number');
	const pr = await gh.getPull(repo, number);
	const sha = pr.head.sha;
	const labels = (pr.labels ?? []).map((l) => l.name);

	if (inputs.post) {
		// Only our own reviews count: anyone can paste the marker into a review to suppress this one.
		const [me, reviews] = await Promise.all([gh.whoami(), gh.listReviews(repo, number)]);
		const prior = reviews.find((r) => r.user?.login === me && parseMarker(r.body, sha));
		if (prior) {
			// A re-run re-applies the gate to the stored counts, so re-running a blocked check cannot turn it green.
			const counts = parseMarker(prior.body, sha);
			io.notice(`Aninipot already reviewed ${sha.slice(0, 7)}: ${prior.html_url}`);
			const gate = applyGate(ctx, counts, labels);
			return { status: 'skipped', outputs: { findings: Object.values(counts).reduce((a, b) => a + b, 0), 'review-url': prior.html_url, gate } };
		}
	}
	const { files, skipped } = selectFiles(await gh.listFiles(repo, number), inputs.maxDiffChars);
	if (!files.length) {
		io.notice('Aninipot review skipped: no reviewable text changes.');
		return { status: 'skipped', outputs: { findings: 0, gate: 'pass' } };
	}

	const secretFindings = scanSecrets(files);
	const resolved = resolveSkill(loadSkills(), common.skill || 'pr-review');
	io.info(`skills: ${resolved.map((s) => `${s.name}@${s.meta.metadata?.version ?? 'upstream'}`).join(', ')}`);
	const { system, user } = buildPrompt({ instructions: renderInstructions(resolved), pr, files, maxFindings: inputs.maxFindings });
	io.info(`reviewing ${files.length} file(s), ${user.length} chars, with ${ctx.targets.map((t) => `${t.provider}/${t.model}`).join(' -> ')}`);

	let result;
	try {
		result = await generate(ctx.targets, { system, user, schema: FINDINGS_SCHEMA, timeoutMs: common.timeoutMs, validate: parseReview, log: (m) => io.info(m) });
	} catch (e) {
		if (!secretFindings.length) throw e;
		io.warning(`AI review failed (${io.redact(e.message)}); posting the pattern-scan findings only.`);
		result = { provider: 'none', model: 'pattern scan', usage: { input: 0, output: 0 }, parsed: { summary: 'The AI review failed, so only the secret pattern scan ran.', findings: [] } };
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
	const summary = () => renderSummary({ review, kept, dropped, skipped, result, sha, failOn: inputs.failOn, overridden });
	const report = { pr: number, sha, provider: result.provider, model: result.model, usage: result.usage, summary: review.summary, counts, findings: kept, dropped, skipped };
	const reportPath = join(env.RUNNER_TEMP || '.', 'aninipot-review.json');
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

export const run = (opts) => runAction(opts, { name: 'review', readInputs, main, onNoKey: (ctx) => unreviewed(ctx, 'no AI API key'), onFailure: (ctx, msg) => unreviewed(ctx, msg) });
