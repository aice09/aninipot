// Hosted relay (relay/worker.js) and the hosted provider client. Keys are generated per run; no network.
import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { cleanBody, handle, ISSUER } from '../relay/worker.js';
import { runAction } from '../src/lib/action.js';
import { generate } from '../src/lib/providers.js';
import { FINDINGS_SCHEMA, parseReview } from '../src/lib/review.js';

const NOW = 1_800_000_000;
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
let good;
let other;
let jwk;

async function keypair() {
	return crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
}
async function sign(claims, { key = good.privateKey, header = { alg: 'RS256', kid: 'k1' } } = {}) {
	const data = `${enc(header)}.${enc(claims)}`;
	const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data));
	return `${data}.${Buffer.from(sig).toString('base64url')}`;
}
const claims = (over = {}) => ({ iss: ISSUER, aud: 'aninipot-relay', exp: NOW + 300, nbf: NOW - 10, repository: 'friend/app', repository_owner: 'friend', repository_owner_id: '42', repository_visibility: 'public', ...over });

before(async () => {
	good = await keypair();
	other = await keypair();
	jwk = { ...(await crypto.subtle.exportKey('jwk', good.publicKey)), kid: 'k1' };
});

function upstream(calls) {
	return async (url, init) => {
		calls.push({ url: String(url), init });
		if (String(url).endsWith('/.well-known/openid-configuration')) return Response.json({ jwks_uri: `${ISSUER}/.well-known/jwks` });
		if (String(url).endsWith('/.well-known/jwks')) return Response.json({ keys: [jwk] });
		return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"ok","findings":[]}' }] } }] });
	};
}
const BODY = { systemInstruction: { parts: [{ text: 'S' }] }, contents: [{ role: 'user', parts: [{ text: 'U' }] }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'object' }, temperature: 0 } };
function kv() {
	const m = new Map();
	return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}
const ENV = () => ({ ALLOWED_OWNER_IDS: '7, 42', GEMINI_API_KEY: 'relay-test-key', USAGE: kv(), DAILY_LIMIT: '2' });

async function call(token, { env = ENV(), model = 'gemini-3.5-flash-lite', body = BODY, calls = [] } = {}) {
	const req = new Request(`https://relay.test/models/${model}:generateContent`, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) });
	const res = await handle(req, env, { fetchImpl: upstream(calls), now: NOW });
	return { status: res.status, body: await res.json(), calls };
}

test('relay: valid token from an allowlisted owner is forwarded with the relay key and a rebuilt body', async () => {
	const r = await call(await sign(claims()), { body: { ...BODY, tools: [{ googleSearch: {} }], safetySettings: [] } });
	assert.equal(r.status, 200);
	const up = r.calls.find((c) => c.url.startsWith('https://generativelanguage.googleapis.com/'));
	assert.equal(up.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
	assert.equal(up.init.headers['x-goog-api-key'], 'relay-test-key');
	assert.deepEqual(Object.keys(JSON.parse(up.init.body)), ['systemInstruction', 'contents', 'generationConfig']);
});

for (const [name, make, status, msg] of [
	['missing token', async () => '', 401, /id-token: write/],
	['forged signature', async () => sign(claims(), { key: other.privateKey }), 401, /bad token signature/],
	['alg none', async () => `${enc({ alg: 'none', kid: 'k1' })}.${enc(claims())}.`, 401, /RS256/],
	['HS256', async () => `${enc({ alg: 'HS256', kid: 'k1' })}.${enc(claims())}.c2ln`, 401, /RS256/],
	['unknown kid', async () => sign(claims(), { header: { alg: 'RS256', kid: 'nope' } }), 401, /unknown signing key/],
	['wrong audience', async () => sign(claims({ aud: 'sts.amazonaws.com' })), 401, /audience/],
	['wrong issuer', async () => sign(claims({ iss: 'https://evil.test' })), 401, /issuer/],
	['expired', async () => sign(claims({ exp: NOW - 120 })), 401, /expired/],
	['not yet valid', async () => sign(claims({ nbf: NOW + 600 })), 401, /not yet valid/],
	['owner not listed', async () => sign(claims({ repository_owner: 'stranger', repository_owner_id: '999' })), 403, /stranger is not on this relay's allowlist/],
	['renamed owner keeps a different id', async () => sign(claims({ repository_owner: 'friend', repository_owner_id: '4242' })), 403, /allowlist/],
	['private repository', async () => sign(claims({ repository_visibility: 'private' })), 403, /public repositories only/],
]) {
	test(`relay: rejects ${name}`, async () => {
		const r = await call(await make());
		assert.equal(r.status, status);
		assert.match(r.body.error.message, msg);
		assert.ok(!r.calls.some((c) => c.url.startsWith('https://generativelanguage')), 'never reaches Gemini');
	});
}

test('relay: model allowlist, body size and body shape', async () => {
	const t = await sign(claims());
	assert.equal((await call(t, { model: 'gemini-3-pro' })).status, 400);
	assert.equal((await call(t, { body: 'x'.repeat(1_000_001) })).status, 413);
	assert.equal((await call(t, { body: { contents: [] } })).status, 400);
	assert.equal((await call(t, { body: 'not json' })).status, 400);
	assert.throws(() => cleanBody({ ...BODY, generationConfig: {} }), /responseJsonSchema/);
});

test('relay: body cap counts bytes, and the reply is capped in tokens', async () => {
	const t = await sign(claims());
	assert.equal((await call(t, { body: '\u00e9'.repeat(600_000) })).status, 413); // 600k chars, 1.2 MB
	const r = await call(t);
	const up = r.calls.find((c) => c.url.startsWith('https://generativelanguage.googleapis.com/'));
	assert.ok(JSON.parse(up.init.body).generationConfig.maxOutputTokens > 0);
});

test('relay: fails closed when misconfigured, and a malformed model path is a 404', async () => {
	const t = await sign(claims());
	for (const env of [{ ...ENV(), USAGE: undefined }, { ...ENV(), DAILY_LIMIT: 'abc' }, { ...ENV(), DAILY_LIMIT: '0' }]) {
		const r = await call(t, { env });
		assert.equal(r.status, 503);
		assert.ok(!r.calls.some((c) => c.url.startsWith('https://generativelanguage')));
	}
	assert.equal((await call(t, { model: '%E0%A4%A' })).status, 404);
});

test('relay: repeated unknown kids refetch the signing keys at most once per cooldown', async () => {
	const calls = [];
	for (let i = 0; i < 20; i++) await call(await sign(claims(), { header: { alg: 'RS256', kid: `nope${i}` } }), { calls });
	assert.ok(calls.filter((c) => c.url.includes('/.well-known/jwks')).length <= 1, 'JWKS fetched at most once');
});

test('relay: private repositories pass when ALLOW_PRIVATE is true', async () => {
	assert.equal((await call(await sign(claims({ repository_visibility: 'private' })), { env: { ...ENV(), ALLOW_PRIVATE: 'true' } })).status, 200);
});

test('relay: daily limit per owner returns a non-retryable 429', async () => {
	const env = ENV();
	const t = await sign(claims());
	assert.equal((await call(t, { env })).status, 200);
	assert.equal((await call(t, { env })).status, 200);
	const r = await call(t, { env });
	assert.equal(r.status, 429);
	assert.match(r.body.error.message, /limit: 0/);
});

// Client side: the hosted provider.
const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));
const OIDC_ENV = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token?api-version=2.0', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-req-token' };

test('hosted provider: mints an OIDC token for the relay audience and sends it as Bearer', async () => {
	const saved = { ...process.env };
	Object.assign(process.env, OIDC_ENV);
	const calls = [];
	globalThis.fetch = async (url, init) => {
		calls.push({ url: String(url), init });
		if (String(url).startsWith('https://oidc.test/')) return Response.json({ value: 'jwt-from-github' });
		return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"ok","findings":[]}' }] } }] });
	};
	const write = process.stdout.write;
	process.stdout.write = () => true;
	try {
		const r = await generate([{ provider: 'hosted', model: 'gemini-3.5-flash-lite', baseUrl: 'https://relay.test' }], { system: 'S', user: 'U', schema: FINDINGS_SCHEMA, validate: parseReview });
		assert.equal(r.provider, 'hosted');
		await generate([{ provider: 'hosted', model: 'gemini-flash-latest' }], { system: 'S', user: 'U', schema: FINDINGS_SCHEMA, validate: parseReview });
	} finally {
		process.stdout.write = write;
		process.env = saved;
	}
	assert.equal(new URL(calls[0].url).searchParams.get('audience'), 'aninipot-relay');
	assert.equal(calls[0].init.headers.authorization, 'bearer runner-req-token');
	assert.equal(calls[1].url, 'https://relay.test/models/gemini-3.5-flash-lite:generateContent');
	assert.equal(calls[1].init.headers.authorization, 'Bearer jwt-from-github');
	assert.equal(calls[1].init.headers['x-goog-api-key'], undefined);
	assert.equal(calls[3].url, 'https://aninipot-relay.phlopentech.org/models/gemini-flash-latest:generateContent');
});

function actionEnv(extra) {
	return { INPUT_PROVIDER: 'hosted', 'INPUT_BASE-URL': 'https://relay.test', GITHUB_REPOSITORY: 'friend/app', ...extra };
}
async function runWith(env, pr) {
	const { writeFileSync, mkdtempSync } = await import('node:fs');
	const dir = mkdtempSync('/tmp/aninipot-test-');
	const path = `${dir}/event.json`;
	writeFileSync(path, JSON.stringify(pr ? { pull_request: pr } : {}));
	const out = [];
	const io = { mask() {}, redact: (s) => s, notice: (m) => out.push(['notice', m]), error: (m) => out.push(['error', m]), warning: (m) => out.push(['warning', m]), info() {}, setOutput() {}, summary() {} };
	const prev = process.exitCode;
	const r = await runAction({ env: { ...env, GITHUB_EVENT_PATH: path }, io }, { name: 'review', main: async () => ({ status: 'ran', outputs: {} }) });
	const code = process.exitCode;
	process.exitCode = prev;
	return { r, out, code };
}

test('hosted provider: fork pull request without an OIDC token is skipped', async () => {
	const { r, out } = await runWith(actionEnv({}), { head: { repo: { full_name: 'stranger/app' } } });
	assert.equal(r.status, 'skipped');
	assert.match(out[0][1], /OIDC token/);
});

test('hosted provider: same-repository run without id-token permission fails with the fix', async () => {
	const { r, out, code } = await runWith(actionEnv({}), { head: { repo: { full_name: 'friend/app' } } });
	assert.equal(r.status, 'failed');
	assert.equal(code, 1);
	assert.match(out[0][1], /id-token: write/);
});

test('hosted provider: with an OIDC token the action runs', async () => {
	const { r } = await runWith(actionEnv({ ...OIDC_ENV, 'INPUT_GITHUB-TOKEN': 't' }), { head: { repo: { full_name: 'friend/app' } } });
	assert.equal(r.status, 'ran');
});
