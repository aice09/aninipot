// Provider adapter contract tests. fetch is replaced, so no network and no keys are used.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { generate, parseTarget, ProviderError } from '../src/lib/providers.js';
import { FINDINGS_SCHEMA, parseReview } from '../src/lib/review.js';

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));
const REVIEW = '{"summary":"ok","findings":[]}';
const KEY = 'sk-test-SECRET-123';
const opts = { system: 'S', user: 'U', schema: FINDINGS_SCHEMA, validate: parseReview, sleep: async () => {} };

function stub(...responses) {
	const calls = [];
	globalThis.fetch = async (url, init) => {
		calls.push({ url, init, body: JSON.parse(init.body) });
		const r = responses[Math.min(calls.length - 1, responses.length - 1)];
		if (r instanceof Error) throw r;
		return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
	};
	return calls;
}

const geminiOk = { body: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"ok",', thoughtSignature: 'x' }, { text: '"findings":[]}' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 7 } } };
const openaiOk = { body: { choices: [{ finish_reason: 'stop', message: { content: REVIEW } }], usage: { prompt_tokens: 3, completion_tokens: 4 } } };
const anthropicOk = { body: { stop_reason: 'end_turn', content: [{ type: 'text', text: REVIEW }], usage: { input_tokens: 8, output_tokens: 9 } } };

test('gemini: request shape and multi-part text', async () => {
	const calls = stub(geminiOk);
	const r = await generate([{ provider: 'gemini', model: 'gemini-3.5-flash-lite', apiKey: KEY }], opts);
	assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
	assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
	assert.equal(calls[0].body.generationConfig.responseMimeType, 'application/json');
	assert.deepEqual(calls[0].body.generationConfig.responseJsonSchema, FINDINGS_SCHEMA);
	assert.equal(calls[0].body.systemInstruction.parts[0].text, 'S');
	assert.deepEqual(r.parsed, { summary: 'ok', findings: [] });
	assert.deepEqual(r.usage, { input: 5, output: 7 });
});

for (const [provider, url, baseUrl] of [
	['openai', 'https://api.openai.com/v1/chat/completions'],
	['openrouter', 'https://openrouter.ai/api/v1/chat/completions'],
	['ollama', 'http://localhost:11434/v1/chat/completions'],
	['custom', 'https://llm.example.com/v1/chat/completions', 'https://llm.example.com/v1/'],
]) {
	test(`${provider}: OpenAI-compatible request shape`, async () => {
		const calls = stub(openaiOk);
		const r = await generate([{ provider, model: 'm', apiKey: KEY, baseUrl }], opts);
		assert.equal(calls[0].url, url);
		assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
		assert.equal(calls[0].body.response_format.type, 'json_schema');
		assert.equal(calls[0].body.response_format.json_schema.strict, true);
		assert.deepEqual(calls[0].body.messages.map((m) => m.role), ['system', 'user']);
		assert.deepEqual(r.usage, { input: 3, output: 4 });
	});
}

test('ollama without a key sends no authorization header', async () => {
	const calls = stub(openaiOk);
	await generate([{ provider: 'ollama', model: 'llama', apiKey: '' }], opts);
	assert.equal(calls[0].init.headers.authorization, undefined);
});

test('anthropic: request shape, structured output and refusal', async () => {
	const calls = stub(anthropicOk);
	const r = await generate([{ provider: 'anthropic', model: 'claude-opus-5-5', apiKey: KEY }], opts);
	assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
	assert.equal(calls[0].init.headers['x-api-key'], KEY);
	assert.equal(calls[0].init.headers['anthropic-version'], '2026-10-21');
	assert.deepEqual(calls[0].body.output_config.format, { type: 'json_schema', schema: FINDINGS_SCHEMA });
	assert.equal(calls[0].body.system, 'S');
	assert.deepEqual(r.usage, { input: 8, output: 9 });
	stub({ body: { stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] } });
	await assert.rejects(generate([{ provider: 'anthropic', model: 'm', apiKey: KEY }], opts), /refusal \(cyber\)/);
});

test('retries a 503 outage, then succeeds', async () => {
	const calls = stub({ status: 503, body: { error: { message: 'high demand' } } }, geminiOk);
	const r = await generate([{ provider: 'gemini', model: 'g', apiKey: KEY }], opts);
	assert.equal(calls.length, 2);
	assert.equal(r.attempts, 2);
});

test('a terminal error (invalid key, retired model, zero quota) skips straight to the fallback', async () => {
	for (const terminal of [{ status: 401, body: { error: { message: 'API key not valid' } } }, { status: 404, body: { error: { message: 'model retired' } } }, { status: 429, body: { error: { message: 'Quota exceeded, limit: 0, model: x' } } }]) {
		const calls = stub(terminal, openaiOk);
		const r = await generate([{ provider: 'gemini', model: 'a', apiKey: KEY }, { provider: 'openai', model: 'b', apiKey: KEY }], opts);
		assert.equal(calls.length, 2, `${terminal.status} must not be retried`);
		assert.equal(r.provider, 'openai');
		assert.equal(r.errors.length, 1);
	}
});

test('a malformed response is retried once, then the next target is tried', async () => {
	const bad = { body: { choices: [{ finish_reason: 'stop', message: { content: '{"summary": 3}' } }] } };
	const calls = stub(bad, bad, geminiOk);
	const r = await generate([{ provider: 'openai', model: 'a', apiKey: KEY }, { provider: 'gemini', model: 'b', apiKey: KEY }], opts);
	assert.equal(calls.length, 3);
	assert.equal(r.provider, 'gemini');
});

test('timeouts and network errors are retryable; total failure lists every attempt', async () => {
	stub(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
	const err = await generate([{ provider: 'gemini', model: 'g', apiKey: KEY }], { ...opts, retries: 1, timeoutMs: 5 }).catch((e) => e);
	assert.ok(err instanceof ProviderError);
	assert.equal(err.message.match(/timed out after 5 ms/g).length, 2);
	assert.ok(!err.message.includes(KEY));
});

test('unknown provider and bad fallback specs are rejected', async () => {
	await assert.rejects(generate([{ provider: 'nope', model: 'x' }], opts), /unknown provider/);
	assert.deepEqual(parseTarget('ollama:llama3.3:70b'), { provider: 'ollama', model: 'llama3.3:70b' });
	assert.throws(() => parseTarget('gemini'), /provider:model/);
});

test('temperature reaches Gemini and OpenAI-style requests, never Anthropic (API 2026-10-21), and is omitted when null', async () => {
	let calls = stub(geminiOk);
	await generate([{ provider: 'gemini', model: 'g', apiKey: KEY }], { ...opts, temperature: 0 });
	assert.equal(calls[0].body.generationConfig.temperature, 0);
	calls = stub(openaiOk);
	await generate([{ provider: 'openai', model: 'o', apiKey: KEY }], { ...opts, temperature: 0 });
	assert.equal(calls[0].body.temperature, 0);
	calls = stub(anthropicOk);
	await generate([{ provider: 'anthropic', model: 'a', apiKey: KEY }], { ...opts, temperature: 0 });
	assert.ok(!('temperature' in calls[0].body));
	assert.equal(calls.length, 1, 'no 400-and-retry round trip');
	calls = stub(openaiOk);
	await generate([{ provider: 'openai', model: 'o', apiKey: KEY }], opts);
	assert.ok(!('temperature' in calls[0].body));
});

test('a model that rejects temperature is retried once without it, on the same target', async () => {
	const reject = { status: 400, body: { error: { message: "Unsupported value: 'temperature' does not support 0 with this model." } } };
	const logs = [];
	const calls = stub(reject, openaiOk);
	const r = await generate([{ provider: 'openai', model: 'o', apiKey: KEY }], { ...opts, temperature: 0, log: (m) => logs.push(m) });
	assert.equal(calls.length, 2);
	assert.equal(calls[0].body.temperature, 0);
	assert.ok(!('temperature' in calls[1].body));
	assert.equal(r.attempts, 1);
	assert.match(logs.join('\n'), /does not accept temperature 0/);
	// Any other 400 is still a terminal error.
	stub({ status: 400, body: { error: { message: 'bad request' } } });
	await assert.rejects(generate([{ provider: 'openai', model: 'o', apiKey: KEY }], { ...opts, temperature: 0 }), /all providers failed/);
});
