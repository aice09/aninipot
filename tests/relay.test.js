// Hosted relay (relay/worker.js) and the hosted provider client. Keys are generated per run; no network.
import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { _resetKeyRetry, cleanBody, handle, ISSUER, Quota, take } from '../relay/worker.js';
import { createHmac } from 'node:crypto';
import { passCall, passStore, verifySignature } from '../relay/pass.js';
import { avatar, avatarSvg, seedOf } from '../relay/avatar.js';
import { PARTS } from '../relay/avatar-parts.js';
import { calendar, dayKey } from '../relay/charts.js';
import css from '../relay/ui-css.js';
import appJs from '../relay/ui-js.js';
import { themeToggle } from '../relay/theme.js';
import { _resetTokenCache, keyId, keysConfig } from '../relay/keys.js';
import { cleanupKeys } from '../relay/worker.js';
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
const claims = (over = {}) => ({ iss: ISSUER, aud: 'https://relay.test', exp: NOW + 300, nbf: NOW - 10, repository: 'friend/app', repository_id: '500', repository_owner: 'friend', repository_owner_id: '42', repository_visibility: 'public', ...over });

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
// The subset of Durable Object storage the relay uses: get(key | keys), put(key, value | entries), deleteAll().
function storage() {
	const m = new Map();
	return {
		m,
		get: async (k) => (Array.isArray(k) ? new Map(k.filter((x) => m.has(x)).map((x) => [x, m.get(x)])) : m.get(k)),
		put: async (k, v) => (typeof k === 'string' ? void m.set(k, v) : Object.entries(k).forEach(([a, b]) => m.set(a, b))),
		deleteAll: async () => m.clear(),
		list: async ({ prefix = '' } = {}) => new Map([...m].filter(([k]) => k.startsWith(prefix))),
	};
}
// Like Durable Objects, each name gets its own instance and storage ("quota" counters, "passes").
function quotaNamespace() {
	const objs = new Map();
	const obj = (n) => objs.get(n) ?? objs.set(n, new Quota({ storage: storage() })).get(n);
	return { idFromName: (n) => n, get: (id) => ({ fetch: (url, init) => obj(id).fetch(new Request(url, init)) }) };
}
const ENV = () => ({ ALLOWED_OWNER_IDS: '7, 42', GEMINI_API_KEY: 'relay-test-key', QUOTA: quotaNamespace(), DAILY_LIMIT: '2' });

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
	for (const env of [{ ...ENV(), QUOTA: undefined }, { ...ENV(), DAILY_LIMIT: 'abc' }, { ...ENV(), DAILY_LIMIT: '0' }, { ...ENV(), REPO_LIMIT: '-1' }, { ...ENV(), GLOBAL_LIMIT: '1.5' }, { ...ENV(), PAID_GLOBAL_LIMIT: '0' }]) {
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

test('relay: open signup serves any public repository, but never a blocked owner or a private one', async () => {
	const open = { ...ENV(), SIGNUP: 'open', BLOCKED_OWNER_IDS: '13' };
	assert.equal((await call(await sign(claims({ repository_owner: 'stranger', repository_owner_id: '999', repository_id: '9' })), { env: open })).status, 200);
	const blocked = await call(await sign(claims({ repository_owner: 'spammer', repository_owner_id: '13' })), { env: open });
	assert.equal(blocked.status, 403);
	assert.match(blocked.body.error.message, /spammer is blocked/);
	assert.equal((await call(await sign(claims({ repository_visibility: 'private' })), { env: open })).status, 403);
	assert.equal((await call(await sign(claims({ repository_owner_id: '13' })), { env: { ...open, BLOCKED_OWNER_IDS: undefined } })).status, 200, 'blocklist unset: owner 13 is served');
	assert.equal((await call(await sign(claims({ repository_owner_id: '42' })), { env: { ...ENV(), BLOCKED_OWNER_IDS: '42' } })).status, 403, 'blocked even when allowlisted');
});

test('relay: per-repository, per-owner and relay-wide daily limits', async () => {
	const env = { ...ENV(), SIGNUP: 'open', REPO_LIMIT: '1', DAILY_LIMIT: '2', GLOBAL_LIMIT: '3' };
	const repo = (id, owner = '42') => sign(claims({ repository_id: id, repository_owner_id: owner, repository: `o${owner}/r${id}` }));
	assert.equal((await call(await repo('1'), { env })).status, 200);
	const r = await call(await repo('1'), { env });
	assert.equal(r.status, 429);
	assert.match(r.body.error.message, /o42\/r1; limit: 0/);
	assert.equal((await call(await repo('2'), { env })).status, 200);
	const o = await call(await repo('3'), { env });
	assert.equal(o.status, 429);
	assert.match(o.body.error.message, /friend; limit: 0/);
	assert.equal((await call(await repo('4', '77'), { env })).status, 200);
	const g = await call(await repo('5', '78'), { env });
	assert.equal(g.status, 429);
	assert.match(g.body.error.message, /for everyone; limit: 0/);
	assert.ok(!g.calls.some((c) => c.url.startsWith('https://generativelanguage')));
});

test('relay: a refused request counts against no limit, and counters reset each day', async () => {
	const st = storage();
	const checks = [{ name: 'relay', key: 'all', limit: 5 }, { name: 'repository', key: 'r:1', limit: 1 }];
	assert.equal(await take(st, '2027-01-01', checks), null);
	assert.equal(await take(st, '2027-01-01', checks), 'repository');
	assert.equal(st.m.get('all'), 1, 'the refused request did not count');
	assert.equal(await take(st, '2027-01-02', checks), null);
	assert.equal(st.m.get('all'), 1, 'new day starts from zero');
});

test('relay: a late request from the previous day does not reset the new day', async () => {
	const st = storage();
	const checks = [{ name: 'relay', key: 'all', limit: 5 }];
	await take(st, '2027-01-02', checks);
	await take(st, '2027-01-02', checks);
	assert.equal(await take(st, '2027-01-01', checks), null);
	assert.equal(st.m.get('all'), 3, 'the late request counted toward the new day');
	assert.equal(st.m.get('day'), '2027-01-02');
	await take(st, '2027-01-03', checks);
	assert.equal(st.m.get('all'), 1, 'a later day starts from zero');
	assert.equal(st.m.get('day'), '2027-01-03');
});

test('relay: a token without repository_id is refused', async () => {
	const r = await call(await sign(claims({ repository_id: undefined })));
	assert.equal(r.status, 401);
});

// Relay pass (relay/pass.js): PayMongo checkout, signed webhook, higher limits.
const WHSK = 'whsk_test_only';
const PASS_ENV = () => ({ ...ENV(), SIGNUP: 'allowlist', PAYMONGO_SECRET_KEY: 'sk_test_only', PAYMONGO_WEBHOOK_SECRET: WHSK, GEMINI_PAID_API_KEY: 'paid-key', GLOBAL_LIMIT: '1' });
const pmSig = (raw, { t = '1700000000', secret = WHSK, field = 'te' } = {}) => `t=${t},${field}=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')},${field === 'te' ? 'li' : 'te'}=`;
// Like the real event: the session's metadata, but no paid payment in it. The API has the payment.
const paidEvent = (over = {}) => ({ data: { id: 'evt_1', type: 'event', attributes: { type: 'checkout_session.payment.paid', livemode: false, data: { id: over.session ?? 'cs_1', attributes: { metadata: { app: 'aninipot', owner_id: '999', owner_login: 'stranger', ...over.meta }, payments: [] } }, ...over.attrs } } });
// PayMongo's API: GET /v1/checkout_sessions/<id>. `sessions` maps id -> { meta, amount, status } or an HTTP status number.
function paymongoApi(sessions = {}) {
	const calls = [];
	const fetchImpl = async (url, init) => {
		const m = String(url).match(/^https:\/\/api\.paymongo\.com\/v1\/checkout_sessions\/(cs_\w+)$/);
		if (!m) return upstream([])(url, init);
		calls.push({ id: m[1], auth: init?.headers?.authorization });
		const s = sessions[m[1]] ?? { meta: { app: 'aninipot', owner_id: '999', owner_login: 'stranger' }, amount: 14900, status: 'paid' };
		if (typeof s === 'number') return new Response('{}', { status: s });
		return Response.json({ data: { id: m[1], attributes: { metadata: s.meta, payments: [{ id: 'pay_1', attributes: { status: s.status, amount: s.amount, currency: s.currency ?? 'PHP' } }] } } });
	};
	return { fetchImpl, calls };
}
async function hook(env, event, sig, api = paymongoApi()) {
	const raw = JSON.stringify(event);
	const res = await handle(new Request('https://relay.test/paymongo/webhook', { method: 'POST', headers: { 'paymongo-signature': sig ?? pmSig(raw) }, body: raw }), env, { fetchImpl: api.fetchImpl, now: NOW });
	return { status: res.status, body: await res.json() };
}
const stranger = () => sign(claims({ repository_owner: 'stranger', repository_owner_id: '999', repository_id: '9', repository: 'stranger/app' }));

test('pass: signature uses t.body with the test or live field, chosen by our key', async () => {
	const raw = '{"a":1}';
	assert.ok(await verifySignature(pmSig(raw), raw, WHSK, false));
	assert.ok(await verifySignature(pmSig(raw, { field: 'li' }), raw, WHSK, true));
	assert.ok(!(await verifySignature(pmSig(raw), raw, WHSK, true)), 'test signature is not accepted in live mode');
	assert.ok(!(await verifySignature(pmSig(raw), '{"a":2}', WHSK, false)), 'tampered body');
	assert.ok(!(await verifySignature(pmSig(raw, { secret: 'other' }), raw, WHSK, false)), 'other secret');
	assert.ok(!(await verifySignature('te=abc', raw, WHSK, false)), 'no timestamp');
	assert.ok(!(await verifySignature(null, raw, WHSK, false)));
});

test('pass: a signed paid webhook grants the pass once; replays, other apps and wrong amounts grant nothing', async () => {
	const env = PASS_ENV();
	assert.equal((await call(await stranger(), { env })).status, 403, 'allowlist mode, no pass yet');
	assert.equal((await hook(env, paidEvent(), 't=1,te=00')).status, 401);
	assert.equal((await hook(env, paidEvent({ meta: { app: 'pinasbus' } }))).body.ignored, true);
	assert.equal((await hook(env, paidEvent({ session: 'cs_cheap' }), undefined, paymongoApi({ cs_cheap: { meta: { app: 'aninipot', owner_id: '999' }, amount: 100, status: 'paid' } }))).body.ignored, true, 'amount from the API is checked');
	assert.equal((await hook(env, paidEvent({ session: 'cs_unpaid' }), undefined, paymongoApi({ cs_unpaid: { meta: { app: 'aninipot', owner_id: '999' }, amount: 14900, status: 'pending' } }))).body.ignored, true, 'unpaid in the API');
	assert.equal((await hook(env, paidEvent({ session: 'cs_other' }), undefined, paymongoApi({ cs_other: { meta: { app: 'pinasbus', owner_id: '999' }, amount: 14900, status: 'paid' } }))).body.ignored, true, 'the API tag decides, not the event');
	assert.equal((await hook(env, paidEvent({ session: 'cs_down' }), undefined, paymongoApi({ cs_down: 500 }))).status, 502, 'API down: fail so PayMongo retries');
	assert.equal((await hook(env, paidEvent({ session: '../x' }))).body.ignored, true, 'session id must look like cs_…');
	assert.equal((await hook(env, paidEvent({ attrs: { livemode: true } }))).body.ignored, true);
	assert.equal((await hook(env, paidEvent({ attrs: { type: 'payment.paid' } }))).body.ignored, true);
	const api = paymongoApi();
	const first = await hook(env, paidEvent(), undefined, api);
	assert.equal(first.status, 200);
	assert.equal(api.calls[0].id, 'cs_1');
	assert.equal(api.calls[0].auth, `Basic ${btoa('sk_test_only:')}`);
	assert.equal(first.body.until, NOW + 30 * 86400);
	assert.equal((await hook(env, paidEvent())).body.until, NOW + 30 * 86400, 'redelivery does not add days');
	assert.equal((await hook(env, paidEvent({ session: 'cs_2' }))).body.until, NOW + 60 * 86400, 'a second pass adds up');
	const ok = await call(await stranger(), { env });
	assert.equal(ok.status, 200, 'pass holder is served even in allowlist mode');
	const up = ok.calls.find((c) => c.url.startsWith('https://generativelanguage'));
	assert.equal(up.init.headers['x-goog-api-key'], 'paid-key');
});

test('relay: the token audience is the relay origin; the legacy aninipot-relay value only when AUDIENCE lists it', async () => {
	assert.equal((await call(await sign(claims({ aud: 'https://relay.test' })))).status, 200, 'the relay origin');
	assert.equal((await call(await sign(claims({ aud: 'aninipot-relay' })), { env: { ...ENV(), AUDIENCE: 'aninipot-relay' } })).status, 200, 'legacy value listed in AUDIENCE');
	const legacy = await call(await sign(claims({ aud: 'aninipot-relay' })));
	assert.equal(legacy.status, 401, 'legacy value with AUDIENCE empty');
	assert.match(legacy.body.error.message, /wrong token audience/);
	assert.equal((await call(await sign(claims({ aud: 'aninipot-relay' })), { env: { ...ENV(), AUDIENCE: 'other.example' } })).status, 401, 'legacy value, AUDIENCE lists something else');
	assert.equal((await call(await sign(claims({ aud: 'https://other.test' })), { env: { ...ENV(), AUDIENCE: 'aninipot-relay' } })).status, 401, 'a token minted for another origin');
});

test('usage: tokens come from the reply; a failed call still counts as a request with 0 tokens; the client gets the reply unchanged', async () => {
	const env = { ...PASS_ENV(), PAID_DAILY_LIMIT: '5', PAID_REPO_LIMIT: '5', GLOBAL_LIMIT: '10' };
	const api = paymongoApi({ cs_1: { meta: { app: 'aninipot', owner_id: '42', owner_login: 'friend' }, amount: 14900, status: 'paid' } });
	await hook(env, paidEvent({ meta: { owner_id: '42', owner_login: 'friend' } }), undefined, api);
	const ok = JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"summary":"ok","findings":[]}' }] } }], usageMetadata: { totalTokenCount: 1234 } });
	const failed = JSON.stringify({ error: { message: 'quota exhausted' } });
	const replies = [new Response(ok, { status: 200 }), new Response(failed, { status: 429 })];
	const fetchImpl = async (url, init) => (String(url).startsWith('https://generativelanguage.googleapis.com/') ? replies.shift() : upstream([])(url, init));
	const token = await sign(claims());
	const run = () => handle(new Request('https://relay.test/models/gemini-3.5-flash-lite:generateContent', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(BODY) }), env, { fetchImpl, now: NOW });
	const first = await run();
	assert.equal(first.status, 200);
	assert.equal(await first.text(), ok);
	const second = await run();
	assert.equal(second.status, 429);
	assert.equal(await second.text(), failed);
	const u = await passCall(env, 'usage', { owner: '42', now: NOW });
	const today = new Date(NOW * 1000).toISOString().slice(0, 10);
	assert.equal(u.today, 2, 'the failed call counts as a request');
	assert.equal(u.todayTokens, 1234);
	assert.deepEqual(u.days[today], { r: 2, t: 1234 });
	assert.equal(u.repos['500'].tk, 1234);
	assert.equal(u.repos['500'].n, 2);
});

test('usage: history keeps requests and tokens per day, and tokens per repository', async () => {
	const st = storage();
	const isoDay = (t) => new Date(t * 1000).toISOString().slice(0, 10);
	await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'o/a', public: true, now: NOW, tokens: 100 });
	await passStore(st, 'use', { owner: '999', repoId: '8', repo: 'o/b', public: true, now: NOW, tokens: 50 });
	await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'o/a', public: true, now: NOW + 86400, tokens: 7 });
	const u = await passStore(st, 'usage', { owner: '999', now: NOW + 86400 });
	assert.deepEqual(u.days[isoDay(NOW)], { r: 2, t: 150 });
	assert.deepEqual(u.days[isoDay(NOW + 86400)], { r: 1, t: 7 });
	assert.equal(u.todayTokens, 7);
	assert.equal(u.repos['9'].tk, 107);
	assert.equal(u.repos['8'].tk, 50);
	assert.equal(u.repos['9'].n, 2);
});

test('usage: the history keeps the last 400 days and drops older ones', async () => {
	const st = storage();
	const isoDay = (t) => new Date(t * 1000).toISOString().slice(0, 10);
	for (let i = 0; i < 402; i++) await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'o/r', public: true, now: NOW + i * 86400, tokens: 1 });
	const keys = Object.keys((await passStore(st, 'usage', { owner: '999', now: NOW })).days).sort();
	assert.equal(keys.length, 400);
	assert.equal(keys[0], isoDay(NOW + 2 * 86400));
	assert.equal(keys.at(-1), isoDay(NOW + 401 * 86400));
});

test('pass: holders skip the shared limit and get their own higher counters', async () => {
	const env = { ...PASS_ENV(), PAID_DAILY_LIMIT: '2', PAID_REPO_LIMIT: '5' };
	await hook(env, paidEvent());
	assert.equal((await call(await sign(claims()), { env })).status, 200, 'free user uses the shared limit of 1');
	assert.equal((await call(await sign(claims({ repository_id: '501' })), { env })).status, 429, 'shared limit is full');
	assert.equal((await call(await stranger(), { env })).status, 200);
	assert.equal((await call(await stranger(), { env })).status, 200);
	const r = await call(await stranger(), { env });
	assert.equal(r.status, 429);
	assert.match(r.body.error.message, /stranger; limit: 0/);
	assert.doesNotMatch(r.body.error.message, /\/pass/, 'no upsell to a pass holder');
});

const DASH_ENV = () => ({ ...PASS_ENV(), ALLOW_PRIVATE: 'true', GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csecret', SESSION_SECRET: 'x'.repeat(40) });
// GitHub's OAuth and API, as the dashboard sees them: user stranger (999), admin of org acme (4242), member of org other (77).
async function githubOAuth(url, init) {
	const u = String(url);
	if (u === 'https://github.com/login/oauth/access_token') return Response.json(JSON.parse(init.body).code === 'good' ? { access_token: 'gho_t' } : { error: 'bad_verification_code' });
	if (u === 'https://api.github.com/user') return Response.json({ id: 999, login: 'stranger' });
	if (u.startsWith('https://api.github.com/user/memberships/orgs')) return Response.json([{ role: 'admin', organization: { id: 4242, login: 'acme' } }, { role: 'member', organization: { id: 77, login: 'other' } }, ...Array.from({ length: 30 }, (_, k) => ({ role: 'admin', organization: { id: 5000 + k, login: `org${k}` } }))]);
	if (u === 'https://api.github.com/users/stranger') return Response.json({ id: 999, login: 'stranger' });
	throw new Error(`unexpected ${u}`);
}
const dash = (env, path, init = {}) => handle(new Request(`https://relay.test${path}`, init), env, { fetchImpl: githubOAuth, now: NOW });
async function signIn(env) {
	const login = await dash(env, '/login');
	assert.equal(login.status, 303);
	const to = new URL(login.headers.get('location'));
	assert.equal(to.origin + to.pathname, 'https://github.com/login/oauth/authorize');
	assert.equal(to.searchParams.get('redirect_uri'), 'https://relay.test/auth/callback');
	const state = to.searchParams.get('state');
	assert.match(login.headers.get('set-cookie'), /^__Host-aninipot-state=.*Secure; HttpOnly; SameSite=Lax/);
	const cookie = `__Host-aninipot-state=${state}`;
	assert.equal((await dash(env, `/auth/callback?code=good&state=wrong`, { headers: { cookie } })).status, 400, 'state must match');
	assert.equal((await dash(env, `/auth/callback?code=bad&state=${state}`, { headers: { cookie } })).status, 502);
	const cb = await dash(env, `/auth/callback?code=good&state=${state}`, { headers: { cookie } });
	assert.equal(cb.status, 303);
	return cb.headers.get('set-cookie').match(/__Host-aninipot=([^;]+)/)[0];
}

test('dashboard: off without sign-in secrets; signed out it offers GitHub sign-in', async () => {
	assert.equal((await dash(PASS_ENV(), '/dashboard')).status, 503);
	assert.equal((await dash({ ...DASH_ENV(), SESSION_SECRET: 'short' }, '/dashboard')).status, 503);
	const out = await dash(DASH_ENV(), '/dashboard');
	assert.equal(out.status, 200);
	assert.match(await out.text(), /href="\/login"/);
	assert.equal((await dash(DASH_ENV(), '/dashboard/repo', { method: 'POST', headers: { origin: 'https://relay.test' } })).status, 401);
});

test('dashboard: shows the user and the orgs they administer, with pass, use today and every connected repository', async () => {
	const env = DASH_ENV();
	await hook(env, paidEvent());
	await call(await stranger(), { env });
	await call(await stranger(), { env });
	await call(await sign(claims({ repository_owner: 'stranger', repository_owner_id: '999', repository_id: '10', repository: 'stranger/secret', repository_visibility: 'private' })), { env });
	const cookie = await signIn(env);
	const html = await (await dash(env, '/dashboard', { headers: { cookie } })).text();
	// The selected account (the signed-in user by default) shows its pass, usage and repositories.
	assert.match(html, /<h2[^>]*>stranger<\/h2>[\s\S]*Pass active until/);
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums">3 of 300<\/p><p class="text-xs[^"]*">297 left/, 'requests today KPI');
	assert.match(html, /<td>stranger\/app<\/td><td><span[^>]*>Connected<\/span><\/td><td>2 \/ 100<\/td><td>2<\/td>/);
	assert.match(html, /stranger\/secret \(private\)/, 'signed in, private repositories are named');
	assert.match(html, /aria-current="page"[^>]*>[\s\S]*?stranger/, 'the selected account is marked in the sidebar');
	// The sidebar lists every account the session holds (at most 20) and only for this session.
	// The desktop sidebar only: the mobile sheet repeats the same list further down the page.
	const sidebar = html.slice(html.indexOf('aria-label="Accounts"'), html.indexOf('</aside>'));
	assert.match(sidebar, />acme</);
	assert.doesNotMatch(sidebar, />other</, 'only organizations the user administers');
	assert.match(sidebar, />org17</);
	assert.doesNotMatch(sidebar, />org18</);
	assert.equal((sidebar.match(/data-slot="sidebar-menu-button" class="flex w-full/g) ?? []).length, 20, 'at most 20 accounts');
	assert.doesNotMatch(html, /paid-key|gho_t/);
	// Another account in the session is shown when selected.
	const acme = await (await dash(env, '/dashboard?account=4242', { headers: { cookie } })).text();
	assert.match(acme, /<h2[^>]*>acme<\/h2>[\s\S]*No active pass[\s\S]*Subscribe: ₱149\.00/);
	assert.match(acme, /aria-current="page"[^>]*href="\/dashboard\?account=4242"|href="\/dashboard\?account=4242"[^>]*aria-current="page"/);
	assert.doesNotMatch(acme, /stranger\/app/, 'only the selected account\'s repositories');
	// Tampered or expired sessions are signed out.
	const forged = cookie.replace(/=(\w)/, (m, c) => `=${c === 'A' ? 'B' : 'A'}`);
	assert.match(await (await dash(env, '/dashboard', { headers: { cookie: forged } })).text(), /href="\/login"/);
	const later = await handle(new Request('https://relay.test/dashboard', { headers: { cookie } }), env, { fetchImpl: githubOAuth, now: NOW + 3 * 3600 });
	assert.match(await later.text(), /href="\/login"/);
	// The public status page gives the end date only.
	const pub = await (await dash(env, '/pass/status?account=stranger')).text();
	assert.match(pub, /has a pass until/);
	assert.doesNotMatch(pub, /stranger\/app|Used today/);
	assert.match(pub, /href="\/dashboard"/);
	assert.doesNotMatch(await (await dash(PASS_ENV(), '/pass/status?account=stranger')).text(), /href="\/dashboard"/, 'no link to a dashboard that cannot sign in');
});

test('dashboard: an active pass offers "Add 30 days", and the button posts to /pass', async () => {
	const env = DASH_ENV();
	await hook(env, paidEvent());
	const html = await (await dash(env, '/dashboard', { headers: { cookie: await signIn(env) } })).text();
	assert.match(html, /<form method="post" action="\/pass">[\s\S]*?<button[^>]*>Add 30 days: ₱149\.00<\/button>/);
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums">0 of 300<\/p>/, 'the requests KPI shows the pass limit');
});

const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self' https://*.paymongo.com; frame-ancestors 'none'; base-uri 'none'";
test('pages: the exact CSP and nosniff headers, no script element and no inline event handler', async () => {
	const env = DASH_ENV();
	await hook(env, paidEvent());
	const cookie = await signIn(env);
	const seeded = usageEnv(SEEDED_USAGE);
	const pages = [await dash(PASS_ENV(), '/pass'), await dash(PASS_ENV(), '/pass/status?account=stranger'), await dash(DASH_ENV(), '/dashboard'), await dash(env, '/dashboard', { headers: { cookie } }), await dash(env, '/dashboard?account=4242', { headers: { cookie } }), await dash(seeded, '/dashboard', { headers: { cookie: await signIn(seeded) } }), await dash(PASS_ENV(), '/pass', { headers: { cookie: 'theme=dark' } })];
	for (const res of pages) {
		assert.equal(res.status, 200);
		assert.equal(res.headers.get('content-security-policy'), CSP);
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(res.headers.get('cache-control'), 'no-store');
		const html = await res.text();
		// Only the app pages load the page script, and only as the one external module: no inline script.
		const opens = (html.match(/<script\b/gi) ?? []).length;
		assert.ok(opens <= 1, 'at most one script');
		if (opens) assert.ok(html.includes('<script type="module" src="/assets/app.js"></script>'), 'only the page script, no inline script');
		assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
		assert.match(html, /<style>/, 'styles come from the inline stylesheet');
	}
});

test('pages: every class the pages use has a rule in the compiled stylesheet', async () => {
	const env = DASH_ENV();
	await hook(env, paidEvent());
	const cookie = await signIn(env);
	const seeded = usageEnv(SEEDED_USAGE);
	const responses = [await dash(PASS_ENV(), '/pass'), await dash(PASS_ENV(), '/pass/status?account=stranger'), await dash(DASH_ENV(), '/dashboard'), await dash(env, '/dashboard', { headers: { cookie } }), await dash(env, '/dashboard?account=4242', { headers: { cookie } }), await dash(seeded, '/dashboard', { headers: { cookie: await signIn(seeded) } }), await dash(env, '/dashboard/pass', { headers: { cookie } }), await dash(env, '/dashboard?notice=theme-dark', { headers: { cookie } })];
	const html = (await Promise.all(responses.map((r) => r.text()))).join('\n');
	const sheet = css.replace(/\\/g, ''); // escaped selectors: .hover\:bg-muted -> .hover:bg-muted
	const classes = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
	assert.ok(classes.size > 20, 'pages use classes');
	for (const c of classes) {
		const selector = new RegExp(`\\.${c.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')}(?![\\w-])`);
		assert.match(sheet, selector, `no rule for class ${c}`);
	}
});

test('dashboard: a disconnected repository runs on the free limits until reconnected; only own accounts, only from this site', async () => {
	const env = { ...DASH_ENV(), SIGNUP: 'open' }; // GLOBAL_LIMIT 1: the free path is full after one request
	await hook(env, paidEvent());
	assert.equal((await call(await stranger(), { env })).status, 200);
	const cookie = await signIn(env);
	const post = (fields, origin = 'https://relay.test') => dash(env, '/dashboard/repo', { method: 'POST', headers: { cookie, ...(origin ? { origin } : {}) }, body: new URLSearchParams(fields) });
	assert.equal((await post({ account: '999', repo: '9', action: 'disconnect' }, 'https://evil.test')).status, 403);
	assert.equal((await post({ account: '999', repo: '9', action: 'disconnect' }, null)).status, 403);
	assert.equal((await post({ account: '42', repo: '500', action: 'disconnect' })).status, 403, 'not their account');
	assert.equal((await post({ account: '999', repo: '9', action: 'disconnect' })).status, 303);
	assert.match(await (await dash(env, '/dashboard', { headers: { cookie } })).text(), /<td>stranger\/app<\/td><td><span[^>]*>Disconnected<\/span><\/td>[\s\S]*Reconnect/);
	assert.equal((await call(await stranger(), { env })).status, 200, 'free path: first request of the day');
	assert.equal((await call(await stranger(), { env })).status, 429, 'free relay-wide limit, no pass');
	assert.equal((await post({ account: '999', repo: '9', action: 'connect' })).status, 303);
	assert.equal((await call(await stranger(), { env })).status, 200, 'pass applies again');
});

test('pass: an expired pass falls back to the free limits, and free 429s point to /pass', async () => {
	const st = storage();
	await passStore(st, 'add', { owner: '1', login: 'a', session: 's', days: 30, now: 0 });
	assert.equal((await passStore(st, 'get', { owner: '1' })).until, 30 * 86400);
	assert.equal((await passStore(st, 'add', { owner: '1', login: 'a', session: 't', days: 30, now: 100 * 86400 })).until, 130 * 86400, 'renewing after expiry starts from now');
	const env = { ...PASS_ENV(), SIGNUP: 'open' };
	await call(await sign(claims()), { env });
	const r = await call(await sign(claims({ repository_id: '502' })), { env });
	assert.equal(r.status, 429);
	assert.match(r.body.error.message, /limit: 0.*https:\/\/relay\.test\/pass/);
});

test('pass: the form starts a tagged PayMongo checkout for the GitHub account', async () => {
	const env = PASS_ENV();
	const calls = [];
	const fetchImpl = async (url, init) => {
		calls.push({ url: String(url), init });
		if (String(url) === 'https://api.github.com/users/octo') return Response.json({ id: 583231, login: 'Octo' });
		if (String(url).startsWith('https://api.github.com/users/')) return new Response('{}', { status: 404 });
		if (String(url) === 'https://api.paymongo.com/v1/checkout_sessions') return Response.json({ data: { id: 'cs_9', attributes: { checkout_url: 'https://checkout.paymongo.com/cs_9' } } });
		throw new Error(`unexpected ${url}`);
	};
	const post = (account) => handle(new Request('https://relay.test/pass', { method: 'POST', body: new URLSearchParams({ account }) }), env, { fetchImpl, now: NOW });
	const page = await (await handle(new Request('https://relay.test/pass'), env, { fetchImpl, now: NOW })).text();
	assert.match(page, /₱149\.00 for 30 days/);
	assert.match(page, /Test mode/);
	const res = await post('octo');
	assert.equal(res.status, 303);
	assert.equal(res.headers.get('location'), 'https://checkout.paymongo.com/cs_9');
	const pm = calls.find((c) => c.url.includes('paymongo'));
	assert.equal(pm.init.headers.authorization, `Basic ${btoa('sk_test_only:')}`);
	const a = JSON.parse(pm.init.body).data.attributes;
	assert.deepEqual(a.metadata, { app: 'aninipot', owner_id: '583231', owner_login: 'Octo' });
	assert.equal(a.line_items[0].amount, 14900);
	assert.equal(a.line_items[0].currency, 'PHP');
	const bad = await post('<script>');
	assert.equal(bad.status, 400);
	assert.doesNotMatch(await bad.text(), /<script/i, 'the rejected input is escaped');
	assert.equal((await post('nobody-here')).status, 404);
	const xss = await (await handle(new Request('https://relay.test/pass/status?account=%3Cb%3E'), env, { fetchImpl, now: NOW })).text();
	assert.ok(!xss.includes('<b>'), 'account is escaped');
});

test('pass: when the GitHub API refuses, the account ID comes from the profile picture redirect', async () => {
	const env = PASS_ENV();
	const fetchImpl = async (url) => {
		const u = String(url);
		if (u.startsWith('https://api.github.com/')) return new Response('rate limited', { status: 403 });
		if (u === 'https://github.com/acme.png') return new Response(null, { status: 302, headers: { location: 'https://avatars.githubusercontent.com/u/4242?v=4' } });
		if (u === 'https://github.com/evil.png') return new Response(null, { status: 302, headers: { location: 'https://evil.test/u/1' } });
		if (u.endsWith('.png')) return new Response(null, { status: 404 });
		if (u === 'https://api.paymongo.com/v1/checkout_sessions') return Response.json({ data: { attributes: { checkout_url: 'https://checkout.paymongo.com/x' } } });
		throw new Error(`unexpected ${u}`);
	};
	const post = (account) => handle(new Request('https://relay.test/pass', { method: 'POST', body: new URLSearchParams({ account }) }), env, { fetchImpl, now: NOW });
	assert.equal((await post('acme')).status, 303);
	assert.equal((await post('ghost')).status, 404);
	assert.equal((await post('evil')).status, 502, 'only an avatars.githubusercontent.com redirect counts');
	await hook(env, paidEvent({ session: 'cs_acme' }), undefined, paymongoApi({ cs_acme: { meta: { app: 'aninipot', owner_id: '4242', owner_login: 'acme' }, amount: 14900, status: 'paid' } }));
	assert.match(await (await handle(new Request('https://relay.test/pass/status?account=acme'), env, { fetchImpl, now: NOW })).text(), /acme<\/strong> has a pass until/);
});

test('pass: without PayMongo secrets the pages say so and reviews are unaffected', async () => {
	const res = await handle(new Request('https://relay.test/pass'), ENV(), { fetchImpl: upstream([]), now: NOW });
	assert.equal(res.status, 503);
	assert.equal((await call(await sign(claims()))).status, 200);
});

// Per-account Gemini keys (relay/keys.js) against a fake Google API Keys API.
async function fakeGoogle({ create = 200 } = {}) {
	const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
	const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
	const sa = { client_email: 'keys@proj.iam.gserviceaccount.com', private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n` };
	const calls = [];
	const keys = new Map();
	const base = 'https://apikeys.googleapis.com/v2/projects/proj/locations/global/keys';
	const fetchImpl = async (url, init = {}) => {
		const u = String(url);
		if (u === 'https://oauth2.googleapis.com/token') {
			const jwt = new URLSearchParams(init.body.toString()).get('assertion').split('.');
			const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, Buffer.from(jwt[2], 'base64url'), new TextEncoder().encode(`${jwt[0]}.${jwt[1]}`));
			const c = JSON.parse(Buffer.from(jwt[1], 'base64url'));
			calls.push(['token', ok, c.iss, c.aud, c.scope]);
			return ok ? Response.json({ access_token: 'ya29.test', expires_in: 3600 }) : new Response('{}', { status: 400 });
		}
		if (!u.startsWith('https://apikeys.googleapis.com/')) return upstream([])(url, init);
		assert.equal(init.headers.authorization, 'Bearer ya29.test');
		const method = init.method ?? 'GET';
		calls.push([method, u.replace('https://apikeys.googleapis.com/v2/', '')]);
		if (method === 'POST' && u.startsWith(`${base}?keyId=`)) {
			const id = new URL(u).searchParams.get('keyId');
			if (create !== 200) return new Response(JSON.stringify({ error: { message: 'nope' } }), { status: create });
			assert.deepEqual(JSON.parse(init.body).restrictions, { apiTargets: [{ service: 'generativelanguage.googleapis.com' }] });
			keys.set(id, `own-${id}`);
			return Response.json({ name: 'operations/op1', done: false });
		}
		if (u.endsWith(':undelete')) {
			const id = u.slice(base.length + 1, -':undelete'.length);
			keys.set(id, `own-${id}`);
			return Response.json({ name: 'operations/op2', done: true });
		}
		if (u.endsWith('/operations/op1')) return Response.json({ name: 'operations/op1', done: true });
		if (u.endsWith('/keyString')) {
			const id = u.slice(base.length + 1, -'/keyString'.length);
			return keys.has(id) ? Response.json({ keyString: keys.get(id) }) : new Response('{}', { status: 404 });
		}
		if (method === 'DELETE') return keys.delete(u.slice(base.length + 1)) ? Response.json({ name: 'operations/del', done: true }) : new Response('{}', { status: 404 });
		throw new Error(`unexpected ${method} ${u}`);
	};
	return { sa, calls, keys, fetchImpl };
}
const KEYS_ENV = (g) => ({ ...PASS_ENV(), GCP_PROJECT: 'proj', GCP_SERVICE_ACCOUNT: JSON.stringify(g.sa) });
async function review(env, g, t, now = NOW) {
	const res = await handle(new Request(`https://relay.test/models/gemini-3.5-flash-lite:generateContent`, { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: JSON.stringify(BODY) }), env, { fetchImpl: g.fetchImpl, now });
	return res.status;
}

test('keys: a pass holder gets its own key on the first review, then reuses it', async () => {
	_resetTokenCache();
	_resetKeyRetry();
	const g = await fakeGoogle();
	const env = KEYS_ENV(g);
	await hook(env, paidEvent());
	const sent = [];
	const inner = g.fetchImpl;
	g.fetchImpl = async (url, init) => {
		if (String(url).startsWith('https://generativelanguage')) sent.push(init.headers['x-goog-api-key']);
		return inner(url, init);
	};
	assert.equal(await review(env, g, await stranger()), 200);
	assert.equal(sent[0], `own-${keyId('999')}`);
	const tok = g.calls.find((c) => c[0] === 'token');
	assert.deepEqual(tok, ['token', true, 'keys@proj.iam.gserviceaccount.com', 'https://oauth2.googleapis.com/token', 'https://www.googleapis.com/auth/cloud-platform']);
	const before = g.calls.length;
	assert.equal(await review(env, g, await stranger()), 200);
	assert.equal(sent[1], `own-${keyId('999')}`);
	assert.equal(g.calls.length, before, 'second review makes no Google calls');
	await hook(env, paidEvent({ session: 'cs_renew' }));
	assert.equal(await review(env, g, await stranger()), 200);
	assert.equal(g.calls.length, before, 'buying another pass keeps the stored key');
	assert.equal(await review(env, g, await sign(claims())), 200);
	assert.equal(sent.at(-1), 'relay-test-key', 'a free user stays on the relay key');
});

test('keys: if Google refuses, the review still runs on the paid project key', async () => {
	_resetTokenCache();
	_resetKeyRetry();
	const g = await fakeGoogle({ create: 403 });
	const env = KEYS_ENV(g);
	await hook(env, paidEvent());
	const sent = [];
	const inner = g.fetchImpl;
	g.fetchImpl = async (url, init) => {
		if (String(url).startsWith('https://generativelanguage')) sent.push(init.headers['x-goog-api-key']);
		return inner(url, init);
	};
	assert.equal(await review(env, g, await stranger()), 200);
	assert.equal(sent[0], 'paid-key');
	assert.equal(keysConfig({ GCP_PROJECT: 'p', GCP_SERVICE_ACCOUNT: 'not json' }), null);
});

test('keys: the cron deletes keys of ended passes only, and a returning buyer gets the key undeleted', async () => {
	_resetTokenCache();
	_resetKeyRetry();
	const g = await fakeGoogle();
	const env = KEYS_ENV(g);
	await hook(env, paidEvent());
	assert.equal(await review(env, g, await stranger()), 200);
	assert.deepEqual(await cleanupKeys(env, { fetchImpl: g.fetchImpl, now: NOW }), [], 'pass still active');
	assert.deepEqual(await cleanupKeys(env, { fetchImpl: g.fetchImpl, now: NOW + 31 * 86400 }), ['999']);
	assert.ok(!g.keys.has(keyId('999')));
	assert.deepEqual(await cleanupKeys(env, { fetchImpl: g.fetchImpl, now: NOW + 32 * 86400 }), [], 'nothing left to delete');
	// Bought again: the fixed keyId already exists (deleted keys are kept 30 days), so it is undeleted.
	const g2 = await fakeGoogle({ create: 409 });
	g2.keys.set(keyId('999'), 'ignored');
	g2.keys.delete(keyId('999'));
	const env2 = { ...env, GCP_SERVICE_ACCOUNT: JSON.stringify(g2.sa) };
	_resetTokenCache();
	await hook(env2, paidEvent({ session: 'cs_again' }));
	const sent = [];
	const inner = g2.fetchImpl;
	g2.fetchImpl = async (url, init) => {
		if (String(url).startsWith('https://generativelanguage')) sent.push(init.headers['x-goog-api-key']);
		return inner(url, init);
	};
	assert.equal(await review(env2, g2, await stranger()), 200);
	assert.ok(g2.calls.some((c) => String(c[1]).endsWith(':undelete')));
	assert.equal(sent[0], `own-${keyId('999')}`);
});

test('dashboard: a repository or action that is not a numeric ID or a known verb is a 400; the dashboard still renders', async () => {
	const env = { ...DASH_ENV(), SIGNUP: 'open' };
	await hook(env, paidEvent());
	await call(await stranger(), { env });
	const cookie = await signIn(env);
	const post = (fields) => dash(env, '/dashboard/repo', { method: 'POST', headers: { cookie, origin: 'https://relay.test' }, body: new URLSearchParams(fields) });
	for (const repo of ['constructor', '__proto__', '9x', '']) assert.equal((await post({ account: '999', repo, action: 'disconnect' })).status, 400, repo);
	assert.equal((await post({ account: '999', repo: '9', action: 'delete' })).status, 400);
	assert.equal((await post({ account: '999', repo: '9', action: 'disconnect' })).status, 303);
	assert.match(await (await dash(env, '/dashboard', { headers: { cookie } })).text(), /<td>stranger\/app<\/td><td><span[^>]*>Disconnected<\/span><\/td>/);
});

test('pass: connect and get only see repositories the owner has used; a prototype name is refused and stores nothing', async () => {
	const st = storage();
	await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'stranger/app', public: true, now: NOW });
	const before = JSON.stringify([...st.m]);
	assert.deepEqual(await passStore(st, 'connect', { owner: '999', repoId: 'constructor', off: true }), { ok: false });
	assert.deepEqual(await passStore(st, 'connect', { owner: '999', repoId: '__proto__', off: true }), { ok: false });
	assert.equal(JSON.stringify([...st.m]), before, 'nothing stored');
	assert.equal((await passStore(st, 'get', { owner: '999', repo: 'constructor' })).off, false);
});

test('pass: a disconnect request is refused for an owner with no usage record', async () => {
	assert.deepEqual(await passStore(storage(), 'connect', { owner: '999', repoId: '9', off: true }), { ok: false });
});

test('pass: POST /pass and GET /pass/status are limited per client address when the binding is present', async () => {
	const env = { ...PASS_ENV(), PASS_RATE: { limit: async ({ key }) => ({ success: key !== '203.0.113.9' }) } };
	const fetchImpl = async (url) => {
		if (String(url) === 'https://api.github.com/users/octo') return Response.json({ id: 583231, login: 'octo' });
		throw new Error(`unexpected ${url}`);
	};
	const from = (ip) => ({ 'cf-connecting-ip': ip });
	const blocked = await handle(new Request('https://relay.test/pass/status?account=octo', { headers: from('203.0.113.9') }), env, { fetchImpl, now: NOW });
	assert.equal(blocked.status, 429);
	assert.match(await blocked.text(), /Too many requests, try again in a minute\./);
	const post = await handle(new Request('https://relay.test/pass', { method: 'POST', headers: from('203.0.113.9'), body: new URLSearchParams({ account: 'octo' }) }), env, { fetchImpl, now: NOW });
	assert.equal(post.status, 429);
	const ok = await handle(new Request('https://relay.test/pass/status?account=octo', { headers: from('198.51.100.1') }), env, { fetchImpl, now: NOW });
	assert.equal(ok.status, 200);
	assert.equal((await handle(new Request('https://relay.test/pass'), env, { fetchImpl, now: NOW })).status, 200, 'the form is not limited');
});

test('pass: GitHub account lookups are cached for ten minutes, misses included', async () => {
	const store = new Map();
	globalThis.caches = { default: { match: async (req) => store.get(req.url)?.clone(), put: async (req, res) => void store.set(req.url, res.clone()) } };
	try {
		const env = PASS_ENV();
		const lookups = [];
		const fetchImpl = async (url) => {
			const u = String(url);
			if (u === 'https://api.github.com/users/acme') return (lookups.push(u), Response.json({ id: 4242, login: 'acme' }));
			if (u === 'https://api.github.com/users/ghost') return (lookups.push(u), new Response('{}', { status: 404 }));
			if (u === 'https://api.paymongo.com/v1/checkout_sessions') return Response.json({ data: { attributes: { checkout_url: 'https://checkout.paymongo.com/x' } } });
			throw new Error(`unexpected ${u}`);
		};
		const post = (account) => handle(new Request('https://relay.test/pass', { method: 'POST', body: new URLSearchParams({ account }) }), env, { fetchImpl, now: NOW });
		assert.equal((await post('acme')).status, 303);
		assert.equal((await post('acme')).status, 303);
		assert.equal((await post('ghost')).status, 404);
		assert.equal((await post('ghost')).status, 404);
		assert.deepEqual(lookups, ['https://api.github.com/users/acme', 'https://api.github.com/users/ghost'], 'one GitHub call per name');
		const entry = store.get('https://relay.test/github-id/acme');
		assert.equal(entry.headers.get('cache-control'), 'max-age=600');
		assert.equal(store.has('https://relay.test/github-id/ghost'), true, 'a 404 is cached too');
	} finally {
		delete globalThis.caches;
	}
});

test('pass: a payment in another currency grants nothing', async () => {
	const env = PASS_ENV();
	const usd = await hook(env, paidEvent({ session: 'cs_usd' }), undefined, paymongoApi({ cs_usd: { meta: { app: 'aninipot', owner_id: '999', owner_login: 'stranger' }, amount: 14900, status: 'paid', currency: 'USD' } }));
	assert.equal(usd.status, 200);
	assert.equal(usd.body.ignored, true);
	assert.equal((await call(await stranger(), { env })).status, 403, 'no pass granted');
});

test('pass: PAID_GLOBAL_LIMIT caps pass traffic relay-wide, apart from the owner and repository counters', async () => {
	const env = { ...PASS_ENV(), PAID_GLOBAL_LIMIT: '1' };
	await hook(env, paidEvent());
	assert.equal((await call(await stranger(), { env })).status, 200);
	const r = await call(await stranger(), { env });
	assert.equal(r.status, 429);
	assert.match(r.body.error.message, /the relay has reached its daily limit for passes; limit: 0 until tomorrow \(UTC\)/);
	assert.ok(!r.calls.some((c) => c.url.startsWith('https://generativelanguage')));
});

test('keys: after Google refuses, the owner is not asked again for ten minutes', async () => {
	_resetTokenCache();
	_resetKeyRetry();
	const g = await fakeGoogle({ create: 403 });
	const env = KEYS_ENV(g);
	await hook(env, paidEvent());
	assert.equal(await review(env, g, await stranger()), 200);
	assert.equal(g.calls.filter((c) => c[0] === 'POST').length, 1);
	const before = g.calls.length;
	assert.equal(await review(env, g, await stranger()), 200);
	assert.equal(g.calls.length, before, 'no Google call within ten minutes');
	const later = await sign(claims({ repository_owner: 'stranger', repository_owner_id: '999', repository_id: '9', repository: 'stranger/app', exp: NOW + 1000 }));
	assert.equal(await review(env, g, later, NOW + 601), 200);
	assert.ok(g.calls.length > before, 'asked again after ten minutes');
	_resetKeyRetry();
});

test('dashboard: the session cookie is Secure, HttpOnly and SameSite=Lax; sign-out clears it', async () => {
	const env = DASH_ENV();
	const login = await dash(env, '/login');
	const state = new URL(login.headers.get('location')).searchParams.get('state');
	const cb = await dash(env, `/auth/callback?code=good&state=${state}`, { headers: { cookie: `__Host-aninipot-state=${state}` } });
	const session = cb.headers.getSetCookie().find((c) => c.startsWith('__Host-aninipot='));
	assert.match(session, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=7200$/);
	const cookie = session.split(';')[0];
	// Sign-out is a POST from this site. A GET (a link, a prefetch) only goes back and keeps the session.
	const get = await dash(env, '/logout', { headers: { cookie } });
	assert.equal(get.status, 303);
	assert.equal(get.headers.get('location'), '/dashboard');
	assert.deepEqual(get.headers.getSetCookie(), []);
	const foreign = await dash(env, '/logout', { method: 'POST', headers: { cookie, origin: 'https://evil.test' } });
	assert.equal(foreign.status, 403);
	assert.deepEqual(foreign.headers.getSetCookie(), [], 'a foreign POST does not sign out');
	assert.equal((await dash(env, '/logout', { method: 'POST', headers: { cookie } })).status, 403, 'a POST without Origin is refused');
	const out = await dash(env, '/logout', { method: 'POST', headers: { cookie, origin: 'https://relay.test' } });
	assert.equal(out.status, 303);
	assert.ok(out.headers.getSetCookie().includes('__Host-aninipot=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0'));
});

test('dashboard: the sign-out button is a POST form to /logout, not a link', async () => {
	const env = DASH_ENV();
	const html = await (await dash(env, '/dashboard', { headers: { cookie: await signIn(env) } })).text();
	assert.match(html, /<form method="post" action="\/logout"[^>]*>[\s\S]*?<button[^>]*>Sign out<\/button><\/form>/);
	assert.doesNotMatch(html, /href="\/logout"/);
});

test('dashboard: when GitHub memberships fail, the user still gets only their own card', async () => {
	const env = DASH_ENV();
	const flaky = (url, init) => (String(url).includes('/user/memberships/') ? new Response('{}', { status: 403 }) : githubOAuth(url, init));
	const login = await dash(env, '/login');
	const state = new URL(login.headers.get('location')).searchParams.get('state');
	const cb = await handle(new Request(`https://relay.test/auth/callback?code=good&state=${state}`, { headers: { cookie: `__Host-aninipot-state=${state}` } }), env, { fetchImpl: flaky, now: NOW });
	assert.equal(cb.status, 303);
	const session = cb.headers.getSetCookie().find((c) => c.startsWith('__Host-aninipot=')).split(';')[0];
	const html = await (await handle(new Request('https://relay.test/dashboard', { headers: { cookie: session } }), env, { fetchImpl: githubOAuth, now: NOW })).text();
	assert.equal((html.match(/<h2 /g) ?? []).length, 1);
	assert.match(html, /<h2[^>]*>stranger<\/h2>/);
});

test('dashboard: buying from the dashboard returns there, and the dashboard thanks the buyer', async () => {
	const env = DASH_ENV();
	const calls = [];
	const fetchImpl = async (url, init) => {
		calls.push({ url: String(url), init });
		if (String(url) === 'https://api.paymongo.com/v1/checkout_sessions') return Response.json({ data: { attributes: { checkout_url: 'https://checkout.paymongo.com/d' } } });
		return githubOAuth(url, init);
	};
	const cookie = await signIn(env);
	const res = await handle(new Request('https://relay.test/pass', { method: 'POST', body: new URLSearchParams({ account: 'stranger', back: 'dashboard' }) }), env, { fetchImpl, now: NOW });
	assert.equal(res.status, 303);
	const attrs = JSON.parse(calls.find((c) => c.url.includes('paymongo')).init.body).data.attributes;
	assert.match(attrs.success_url, /^https:\/\/relay\.test\/dashboard\?account=\d+&paid=1$/);
	const thanks = await (await handle(new Request('https://relay.test/dashboard?paid=1', { headers: { cookie } }), env, { fetchImpl: githubOAuth, now: NOW })).text();
	assert.match(thanks, /Thank you\. A payment can take a minute to show; reload the page\./);
});

test('pass: the 51st repository evicts the least recently used connected one, and a disconnected one stays', async () => {
	const st = storage();
	await passStore(st, 'use', { owner: '999', repoId: '1', repo: 'o/one', public: true, now: 1 });
	await passStore(st, 'connect', { owner: '999', repoId: '1', off: true });
	for (let i = 2; i <= 51; i++) await passStore(st, 'use', { owner: '999', repoId: String(i), repo: `o/r${i}`, public: true, now: 1000 + i });
	const ids = Object.keys((await passStore(st, 'usage', { owner: '999', now: NOW })).repos);
	assert.equal(ids.length, 50);
	assert.ok(ids.includes('1'), 'disconnected kept');
	assert.ok(!ids.includes('2'), 'least recently used connected dropped');
	assert.ok(ids.includes('51'));
});

test('usage: a new day resets today and each repository today count, and keeps totals', async () => {
	const st = storage();
	await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'o/r', public: true, now: NOW });
	await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'o/r', public: true, now: NOW });
	const same = await passStore(st, 'usage', { owner: '999', now: NOW });
	assert.equal(same.today, 2);
	assert.equal(same.repos['9'].t, 2);
	const next = await passStore(st, 'usage', { owner: '999', now: NOW + 86400 });
	assert.equal(next.today, 0);
	assert.equal(next.repos['9'].t, 0);
	assert.equal(next.repos['9'].n, 2);
	await passStore(st, 'use', { owner: '999', repoId: '9', repo: 'o/r', public: true, now: NOW + 86400 });
	const after = await passStore(st, 'usage', { owner: '999', now: NOW + 86400 });
	assert.equal(after.today, 1);
	assert.equal(after.repos['9'].t, 1);
	assert.equal(after.repos['9'].n, 3);
});

// Refunds: PayMongo's GET /v1/payments/<id> and GET /v1/checkout_sessions?payment_intent_id=<pi>.
// `payments` maps payment id -> attributes; `intents` maps payment intent id -> { id, meta }; a missing intent has no checkout.
function refundApi({ payments = {}, intents = {}, status = 200 } = {}) {
	const calls = [];
	const fetchImpl = async (url) => {
		const u = new URL(String(url));
		if (u.origin !== 'https://api.paymongo.com') throw new Error(`unexpected ${url}`);
		calls.push(u.pathname + u.search);
		if (status !== 200) return new Response('{}', { status });
		const m = u.pathname.match(/^\/v1\/payments\/(pay_\w+)$/);
		if (m) return payments[m[1]] ? Response.json({ data: { id: m[1], attributes: payments[m[1]] } }) : new Response('{}', { status: 404 });
		if (u.pathname === '/v1/checkout_sessions' && u.searchParams.has('payment_intent_id')) {
			const s = intents[u.searchParams.get('payment_intent_id')];
			return Response.json({ data: s ? { id: s.id, attributes: { metadata: s.meta } } : {} });
		}
		throw new Error(`unexpected ${url}`);
	};
	return { fetchImpl, calls };
}
const META = { app: 'aninipot', owner_id: '999', owner_login: 'stranger' };
const refunded = (pi = 'pi_1', refunds = [{ attributes: { status: 'succeeded' } }]) => ({ status: 'paid', payment_intent_id: pi, refunds });
const refundEvent = (over = {}) => ({ data: { id: 'evt_r', type: 'event', attributes: { type: over.type ?? 'payment.refunded', livemode: false, data: over.resource ?? { id: 'pay_1', type: 'payment', attributes: {} }, ...over.attrs } } });
const refundUpdated = (payment = 'pay_1') => refundEvent({ type: 'payment.refund.updated', resource: { id: 're_1', type: 'refund', attributes: { payment_id: payment } } });

test('refunds: a refund takes back its own days, keeps the other pass, and a replay changes nothing', async () => {
	const env = PASS_ENV();
	await hook(env, paidEvent());
	await hook(env, paidEvent({ session: 'cs_2' }));
	const api = refundApi({ payments: { pay_1: refunded('pi_1') }, intents: { pi_1: { id: 'cs_1', meta: META } } });
	const r = await hook(env, refundEvent(), undefined, api);
	assert.equal(r.status, 200);
	assert.equal(r.body.until, NOW + 30 * 86400, 'cs_1 took its 30 days back; cs_2 stays');
	assert.deepEqual(api.calls, ['/v1/payments/pay_1', '/v1/checkout_sessions?payment_intent_id=pi_1']);
	assert.equal((await hook(env, refundEvent(), undefined, api)).body.until, NOW + 30 * 86400, 'a replayed refund is a duplicate');
	assert.equal((await hook(env, paidEvent())).body.until, NOW + 30 * 86400, 'the refunded checkout cannot be granted again');
	assert.equal((await call(await stranger(), { env })).status, 200, 'the other pass still serves the holder');
});

test('refunds: payment.refund.updated names the payment by attributes.payment_id; failed refunds change nothing', async () => {
	const env = PASS_ENV();
	await hook(env, paidEvent());
	const intents = { pi_1: { id: 'cs_1', meta: META } };
	const failed = refundApi({ payments: { pay_1: refunded('pi_1', [{ attributes: { status: 'failed' } }]) }, intents });
	assert.equal((await hook(env, refundUpdated(), undefined, failed)).body.ignored, true, 'only failed refunds');
	assert.equal((await hook(env, refundEvent(), undefined, refundApi({ payments: { pay_1: refunded('pi_1', []) }, intents }))).body.ignored, true, 'no refunds');
	const done = await hook(env, refundUpdated(), undefined, refundApi({ payments: { pay_1: refunded('pi_1') }, intents }));
	assert.equal(done.body.until, NOW, 'one pass, refunded: it ends now');
	assert.equal((await hook(env, refundEvent(), undefined, refundApi({ payments: { pay_1: { status: 'refunded', payment_intent_id: 'pi_1' } }, intents }))).body.until, NOW, 'a fully refunded payment counts too');
});

test('refunds: a refund larger than the time left ends the pass now, never adds time, and a legacy grant takes back the configured days', async () => {
	const st = storage();
	await passStore(st, 'add', { owner: '1', login: 'a', session: 'a', days: 30, now: NOW });
	const left = await passStore(st, 'revoke', { owner: '1', session: 'a', days: 30, now: NOW + 10 * 86400 });
	assert.equal(left.until, NOW + 10 * 86400, 'ends now');
	assert.equal((await passStore(st, 'revoke', { owner: '1', session: 'a', days: 30, now: NOW + 20 * 86400 })).duplicate, true, 'replay after that');
	assert.equal((await passStore(st, 'get', { owner: '1' })).until, NOW + 10 * 86400, 'the replay did not move it');
	st.m.set('s:old', 1); // stored by the previous release: the configured days
	st.m.set('p:1', { until: NOW + 60 * 86400, login: 'a' });
	assert.equal((await passStore(st, 'revoke', { owner: '1', session: 'old', days: 30, now: NOW })).until, NOW + 30 * 86400);
	assert.equal((await passStore(st, 'add', { owner: '1', login: 'a', session: 'old', days: 30, now: NOW })).duplicate, true, 'a legacy session stays granted once');
});

test('refunds: a refund that arrives before the paid event blocks the later grant', async () => {
	const env = PASS_ENV();
	const api = refundApi({ payments: { pay_1: refunded('pi_1') }, intents: { pi_1: { id: 'cs_late', meta: META } } });
	assert.equal((await hook(env, refundEvent(), undefined, api)).status, 200);
	const paid = await hook(env, paidEvent({ session: 'cs_late' }), undefined, paymongoApi({ cs_late: { meta: META, amount: 14900, status: 'paid' } }));
	assert.equal(paid.body.until, 0, 'no pass was added');
	assert.equal((await call(await stranger(), { env })).status, 403, 'still no pass');
});

test('refunds: another app\'s refund, or a payment with no aninipot checkout, is acknowledged and ignored', async () => {
	const env = PASS_ENV();
	await hook(env, paidEvent());
	const other = refundApi({ payments: { pay_2: refunded('pi_2') }, intents: { pi_2: { id: 'cs_pinas', meta: { app: 'pinasbus', owner_id: '999' } } } });
	assert.equal((await hook(env, refundEvent({ resource: { id: 'pay_2', type: 'payment', attributes: {} } }), undefined, other)).body.ignored, true);
	const none = refundApi({ payments: { pay_3: refunded('pi_3') } });
	assert.equal((await hook(env, refundEvent({ resource: { id: 'pay_3', type: 'payment', attributes: {} } }), undefined, none)).body.ignored, true);
	assert.equal((await call(await stranger(), { env })).status, 200, 'the pass is unchanged');
	const live = await hook(env, refundEvent({ resource: { id: 'pay_2', type: 'payment', attributes: {} }, attrs: { livemode: true } }), undefined, other);
	assert.equal(live.body.ignored, true, 'live event on a test relay');
});

test('refunds: a PayMongo error is a 502 so it retries, and a bad signature is a 401', async () => {
	const env = PASS_ENV();
	await hook(env, paidEvent());
	const down = await hook(env, refundEvent(), undefined, refundApi({ status: 500 }));
	assert.equal(down.status, 502, 'API down: fail so PayMongo retries');
	assert.equal((await hook(env, refundEvent(), 't=1,te=00', refundApi({ payments: { pay_1: refunded() } }))).status, 401);
	assert.equal((await call(await stranger(), { env })).status, 200, 'nothing was revoked');
});

test('subscribe: a signed-in account is charged by its ID even when its name now belongs to another ID; without a session the ID is ignored', async () => {
	const env = DASH_ENV();
	const owners = [];
	const fetchImpl = async (url, init) => {
		if (String(url) === 'https://api.paymongo.com/v1/checkout_sessions') {
			owners.push(JSON.parse(init.body).data.attributes.metadata.owner_id);
			return Response.json({ data: { attributes: { checkout_url: 'https://checkout.paymongo.com/d' } } });
		}
		if (String(url) === 'https://api.github.com/users/stranger') return Response.json({ id: 555, login: 'stranger' }); // the name moved
		return githubOAuth(url, init);
	};
	const cookie = await signIn(env);
	const post = (headers, fields) => handle(new Request('https://relay.test/pass', { method: 'POST', headers, body: new URLSearchParams(fields) }), env, { fetchImpl, now: NOW });
	assert.equal((await post({ cookie }, { account: 'stranger', account_id: '999', back: 'dashboard' })).status, 303);
	assert.equal((await post({}, { account: 'stranger', account_id: '999' })).status, 303, 'no session: the name is looked up');
	assert.equal((await post({ cookie }, { account: 'stranger', account_id: '42' })).status, 303, 'an ID outside the session: the name is looked up');
	assert.deepEqual(owners, ['999', '555', '555']);
	const html = await (await dash(env, '/dashboard', { headers: { cookie } })).text();
	assert.match(html, /<input type="hidden" name="account_id" value="999">/);
});

// Client side: the hosted provider.
const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));
const OIDC_ENV = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.test/token?api-version=2.0', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-req-token' };

// Usage for the account view: `today` and `days` as the backend stores them (today's entry in `days` too).
const SEEDED_USAGE = {
	today: 120,
	todayTokens: 5000,
	repos: { 9: { name: 'stranger/app', public: true, n: 300, last: NOW, t: 120, d: dayKey(NOW), tk: 34000 } },
	days: Object.fromEntries([[dayKey(NOW), { r: 120, t: 5000 }], ...Array.from({ length: 29 }, (_, i) => [dayKey(NOW, -(i + 1)), { r: 10, t: 1000 }])]),
};
// DASH_ENV whose `usage` read returns `usage`; every other store call (pass, sessions) still goes to the real Durable Object.
function usageEnv(usage) {
	const env = DASH_ENV();
	const real = env.QUOTA;
	env.QUOTA = { idFromName: real.idFromName, get: (id) => ({ fetch: (url, init) => (String(url).includes('/pass/usage') ? Response.json(usage) : real.get(id).fetch(url, init)) }) };
	return env;
}

test('plain and JSON replies carry nosniff, so no reply can be loaded as a script', async () => {
	const env = ENV();
	for (const [path, init] of [['/', {}], ['/models/x:generateContent', {}], ['/nope', { method: 'POST' }]]) {
		const res = await handle(new Request(`https://relay.test${path}`, init), env, { now: NOW });
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
	}
});

test('theme: the toggle stores the choice in a cookie, only from this site, and returns to a safe path', async () => {
	const env = PASS_ENV(); // the toggle works with or without sign-in
	const post = (fields, headers = { origin: 'https://relay.test' }) => handle(new Request('https://relay.test/theme', { method: 'POST', headers, body: new URLSearchParams(fields) }), env, { fetchImpl: githubOAuth, now: NOW });
	const ok = await post({ theme: 'dark', back: '/pass/status?account=x' });
	assert.equal(ok.status, 303);
	assert.equal(ok.headers.get('location'), '/pass/status?account=x&notice=theme-dark');
	assert.equal(ok.headers.get('set-cookie'), 'theme=dark; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000');
	assert.equal((await post({ theme: 'dark' }, {})).status, 403, 'a POST without Origin is refused');
	assert.equal((await post({ theme: 'dark' }, { origin: 'https://evil.test' })).status, 403);
	assert.equal((await post({ theme: 'blue' })).status, 400, 'only light or dark');
	assert.equal((await post({ theme: 'dark', back: 'x'.repeat(5000) }, { origin: 'https://relay.test', 'content-length': '5017' })).status, 413, 'a large body is refused before parsing');
	assert.equal((await handle(new Request('https://relay.test/theme', { headers: { origin: 'https://relay.test' } }), env, { fetchImpl: githubOAuth, now: NOW })).status, 405);
	for (const [back, to] of [['//evil.test/x', '/dashboard'], ['/\\evil.test', '/dashboard'], ['https://evil.test/', '/dashboard'], ['', '/dashboard'], ['/..//evil.test', '/dashboard'], ['/.//evil.test', '/dashboard'], ['/%2e%2e//evil.test', '/dashboard'], ['/a/..//evil.test/x', '/dashboard'], ['/dashboard?account=4242', '/dashboard?account=4242']]) {
		assert.equal((await post({ theme: 'light', back })).headers.get('location'), `${to}${to.includes('?') ? '&' : '?'}notice=theme-light`, `back=${back}`);
	}
});

test('theme: the html class follows the cookie; with no cookie the OS decides; the toggle shows the right icon by CSS', async () => {
	const env = PASS_ENV();
	const page = async (cookie) => (await dash(env, '/pass', cookie ? { headers: { cookie } } : {})).text();
	assert.match(await page('theme=dark'), /<html lang="en" class="dark">/);
	assert.match(await page('theme=light'), /<html lang="en" class="light">/);
	assert.match(await page('theme=blue'), /<html lang="en"><head>/, 'an unknown value is ignored');
	const none = await page(null);
	assert.match(none, /<html lang="en"><head>/);
	assert.match(none, /<form method="post" action="\/theme" class="inline-flex items-center gap-2"><input type="hidden" name="back" value="\/pass">/);
	assert.match(none, /value="light" role="switch" aria-checked="true"[\s\S]*value="dark" role="switch" aria-checked="false"/, 'both switch states; CSS shows one');
	assert.doesNotMatch(none, /Sign out/, 'public pages have no sign-out');
	assert.match(await (await dash(env, '/dashboard', { headers: { cookie: 'theme=dark' } })).text(), /<html lang="en" class="dark">/);
});

test('theme: each toggle button has exactly one base display class, so one icon shows per theme', () => {
	const buttons = [...themeToggle('/pass').matchAll(/<button [^>]*class="([^"]+)"/g)].map((m) => m[1].split(/\s+/));
	assert.equal(buttons.length, 2);
	for (const classes of buttons) {
		const base = classes.filter((c) => !c.includes(':') && ['inline-flex', 'hidden', 'flex', 'block'].includes(c));
		assert.equal(base.length, 1, classes.join(' '));
	}
});

test('notices: only whitelisted tokens show; a forged or unknown token shows nothing, and no text from the URL is reflected', async () => {
	const env = DASH_ENV();
	const cookie = await signIn(env);
	for (const token of ['evil', '__proto__', 'constructor', 'disconnected%3Cimg%20src%3Dx', '%3Cscript%3E']) {
		const html = await (await dash(env, `/dashboard?notice=${token}`, { headers: { cookie } })).text();
		assert.doesNotMatch(html, /data-slot="alert"/, token);
		assert.doesNotMatch(html, /<img src=x/, token);
	}
	assert.match(await (await dash(PASS_ENV(), '/pass?notice=theme-dark')).text(), /Dark theme on\./, 'the theme notice shows on public pages too');
});

test('notices: a disconnect redirects with its token and repository number; the notice names the repository from the usage record; Disconnect asks first', async () => {
	const env = { ...DASH_ENV(), SIGNUP: 'open' };
	await hook(env, paidEvent());
	await call(await stranger(), { env });
	const cookie = await signIn(env);
	// A connected repository: a confirmation disclosure, Cancel goes back to the page, and no reconnect button.
	const connected = await (await dash(env, '/dashboard?account=999', { headers: { cookie } })).text();
	assert.match(connected, /<details[^>]*><summary aria-label="Disconnect stranger\/app"[\s\S]*Disconnect stranger\/app\?[\s\S]*href="\/dashboard\?account=999" class="[^"]*">Cancel<\/a><form method="post" action="\/dashboard\/repo">[\s\S]*value="disconnect"/);
	assert.doesNotMatch(connected, /aria-label="Reconnect stranger\/app"/);
	const res = await dash(env, '/dashboard/repo', { method: 'POST', headers: { cookie, origin: 'https://relay.test' }, body: new URLSearchParams({ account: '999', repo: '9', action: 'disconnect' }) });
	assert.equal(res.status, 303);
	assert.equal(res.headers.get('location'), '/dashboard?account=999&notice=disconnected&repo=9');
	const html = await (await dash(env, res.headers.get('location'), { headers: { cookie } })).text();
	assert.match(html, /role="status"[^>]*>[\s\S]*stranger\/app disconnected: its reviews now run on the free limits, not your pass\. Reconnect any time\./);
	assert.match(await (await dash(env, '/dashboard?account=999&notice=reconnected&repo=9', { headers: { cookie } })).text(), /stranger\/app reconnected: its reviews use your pass again\./);
	assert.match(await (await dash(env, '/dashboard?account=999&notice=disconnected&repo=77', { headers: { cookie } })).text(), /The repository disconnected: its reviews/, 'an unknown repository number names none');
});

test('errors: a refused or unknown POST shows a destructive alert inside the app shell and keeps its status code', async () => {
	const env = DASH_ENV();
	const cookie = await signIn(env);
	const refused = await dash(env, '/dashboard/repo', { method: 'POST', headers: { cookie, origin: 'https://evil.test' }, body: new URLSearchParams({ account: '999', repo: '9', action: 'disconnect' }) });
	assert.equal(refused.status, 403);
	const html = await refused.text();
	assert.match(html, /role="alert"[^>]*>[\s\S]*Refused: not sent from this relay\./);
	assert.match(html, /<aside aria-label="Sidebar"/, 'the shell stays');
	const unknown = await dash(env, '/dashboard/repo', { method: 'POST', headers: { cookie, origin: 'https://relay.test' }, body: new URLSearchParams({ account: '999', repo: '9', action: 'delete' }) });
	assert.equal(unknown.status, 400);
	assert.match(await unknown.text(), /role="alert"[^>]*>[\s\S]*Unknown repository or action\./);
});

test('pass page: /dashboard/pass shows the status, the limits, the buy form, test mode, the refund note and the public status link', async () => {
	const env = DASH_ENV();
	await hook(env, paidEvent());
	const cookie = await signIn(env);
	const res = await dash(env, '/dashboard/pass', { headers: { cookie } });
	assert.equal(res.status, 200);
	const html = await res.text();
	assert.match(html, /<h1[^>]*>Pass<\/h1>/);
	assert.match(html, /href="\/dashboard\/pass\?account=999" aria-current="page"/, 'the sidebar marks Pass');
	assert.match(html, /Active until <strong>[^<]*UTC<\/strong>, \d+ days? left\./);
	assert.match(html, /Free and pass limits/);
	assert.match(html, /<button type="submit" class="[^"]*">Add 30 days: ₱149\.00<\/button>/);
	assert.match(html, /Test mode/);
	assert.match(html, /A refund ends the pass/);
	assert.match(html, /href="\/pass\/status\?account=stranger"/);
	assert.match(html, /<script type="module" src="\/assets\/app\.js"><\/script>/);
	// A foreign or unknown account falls back to the user's own account, as the dashboard does.
	assert.match(await (await dash(env, '/dashboard/pass?account=1234', { headers: { cookie } })).text(), /For stranger\./);
	assert.match(await (await dash(env, '/dashboard/pass?account=4242', { headers: { cookie } })).text(), /For acme\./);
	// Signed out: the sign-in page, not the pass.
	const out = await (await dash(env, '/dashboard/pass')).text();
	assert.match(out, /href="\/login"/);
	assert.doesNotMatch(out, /Add 30 days/);
});

test('assets: GET /assets/app.js is the page script, served as JavaScript, cacheable for an hour, never sniffed; other methods do not serve it', async () => {
	const res = await dash(PASS_ENV(), '/assets/app.js');
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
	assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
	assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
	const js = await res.text();
	assert.equal(js, appJs);
	assert.match(js, /prefers-reduced-motion/, 'the reduced-motion check is in the bundle');
	assert.ok(Buffer.byteLength(js) < 60 * 1024, 'bundle under 60 KB');
	assert.notEqual((await dash(PASS_ENV(), '/assets/app.js', { method: 'POST' })).status, 200);
});

// Every vendored part, and the composed picture (the filter's own url(#filter) and id are the only exception), must be plain art.
import { checkArt } from '../relay/scripts/art-allowlist.mjs';
const FORBIDDEN_ART = [/<script/i, /\son[a-z]+\s*=/i, /href/i, /<foreignobject/i, /url\(/i, /<image/i, /<style/i, /<title/i, /<desc/i, /\sid=/i, /<svg/i];

test('avatars: the same login gives the same picture, other logins differ, and nothing is fetched', async () => {
	assert.equal(avatarSvg('octocat'), avatarSvg('octocat'));
	assert.equal(seedOf('Octo'), seedOf('octo'), 'logins are case-insensitive');
	assert.equal(avatarSvg('Octo'), avatarSvg('octo'), 'the same picture for any case');
	assert.equal(new Set(Array.from({ length: 40 }, (_, i) => avatarSvg(`user${i}`))).size, 40);
	assert.deepEqual(Object.keys(PARTS), ['face', 'nose', 'mouth', 'eyes', 'eyebrows', 'glasses', 'hair'], 'the layer order, bottom first');
	assert.deepEqual(Object.values(PARTS).map((p) => p.length), [16, 14, 20, 14, 16, 13, 59], 'the part counts (glasses 12 and 13 are excluded)');
	const svg = avatarSvg('octocat');
	assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1080 1080"/);
	assert.deepEqual(svg.match(/url\([^)]*\)/g), ['url(#filter)'], 'the only reference is the filter');
	assert.match(avatar('octocat'), /^<img src="\/avatar\/octocat\.svg" alt="" width="32" height="32" class="size-8 rounded-full bg-white">$/);
	assert.match(avatar('<b>'), /src="\/avatar\/%3Cb%3E\.svg"/, 'the login is escaped in the src');
});

test('avatars: vendored parts are plain SVG art: no script, handlers, links, foreign objects, url(), images, titles or ids', () => {
	for (const [part, list] of Object.entries(PARTS)) {
		for (const [i, body] of list.entries()) {
			assert.doesNotThrow(() => checkArt(body, `${part}/${i}`));
			for (const re of FORBIDDEN_ART) assert.doesNotMatch(body, re, `${part}/${i}`);
		}
	}
	const composed = avatarSvg('octocat').replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '').replace('url(#filter)', '').replace('<filter id="filter"', '<filter');
	for (const re of FORBIDDEN_ART) assert.doesNotMatch(composed, re, 'composed picture');
	assert.doesNotMatch(composed, /https?:/);
});

test('avatars: the art allowlist refuses anything but plain shapes', () => {
	const bad = [
		'<x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script>',
		'<animate attributeName="onclick" to="alert(1)"/>',
		'<iframe src="https://evil.test"></iframe>',
		'<object data="https://evil.test"></object>',
		'<path fill="&#117;rl(#x)"/>',
		'<path style="fill:u\\72l(#x)"/>',
		'<![CDATA[x]]>',
		'<!-- note --><path d="M0 0"/>',
		'<path d="M0 0" onload="x"/>',
		'<g>text</g>',
		'<path fill="url(#x)"/>',
		'<SCRIPT></SCRIPT>',
	];
	for (const body of bad) assert.throws(() => checkArt(body), undefined, body);
	assert.equal(checkArt('<g transform="translate(1, 2)"><path d="M0 0 L1 1 Z" fill="#000" stroke-width="4"/></g>'), '<g transform="translate(1, 2)"><path d="M0 0 L1 1 Z" fill="#000" stroke-width="4"/></g>');
});

test('avatars: GET /avatar/<login>.svg validates the login, sets the headers, and never calls GitHub', async () => {
	const noNetwork = async () => {
		throw new Error('the avatar route must not fetch');
	};
	const get = (path, init) => handle(new Request(`https://relay.test${path}`, init), {}, { fetchImpl: noNetwork, now: NOW });
	const ok = await get('/avatar/octocat.svg');
	assert.equal(ok.status, 200);
	assert.equal(ok.headers.get('content-type'), 'image/svg+xml');
	assert.equal(ok.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
	assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
	assert.equal(ok.headers.get('cache-control'), 'public, max-age=86400');
	assert.equal(await ok.text(), avatarSvg('octocat'));
	assert.equal((await get(`/avatar/${'a'.repeat(39)}.svg`)).status, 200, 'the longest GitHub name is 39 characters');
	for (const bad of [`/avatar/${'a'.repeat(40)}.svg`, '/avatar/-start.svg', '/avatar/a_b.svg', '/avatar/a.b.svg', '/avatar/%3Cb%3E.svg', '/avatar/.svg', '/avatar/a/b.svg', '/avatar/octocat.png', '/avatars/octocat.svg']) {
		const res = await get(bad);
		assert.equal(res.status, 404, bad);
		assert.doesNotMatch(await res.text(), /<svg/, `${bad} serves no picture`);
	}
	assert.equal((await get('/avatar/octocat.svg', { method: 'POST' })).status, 404, 'GET only');
});

test('dashboard: one main landmark, a sidebar with unique navigation labels, and aria-current on the current items', async () => {
	const env = DASH_ENV();
	const html = await (await dash(env, '/dashboard', { headers: { cookie: await signIn(env) } })).text();
	assert.equal((html.match(/<main[\s>]/g) ?? []).length, 1, 'one main');
	assert.equal((html.match(/<aside[\s>]/g) ?? []).length, 1, 'one sidebar');
	const labels = [...html.matchAll(/<nav aria-label="([^"]+)"/g)].map((m) => m[1]);
	assert.deepEqual(labels.filter((l) => l !== 'Breadcrumb' && !l.includes(', menu')).sort(), ['Accounts', 'Relay'], 'sidebar navigation');
	assert.equal(new Set(labels).size, labels.length, 'navigation labels are unique');
	// The selected account and the Dashboard link, each in the sidebar and in the mobile sheet, plus the breadcrumb.
	assert.equal((html.match(/aria-current="page"/g) ?? []).length, 5);
	assert.match(html, /<span aria-current="page"[^>]*>stranger<\/span>/, 'the breadcrumb names the account');
	assert.equal((html.match(/<script[\s>]/gi) ?? []).length, 1, 'the page script, once');
	assert.match(html, /<script type="module" src="\/assets\/app\.js"><\/script><\/body>/);
});

test('avatars: the signed-in pages reference the picture by URL, never inline SVG', async () => {
	const env = DASH_ENV();
	const html = await (await dash(env, '/dashboard', { headers: { cookie: await signIn(env) } })).text();
	assert.match(html, /<img src="\/avatar\/stranger\.svg" alt=""/);
	assert.doesNotMatch(html, /aria-label="[^"]*avatar"/, 'no inline picture');
});

test('charts: the calendar has 53 x 7 cells; future days are empty; the summary names the total', async () => {
	const { svg, cells } = calendar('c', { today: 0, days: {} }, NOW, {});
	assert.equal(cells, 371);
	assert.equal((svg.match(/<rect /g) ?? []).length, 371);
	const future = 6 - new Date(NOW * 1000).getUTCDay();
	assert.equal((svg.match(/<title>/g) ?? []).length, 371 - future, 'no tooltip on days still to come');
	assert.match(svg, /<desc id="c-d">0 requests in the last 53 weeks\.<\/desc>/);
});

test('dashboard: KPIs, bars, areas and the calendar come from the usage record; the titles say what each shows', async () => {
	const env = usageEnv(SEEDED_USAGE);
	await hook(env, paidEvent());
	const html = await (await dash(env, '/dashboard', { headers: { cookie: await signIn(env) } })).text();
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums">120 of 300<\/p><p class="text-xs[^"]*">180 left/, 'requests today: X of 300, Y left');
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums" data-count="5000">5,000<\/p>/, 'tokens today (counted up by app.js)');
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums" data-count="34000">34,000<\/p>/, 'tokens over the last 30 days: 5,000 today + 29 x 1,000');
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums" data-count="1">1<\/p>/, 'one active repository');
	assert.match(html, /<p class="text-2xl[^"]*tabular-nums" data-count="30">30<\/p>/, '30 days left');
	assert.match(html, new RegExp(`<title id="req-999-t">Requests per day, last 30 days</title>`));
	assert.match(html, new RegExp(`<title id="tok-999-t">Tokens per day, last 30 days</title>`));
	assert.match(html, new RegExp(`<title id="cal-999-t">Requests per day, last 53 weeks</title>`));
	assert.match(html, new RegExp(`<title>120 requests on ${dayKey(NOW)}</title>`));
	assert.match(html, new RegExp(`<title>10 requests on ${dayKey(NOW, -1)}</title>`));
	assert.match(html, />Less</, 'the calendar legend');
	assert.doesNotMatch(html, /Usage history starts with your next review/);
});

test('dashboard: a new account has the empty state, and an unknown ?account= shows the first account', async () => {
	const env = DASH_ENV();
	const cookie = await signIn(env);
	const acme = await (await dash(env, '/dashboard?account=4242', { headers: { cookie } })).text();
	assert.equal((acme.match(/Usage history starts with your next review\./g) ?? []).length, 3, 'bars, tokens and calendar');
	assert.doesNotMatch(acme, /<svg role="img" aria-labelledby="cal-/);
	const foreign = await (await dash(env, '/dashboard?account=1234', { headers: { cookie } })).text();
	assert.match(foreign, /<h2[^>]*>stranger<\/h2>/, 'a foreign or unknown ID falls back to the first account');
	const nav = await (await dash(env, '/dashboard', { headers: { cookie } })).text();
	assert.match(nav, /<img src="\/avatar\/stranger\.svg" alt="" width="32" height="32" class="[^"]*rounded-full bg-white">/);
	assert.match(nav, /<form method="post" action="\/logout"/, 'sign-out is in the navbar');
});

test('hosted provider: mints an OIDC token whose audience is the destination origin, and sends it as Bearer', async () => {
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
	assert.equal(new URL(calls[0].url).searchParams.get('audience'), 'https://relay.test');
	assert.equal(calls[0].init.headers.authorization, 'bearer runner-req-token');
	assert.equal(calls[1].url, 'https://relay.test/models/gemini-3.5-flash-lite:generateContent');
	assert.equal(calls[1].init.headers.authorization, 'Bearer jwt-from-github');
	assert.equal(calls[1].init.headers['x-goog-api-key'], undefined);
	assert.equal(new URL(calls[2].url).searchParams.get('audience'), 'https://aninipot-relay.phlopentech.org');
	assert.equal(calls[3].url, 'https://aninipot-relay.phlopentech.org/models/gemini-flash-latest:generateContent');
});

test('hosted provider: a base-url that is not a URL is a provider error, and no token is requested', async () => {
	const saved = { ...process.env };
	Object.assign(process.env, OIDC_ENV);
	const calls = [];
	globalThis.fetch = async (url) => (calls.push(String(url)), Response.json({ value: 'jwt' }));
	try {
		await assert.rejects(generate([{ provider: 'hosted', model: 'gemini-3.5-flash-lite', baseUrl: 'relay.test' }], { system: 'S', user: 'U', schema: FINDINGS_SCHEMA, validate: parseReview }), /hosted: base-url is not a URL/);
	} finally {
		process.env = saved;
	}
	assert.deepEqual(calls, [], 'no OIDC request for a bad URL');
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
