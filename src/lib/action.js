// Shared runner for every Aninipot action: common inputs, key masking, the no-key skip, error policy.
import { readFileSync } from 'node:fs';
import { github as defaultGithub } from './github.js';
import { createIO, getInput } from './io.js';
import { KEYLESS, OIDC, parseTarget, PROVIDERS } from './providers.js';

export function intInput(env, name, def, min, max) {
	const raw = getInput(name, env);
	if (!raw) return def;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < min || n > max) throw new Error(`input ${name} must be an integer from ${min} to ${max}, got "${raw}"`);
	return n;
}

export function boolInput(env, name, def) {
	const raw = getInput(name, env).toLowerCase();
	if (!raw) return def;
	if (raw !== 'true' && raw !== 'false') throw new Error(`input ${name} must be true or false, got "${raw}"`);
	return raw === 'true';
}

export function enumInput(env, name, def, values) {
	const raw = getInput(name, env) || def;
	if (!values.includes(raw)) throw new Error(`input ${name} must be one of ${values.join(', ')}, got "${raw}"`);
	return raw;
}

/** Our own earlier posts. When the token cannot tell who it is (null), any bot-authored post counts; a person's never does. */
export const isOwn = (user, me) => (me ? user?.login === me : user?.type === 'Bot');

/** Inputs every action shares: GitHub token, provider targets, timeout, error policy. */
export function readCommon(env) {
	const provider = getInput('provider', env) || 'gemini';
	if (!PROVIDERS.includes(provider)) throw new Error(`input provider must be one of ${PROVIDERS.join(', ')}, got "${provider}"`);
	const model = getInput('model', env) || (provider === 'gemini' || provider === 'hosted' ? 'gemini-3.5-flash-lite' : '');
	if (!model && provider !== 'mock') throw new Error(`input model is required for provider ${provider}`);
	const baseUrl = getInput('base-url', env);
	if (baseUrl && !/^https?:\/\//.test(baseUrl)) throw new Error('input base-url must start with http:// or https://');
	if (provider === 'custom' && !baseUrl) throw new Error('input base-url is required for provider custom');
	if (provider === 'hosted' && baseUrl && !baseUrl.startsWith('https://')) throw new Error('input base-url must start with https:// for provider hosted');
	const apiKey = getInput('ai-api-key', env);
	// A fallback on another provider gets only fallback-api-key: the primary key never goes to a different vendor.
	const fallbackKey = getInput('fallback-api-key', env);
	const fallbacks = getInput('fallback-models', env).split(',').map((s) => s.trim()).filter(Boolean).map(parseTarget);
	for (const f of fallbacks) if (!PROVIDERS.includes(f.provider)) throw new Error(`fallback provider "${f.provider}" is not one of ${PROVIDERS.join(', ')}`);
	return {
		token: getInput('github-token', env),
		targets: [
			{ provider, model, apiKey, baseUrl },
			...fallbacks.map((f) => ({ ...f, apiKey: f.provider === provider ? apiKey : fallbackKey, baseUrl: f.provider === provider ? baseUrl : '' })),
		],
		skill: getInput('skill', env),
		timeoutMs: intInput(env, 'timeout-seconds', 90, 5, 600) * 1000,
		failOnError: boolInput(env, 'fail-on-error', false),
		// Opt-in: temperature 0 for the most repeatable output. Off sends no temperature (the provider default).
		temperature: boolInput(env, 'deterministic', false) ? 0 : null,
	};
}

/**
 * Run one action. `readInputs(env)` parses action-specific inputs; `main(ctx)` does the work and
 * returns { status, outputs }. Input errors always fail the step; runtime errors follow fail-on-error.
 * `onSkip(ctx, reason)` and `onFailure(ctx, message)` let an action decide what a missing result means.
 */
export async function runAction({ env = process.env, io = createIO({ env }), githubFactory = defaultGithub } = {}, { name = 'action', readInputs = () => ({}), main, onNoKey, onFailure, setup }) {
	const done = (status, outputs = {}) => {
		io.setOutput('status', status);
		for (const [k, v] of Object.entries(outputs)) io.setOutput(k, String(v ?? ''));
		return { status, ...outputs };
	};
	let common;
	let inputs;
	try {
		common = readCommon(env);
		inputs = readInputs(env);
	} catch (e) {
		io.error(e.message);
		process.exitCode = 1;
		return done('failed');
	}
	for (const t of common.targets) io.mask(t.apiKey);
	io.mask(common.token);
	const ctx = { env, io, common, inputs, repo: env.GITHUB_REPOSITORY, event: {} };
	setup?.(ctx);
	try {
		ctx.event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
		const hasOidc = Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
		ctx.targets = common.targets.filter((t) => t.apiKey || KEYLESS.has(t.provider) || (OIDC.has(t.provider) && hasOidc));
		const pr = ctx.event.pull_request;
		const fromFork = Boolean(pr && pr.head?.repo?.full_name !== ctx.repo);
		if (!ctx.targets.length && !fromFork && common.targets.some((t) => OIDC.has(t.provider))) {
			// A setup mistake, not an outage: fail even when fail-on-error is off.
			io.error('provider hosted needs a GitHub OIDC token: add `id-token: write` to the workflow permissions');
			process.exitCode = 1;
			return done('failed');
		}
		if (!ctx.targets.length) {
			io.notice(`Aninipot ${name} skipped: no AI API key or OIDC token. Pull requests from forks do not receive repository secrets or OIDC tokens.`);
			const extra = onNoKey ? await onNoKey(ctx) : {};
			return done('skipped', extra);
		}
		if (!ctx.repo) throw new Error('GITHUB_REPOSITORY is not set');
		if (!common.token) throw new Error('input github-token is empty');
		ctx.gh = githubFactory({ token: common.token, apiUrl: env.GITHUB_API_URL || 'https://api.github.com' });
		const { status, outputs } = await main(ctx);
		return done(status, outputs);
	} catch (e) {
		const msg = io.redact(e.message);
		if (common.failOnError) {
			io.error(`Aninipot ${name} failed: ${msg}`);
			process.exitCode = 1;
		} else io.warning(`Aninipot ${name} failed: ${msg}`);
		const extra = onFailure ? await onFailure(ctx, msg) : {};
		return done('failed', extra);
	}
}
