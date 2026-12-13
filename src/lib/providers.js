// Model provider adapters. Each adapter turns { system, user, schema } into { text, usage } over plain fetch.
// Agent runtimes (Claude Code, Codex, Gemini CLI) are not here: they consume SKILL.md files directly.

export class ProviderError extends Error {
	constructor(message, { status, retryable = false, provider } = {}) {
		super(message);
		this.status = status;
		this.retryable = retryable;
		this.provider = provider;
	}
}

const OPENAI_COMPAT_BASE = {
	openai: 'https://api.openai.com/v1',
	openrouter: 'https://openrouter.ai/api/v1',
	ollama: 'http://localhost:11434/v1',
};

// 429 with a zero quota or 401/403/404 never recovers on retry. Plain 429, 408, 5xx and network errors may.
function classify(status, body) {
	if (status === 429) return !/limit: 0\b|quota.*exceeded.*limit: 0/i.test(body);
	return status === 408 || status >= 500;
}

async function post(provider, url, headers, payload, timeoutMs) {
	let res;
	try {
		res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (e) {
		throw new ProviderError(`${provider}: request failed (${e.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : e.message})`, { retryable: true, provider });
	}
	const body = await res.text();
	if (!res.ok) {
		let msg = body;
		try {
			msg = JSON.parse(body).error?.message ?? body;
		} catch {}
		throw new ProviderError(`${provider}: HTTP ${res.status}: ${String(msg).slice(0, 300)}`, { status: res.status, retryable: classify(res.status, body), provider });
	}
	try {
		return JSON.parse(body);
	} catch {
		throw new ProviderError(`${provider}: response is not JSON`, { retryable: true, provider });
	}
}

export const RELAY_URL = 'https://aninipot-relay.phlopentech.org';

/** Mint a GitHub Actions OIDC token for the relay at `audience` (its origin). Needs `permissions: id-token: write`. */
export async function oidcToken(audience, env = process.env, write = (s) => process.stdout.write(s)) {
	const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
	const auth = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
	if (!url || !auth) throw new ProviderError('hosted: no GitHub OIDC token; add `permissions: id-token: write` to the workflow', { provider: 'hosted' });
	const u = new URL(url);
	u.searchParams.set('audience', audience);
	let res;
	try {
		res = await fetch(u, { headers: { authorization: `bearer ${auth}` } });
	} catch (e) {
		throw new ProviderError(`hosted: OIDC token request failed (${e.message})`, { retryable: true, provider: 'hosted' });
	}
	const value = res.ok ? (await res.json()).value : null;
	if (!value) throw new ProviderError(`hosted: OIDC token request returned HTTP ${res.status}`, { status: res.status, retryable: res.status >= 500, provider: 'hosted' });
	write(`::add-mask::${value}\n`);
	return value;
}

const adapters = {
	async gemini({ provider = 'gemini', model, apiKey, baseUrl, system, user, schema, timeoutMs, temperature, headers = { 'x-goog-api-key': apiKey } }) {
		const base = baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
		const d = await post(provider, `${base}/models/${encodeURIComponent(model)}:generateContent`, headers, {
			systemInstruction: { parts: [{ text: system }] },
			contents: [{ role: 'user', parts: [{ text: user }] }],
			generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, ...(temperature == null ? {} : { temperature }) },
		}, timeoutMs);
		const cand = d.candidates?.[0];
		if (!cand) throw new ProviderError(`${provider}: no candidates (${d.promptFeedback?.blockReason ?? 'unknown reason'})`, { provider });
		if (cand.finishReason && cand.finishReason !== 'STOP') throw new ProviderError(`${provider}: finishReason ${cand.finishReason}`, { provider });
		const text = (cand.content?.parts ?? []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
		const u = d.usageMetadata ?? {};
		return { text, usage: { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } };
	},

	async openai(args) {
		const { provider = 'openai', model, apiKey, baseUrl, system, user, schema, timeoutMs, temperature } = args;
		const base = (baseUrl || OPENAI_COMPAT_BASE[provider] || '').replace(/\/$/, '');
		if (!base) throw new ProviderError(`${provider}: base-url is required`, { provider });
		const d = await post(provider, `${base}/chat/completions`, apiKey ? { authorization: `Bearer ${apiKey}` } : {}, {
			model,
			messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
			response_format: { type: 'json_schema', json_schema: { name: 'review', strict: true, schema } },
			...(temperature == null ? {} : { temperature }),
		}, timeoutMs);
		const choice = d.choices?.[0];
		if (!choice) throw new ProviderError(`${provider}: no choices`, { provider });
		if (choice.message?.refusal) throw new ProviderError(`${provider}: model refused: ${choice.message.refusal}`, { provider });
		if (choice.finish_reason === 'length') throw new ProviderError(`${provider}: output hit the token limit`, { provider });
		return { text: choice.message?.content ?? '', usage: { input: d.usage?.prompt_tokens ?? 0, output: d.usage?.completion_tokens ?? 0 } };
	},

	async anthropic({ model, apiKey, baseUrl, system, user, schema, timeoutMs }) {
		const base = (baseUrl || 'https://api.anthropic.com').replace(/\/$/, '');
		const d = await post('anthropic', `${base}/v1/messages`, { 'x-api-key': apiKey, 'anthropic-version': '2026-10-21' }, {
			model,
			max_tokens: 16000,
			system,
			messages: [{ role: 'user', content: user }],
			output_config: { format: { type: 'json_schema', schema } },
			// No temperature: API version 2026-10-21 rejects it on every model, so deterministic mode does not apply here.
		}, timeoutMs);
		if (d.stop_reason === 'refusal') throw new ProviderError(`anthropic: refusal (${d.stop_details?.category ?? 'no category'})`, { provider: 'anthropic' });
		if (d.stop_reason === 'max_tokens') throw new ProviderError('anthropic: output hit max_tokens', { provider: 'anthropic' });
		const text = (d.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
		return { text, usage: { input: d.usage?.input_tokens ?? 0, output: d.usage?.output_tokens ?? 0 } };
	},

	// The relay speaks Gemini's API; the OIDC token replaces the key and is minted per call (tokens are short-lived).
	// The token's audience is the relay's origin, so a token minted for one relay is refused by another.
	async hosted(args) {
		const baseUrl = args.baseUrl || RELAY_URL;
		let audience;
		try {
			audience = new URL(baseUrl).origin;
		} catch {
			throw new ProviderError('hosted: base-url is not a URL', { provider: 'hosted' });
		}
		return adapters.gemini({ ...args, baseUrl, provider: 'hosted', headers: { authorization: `Bearer ${await oidcToken(audience)}` } });
	},

	// Deterministic provider for tests and local runs. Returns ANINIPOT_MOCK_RESPONSE or an empty review.
	async mock() {
		return { text: process.env.ANINIPOT_MOCK_RESPONSE ?? '{"summary":"Mock review: no findings.","findings":[]}', usage: { input: 0, output: 0 } };
	},
};
for (const p of ['openrouter', 'ollama', 'custom']) adapters[p] = (args) => adapters.openai({ ...args, provider: p });

export const PROVIDERS = Object.keys(adapters);
export const KEYLESS = new Set(['ollama', 'mock', 'custom']);
// Needs no key but an OIDC token, which fork pull requests do not get.
export const OIDC = new Set(['hosted']);

/**
 * Call targets in order. Each target is { provider, model, apiKey, baseUrl }.
 * A retryable error is retried with backoff; a terminal error or exhausted retries moves to the next target.
 * `validate(text)` throws on a malformed response, which counts as retryable once.
 * `temperature` (null = provider default) is dropped for a model that rejects it with HTTP 400.
 */
export async function generate(targets, { system, user, schema, timeoutMs = 60000, temperature = null, retries = 2, validate = (t) => t, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
	const errors = [];
	for (const t of targets) {
		const adapter = adapters[t.provider];
		if (!adapter) throw new ProviderError(`unknown provider "${t.provider}" (one of: ${PROVIDERS.join(', ')})`);
		let temp = temperature;
		for (let attempt = 0; attempt <= retries; attempt++) {
			try {
				const out = await adapter({ ...t, system, user, schema, timeoutMs, temperature: temp });
				return { ...out, parsed: validate(out.text), provider: t.provider, model: t.model, attempts: attempt + 1, errors };
			} catch (e) {
				// Some models (for example OpenAI reasoning models) accept only their default temperature.
				if (temp != null && e.status === 400 && /temperature/i.test(e.message)) {
					log(`${t.provider}/${t.model} does not accept temperature ${temp}; retrying with the provider default`);
					temp = null;
					attempt--;
					continue;
				}
				const err = e instanceof ProviderError ? e : new ProviderError(`${t.provider}: invalid response: ${e.message}`, { retryable: attempt === 0, provider: t.provider });
				errors.push(`${t.provider}/${t.model}: ${err.message}`);
				log(`${t.provider}/${t.model} attempt ${attempt + 1} failed: ${err.message}`);
				if (!err.retryable || attempt === retries) break;
				await sleep(1000 * 2 ** attempt);
			}
		}
	}
	throw new ProviderError(`all providers failed:\n- ${errors.join('\n- ')}`);
}

/** Parse "provider:model" (model may contain ':'), e.g. "gemini:gemini-flash-latest". */
export function parseTarget(spec) {
	const i = spec.indexOf(':');
	if (i < 1 || i === spec.length - 1) throw new Error(`fallback target "${spec}" must look like provider:model`);
	return { provider: spec.slice(0, i).trim(), model: spec.slice(i + 1).trim() };
}
