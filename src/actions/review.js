// The review coordinator: event -> diff -> skills -> model -> evidence check -> one COMMENT review.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { selectFiles } from '../lib/diff.js';
import { github as defaultGithub } from '../lib/github.js';
import { createIO, getInput } from '../lib/io.js';
import { generate, KEYLESS, parseTarget, PROVIDERS } from '../lib/providers.js';
import { buildPrompt, FINDINGS_SCHEMA, marker, parseReview, renderComment, renderSummary, verifyFindings } from '../lib/review.js';
import { loadSkills, renderInstructions, resolveSkill } from '../lib/skills.js';

function intInput(env, name, def, min, max) {
	const raw = getInput(name, env);
	if (!raw) return def;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < min || n > max) throw new Error(`input ${name} must be an integer from ${min} to ${max}, got "${raw}"`);
	return n;
}

function boolInput(env, name, def) {
	const raw = getInput(name, env).toLowerCase();
	if (!raw) return def;
	if (raw !== 'true' && raw !== 'false') throw new Error(`input ${name} must be true or false, got "${raw}"`);
	return raw === 'true';
}

export function readInputs(env) {
	const provider = getInput('provider', env) || 'gemini';
	if (!PROVIDERS.includes(provider)) throw new Error(`input provider must be one of ${PROVIDERS.join(', ')}, got "${provider}"`);
	const model = getInput('model', env) || (provider === 'gemini' ? 'gemini-3.5-flash-lite' : '');
	if (!model && provider !== 'mock') throw new Error(`input model is required for provider ${provider}`);
	const baseUrl = getInput('base-url', env);
	if (baseUrl && !/^https?:\/\//.test(baseUrl)) throw new Error('input base-url must start with http:// or https://');
	if (provider === 'custom' && !baseUrl) throw new Error('input base-url is required for provider custom');
	const apiKey = getInput('ai-api-key', env);
	const fallbackKey = getInput('fallback-api-key', env) || apiKey;
	const fallbacks = getInput('fallback-models', env).split(',').map((s) => s.trim()).filter(Boolean).map(parseTarget);
	for (const f of fallbacks) if (!PROVIDERS.includes(f.provider)) throw new Error(`fallback provider "${f.provider}" is not one of ${PROVIDERS.join(', ')}`);
	const prRaw = getInput('pr-number', env);
	if (prRaw && !/^\d+$/.test(prRaw)) throw new Error('input pr-number must be a number');
	return {
		token: getInput('github-token', env),
		targets: [
			{ provider, model, apiKey, baseUrl },
			...fallbacks.map((f) => ({ ...f, apiKey: f.provider === provider ? apiKey : fallbackKey, baseUrl: f.provider === provider ? baseUrl : '' })),
		],
		skill: getInput('skill', env) || 'pr-review',
		maxFindings: intInput(env, 'max-findings', 10, 1, 50),
		maxDiffChars: intInput(env, 'max-diff-chars', 100000, 1000, 1000000),
		timeoutMs: intInput(env, 'timeout-seconds', 90, 5, 600) * 1000,
		post: boolInput(env, 'post-review', true),
		failOnError: boolInput(env, 'fail-on-error', false),
		prNumber: prRaw ? Number(prRaw) : null,
	};
}

export async function run({ env = process.env, io = createIO({ env }), githubFactory = defaultGithub } = {}) {
	const done = (status, extra = {}) => {
		io.setOutput('status', status);
		io.setOutput('findings', String(extra.findings ?? 0));
		io.setOutput('review-url', extra.url ?? '');
		return { status, ...extra };
	};
	let inputs;
	try {
		inputs = readInputs(env);
	} catch (e) {
		io.error(e.message);
		process.exitCode = 1;
		return done('failed');
	}
	for (const t of inputs.targets) io.mask(t.apiKey);
	io.mask(inputs.token);
	try {
		const missing = inputs.targets.filter((t) => !t.apiKey && !KEYLESS.has(t.provider));
		if (missing.length === inputs.targets.length) {
			io.notice('Aninipot review skipped: no AI API key. Pull requests from forks do not receive repository secrets.');
			return done('skipped');
		}
		const targets = inputs.targets.filter((t) => t.apiKey || KEYLESS.has(t.provider));
		const repo = env.GITHUB_REPOSITORY;
		const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
		const number = inputs.prNumber ?? event.pull_request?.number;
		if (!repo || !number) throw new Error('no pull request: run on a pull_request event or set pr-number');
		if (!inputs.token) throw new Error('input github-token is empty');
		const gh = githubFactory({ token: inputs.token, apiUrl: env.GITHUB_API_URL || 'https://api.github.com' });

		const pr = await gh.getPull(repo, number);
		const sha = pr.head.sha;
		if (inputs.post) {
			// Only our own reviews count: anyone can paste the marker into a review to suppress this one.
			const [me, reviews] = await Promise.all([gh.whoami(), gh.listReviews(repo, number)]);
			const prior = reviews.find((r) => r.user?.login === me && (r.body ?? '').includes(marker(sha)));
			if (prior) {
				io.notice(`Aninipot already reviewed ${sha.slice(0, 7)}: ${prior.html_url}`);
				return done('skipped', { url: prior.html_url });
			}
		}
		const { files, skipped } = selectFiles(await gh.listFiles(repo, number), inputs.maxDiffChars);
		if (!files.length) {
			io.notice('Aninipot review skipped: no reviewable text changes.');
			return done('skipped');
		}

		const resolved = resolveSkill(loadSkills(), inputs.skill);
		io.info(`skills: ${resolved.map((s) => `${s.name}@${s.meta.metadata?.version ?? 'upstream'}`).join(', ')}`);
		const { system, user } = buildPrompt({ instructions: renderInstructions(resolved), pr, files, maxFindings: inputs.maxFindings });
		io.info(`reviewing ${files.length} file(s), ${user.length} chars, with ${targets.map((t) => `${t.provider}/${t.model}`).join(' -> ')}`);

		const result = await generate(targets, { system, user, schema: FINDINGS_SCHEMA, timeoutMs: inputs.timeoutMs, validate: parseReview, log: (m) => io.info(m) });
		const review = result.parsed;
		const { kept: all, dropped } = verifyFindings(review.findings, files);
		const kept = all.slice(0, inputs.maxFindings);
		io.info(`model: ${result.provider}/${result.model}; ${review.findings.length} findings, ${kept.length} kept (quote found in diff), ${dropped.length} dropped`);

		const report = { pr: number, sha, provider: result.provider, model: result.model, usage: result.usage, summary: review.summary, findings: kept, dropped, skipped };
		const reportPath = join(env.RUNNER_TEMP || '.', 'aninipot-review.json');
		writeFileSync(reportPath, io.redact(JSON.stringify(report, null, 2)));
		io.setOutput('report', reportPath);

		let url = '';
		let inline = true;
		if (inputs.post) {
			const post = (withComments) =>
				gh.createReview(repo, number, {
					commit_id: sha,
					event: 'COMMENT',
					body: io.redact(renderSummary({ review, kept, dropped, skipped, result, sha, inline: withComments })),
					comments: withComments ? kept.map((f) => ({ path: f.path, line: f.line, side: f.side, ...(f.startLine ? { start_line: f.startLine, start_side: f.side } : {}), body: io.redact(renderComment(f)) })) : [],
				});
			try {
				url = (await post(kept.length > 0)).html_url;
			} catch (e) {
				if (e.status === 403) throw new Error(`cannot post the review (${e.message}). Grant "pull-requests: write", or set post-review: false. Fork PRs get a read-only token.`);
				if (e.status !== 422 || !kept.length) throw e;
				io.warning(`inline comments rejected (${e.message}); posting the findings in the review body instead`);
				inline = false;
				url = (await post(false)).html_url;
			}
		} else inline = false;
		io.summary(renderSummary({ review, kept, dropped, skipped, result, sha, inline: false }));
		return done('reviewed', { findings: kept.length, url, inline, report });
	} catch (e) {
		const msg = io.redact(e.message);
		if (inputs.failOnError) {
			io.error(`Aninipot review failed: ${msg}`);
			process.exitCode = 1;
		} else io.warning(`Aninipot review failed: ${msg}`);
		return done('failed');
	}
}
