// Aninipot hosted relay: a Cloudflare Worker that lets GitHub repositories run Aninipot reviews on the
// relay owner's Gemini key, with no secret in their repository.
// Auth is GitHub Actions OIDC: the workflow mints a token for the relay's origin (or a value in AUDIENCE) and sends it as a
// Bearer token. SIGNUP=open serves every public repository; otherwise only owners on the allowlist.
// Daily limits per repository, per owner and for the whole relay are kept exactly in one Durable Object.
// Allowlist, blocklist, key and limits live in Worker config (see relay/README.md), never in the repo.

import { createKey, deleteKey, keysConfig } from './keys.js';
import { handleAvatar } from './avatar.js';
import { handleDashboard, readSession } from './dashboard.js';
import { handlePass, passCall, passConfig, passInfo, passStore } from './pass.js';
import { handleTheme } from './theme.js';
import appJs from './ui-js.js';

export const ISSUER = 'https://token.actions.githubusercontent.com';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_BODY = 1_000_000; // bytes
const MAX_OUTPUT_TOKENS = 32768; // generous: thinking tokens can count, and a cut-off reply fails the review
const SKEW = 60;
const REFETCH_COOLDOWN = 60_000; // an unknown kid forces at most one JWKS refetch a minute

const json = (status, message) => new Response(JSON.stringify({ error: { message } }), { status, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' } });
const list = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const decode = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

let jwks = { keys: [], at: 0 };

async function signingKeys(fetchImpl, refresh) {
	const age = Date.now() - jwks.at;
	if (jwks.keys.length && (refresh ? age < REFETCH_COOLDOWN : age < 3_600_000)) return jwks.keys;
	const conf = await (await fetchImpl(`${ISSUER}/.well-known/openid-configuration`)).json();
	if (typeof conf.jwks_uri !== 'string' || !conf.jwks_uri.startsWith(`${ISSUER}/`)) throw new Error('unexpected jwks_uri');
	const set = await (await fetchImpl(conf.jwks_uri)).json();
	jwks = { keys: Array.isArray(set.keys) ? set.keys : [], at: Date.now() };
	return jwks.keys;
}

/** Verify a GitHub Actions OIDC token. `audience` is a list of accepted values. Returns its claims or throws with a reason safe to show the caller. */
export async function verifyToken(token, { audience, fetchImpl = fetch, now = Date.now() / 1000 }) {
	const parts = String(token).split('.');
	if (parts.length !== 3) throw new Error('malformed token');
	let header;
	let claims;
	try {
		header = decode(parts[0]);
		claims = decode(parts[1]);
	} catch {
		throw new Error('malformed token');
	}
	if (header.alg !== 'RS256') throw new Error('token algorithm must be RS256');
	let jwk = (await signingKeys(fetchImpl, false)).find((k) => k.kid === header.kid);
	if (!jwk) jwk = (await signingKeys(fetchImpl, true)).find((k) => k.kid === header.kid);
	if (!jwk || jwk.kty !== 'RSA') throw new Error('unknown signing key');
	const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
	const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
	if (!ok) throw new Error('bad token signature');
	if (claims.iss !== ISSUER) throw new Error('wrong token issuer');
	if (!(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).some((a) => audience.includes(a))) throw new Error('wrong token audience');
	if (typeof claims.exp !== 'number' || claims.exp < now - SKEW) throw new Error('token expired');
	if (typeof claims.nbf === 'number' && claims.nbf > now + SKEW) throw new Error('token not yet valid');
	return claims;
}

/** Rebuild the Gemini request from the fields Aninipot sends; anything else is dropped. */
export function cleanBody(body) {
	const text = (v) => (typeof v === 'string' ? v : null);
	const system = text(body?.systemInstruction?.parts?.[0]?.text);
	const user = text(body?.contents?.[0]?.parts?.[0]?.text);
	const cfg = body?.generationConfig ?? {};
	if (system == null || user == null) throw new Error('request must carry systemInstruction and contents text');
	if (cfg.responseJsonSchema == null || typeof cfg.responseJsonSchema !== 'object') throw new Error('request must carry generationConfig.responseJsonSchema');
	const out = {
		systemInstruction: { parts: [{ text: system }] },
		contents: [{ role: 'user', parts: [{ text: user }] }],
		generationConfig: { responseMimeType: 'application/json', responseJsonSchema: cfg.responseJsonSchema, maxOutputTokens: MAX_OUTPUT_TOKENS },
	};
	if (typeof cfg.temperature === 'number' && cfg.temperature >= 0 && cfg.temperature <= 2) out.generationConfig.temperature = cfg.temperature;
	return out;
}

const DEFAULTS = { DAILY_LIMIT: 50, REPO_LIMIT: 20, GLOBAL_LIMIT: 500, PAID_GLOBAL_LIMIT: 3000 };
const day = (now) => new Date(now * 1000).toISOString().slice(0, 10);

/** Read the daily limits; null when any is not a positive whole number (the relay then fails closed). */
export function limits(env) {
	const out = {};
	for (const [k, def] of Object.entries(DEFAULTS)) {
		const n = Number(env[k] || def);
		if (!Number.isInteger(n) || n < 1) return null;
		out[k] = n;
	}
	return out;
}

/**
 * Count one request against every check, or against none if any check is full. Returns the full check's name, or null.
 * Durable Object storage holds other events while a call awaits it, so check-then-increment cannot race.
 */
export async function take(storage, today, checks) {
	// Only an older stored day resets: a request computed before midnight must not wipe the new day's counters.
	if (((await storage.get('day')) ?? '') < today) {
		await storage.deleteAll();
		await storage.put('day', today);
	}
	const used = await storage.get(checks.map((c) => c.key));
	const full = checks.find((c) => (used.get(c.key) ?? 0) >= c.limit);
	if (full) return full.name;
	await storage.put(Object.fromEntries(checks.map((c) => [c.key, (used.get(c.key) ?? 0) + 1])));
	return null;
}

/** One instance ("quota") holds every counter for the day. */
export class Quota {
	constructor(state) {
		this.storage = state.storage;
	}
	async fetch(request) {
		const path = new URL(request.url).pathname;
		const body = await request.json();
		if (path.startsWith('/pass/')) return Response.json(await passStore(this.storage, path.slice(6), body));
		return Response.json({ full: await take(this.storage, body.today, body.checks) });
	}
}

// A pass holder has its own, higher counters; PAID_GLOBAL_LIMIT caps all passes together, apart from the free relay-wide limit.
async function overLimit(env, claims, lim, now, paid) {
	const stub = env.QUOTA.get(env.QUOTA.idFromName('quota'));
	const checks = paid
		? [
				{ name: 'paid-relay', key: 'paid:all', limit: lim.PAID_GLOBAL_LIMIT },
				{ name: 'owner', key: `po:${claims.repository_owner_id}`, limit: paid.daily },
				{ name: 'repository', key: `pr:${claims.repository_id}`, limit: paid.repo },
			]
		: [
				{ name: 'relay', key: 'all', limit: lim.GLOBAL_LIMIT },
				{ name: 'owner', key: `o:${claims.repository_owner_id}`, limit: lim.DAILY_LIMIT },
				{ name: 'repository', key: `r:${claims.repository_id}`, limit: lim.REPO_LIMIT },
			];
	const res = await stub.fetch('https://quota/take', { method: 'POST', body: JSON.stringify({ today: day(now), checks }) });
	return (await res.json()).full;
}

export async function handle(request, env, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const url = new URL(request.url);
	if (request.method === 'GET' && url.pathname === '/') return new Response('aninipot relay\n', { headers: { 'x-content-type-options': 'nosniff' } });
	const picture = handleAvatar(request);
	if (picture) return picture;
	// The page script (ui/app.js, bundled by `npm --prefix relay run js`). Served on its own so the pages keep a strict CSP.
	if (request.method === 'GET' && url.pathname === '/assets/app.js') return new Response(appJs, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
	if (url.pathname === '/theme') return handleTheme(request);
	const passPage = await handlePass(request, env, { fetchImpl, now, sessionOf: (r) => readSession(env, r, now) });
	if (passPage) return passPage;
	const dash = await handleDashboard(request, env, { fetchImpl, now });
	if (dash) return dash;
	const m = url.pathname.match(/^\/models\/([^/:]+):generateContent$/);
	if (request.method !== 'POST' || !m) return json(404, 'not found');
	let model;
	try {
		model = decodeURIComponent(m[1]);
	} catch {
		return json(404, 'not found');
	}
	// fail closed: a missing counter store or a bad limit would otherwise mean no daily limit
	const lim = limits(env);
	if (!env.QUOTA || !lim) return json(503, 'relay is misconfigured');
	const models = list(env.MODELS || 'gemini-3.5-flash-lite,gemini-flash-latest');
	if (!models.includes(model)) return json(400, `model must be one of ${models.join(', ')}`);

	const auth = request.headers.get('authorization') ?? '';
	if (!/^Bearer \S+$/i.test(auth)) return json(401, 'missing GitHub OIDC token: add `permissions: id-token: write` to the workflow');
	let claims;
	try {
		// The relay's own origin is always accepted; AUDIENCE adds others (see wrangler.toml).
		claims = await verifyToken(auth.slice(7), { audience: [`${url.protocol}//${url.host}`, ...list(env.AUDIENCE)], fetchImpl, now });
	} catch (e) {
		return json(401, `invalid GitHub OIDC token: ${e.message}`);
	}
	const owner = String(claims.repository_owner_id);
	if (list(env.BLOCKED_OWNER_IDS).includes(owner)) return json(403, `${claims.repository_owner} is blocked on this relay`);
	const cfg = passConfig(env);
	const info = cfg ? await passInfo(env, owner, claims.repository_id) : null;
	// A repository the pass holder disconnected on the dashboard runs on the free limits.
	const paid = info && info.until > now && !info.off ? cfg : null;
	if (!paid && env.SIGNUP !== 'open' && !list(env.ALLOWED_OWNER_IDS).includes(owner)) return json(403, `${claims.repository_owner} is not on this relay's allowlist; ask the relay owner to add it`);
	if (!claims.repository_id) return json(401, 'invalid GitHub OIDC token: no repository_id');
	if (env.ALLOW_PRIVATE !== 'true' && claims.repository_visibility !== 'public') return json(403, 'this relay serves public repositories only');

	if (Number(request.headers.get('content-length')) > MAX_BODY) return json(413, `request is over ${MAX_BODY} bytes`);
	const raw = await request.text();
	if (new TextEncoder().encode(raw).length > MAX_BODY) return json(413, `request is over ${MAX_BODY} bytes`);
	let body;
	try {
		body = cleanBody(JSON.parse(raw));
	} catch (e) {
		return json(400, e.message);
	}
	// "limit: 0" tells the client (classify in src/lib/providers.js) not to retry
	const full = await overLimit(env, claims, lim, now, paid);
	const more = paid ? '' : `. A relay pass raises it: ${url.protocol}//${url.host}/pass`;
	if (full === 'paid-relay') return json(429, 'the relay has reached its daily limit for passes; limit: 0 until tomorrow (UTC)');
	if (full === 'relay') return json(429, `the relay has reached its daily limit for everyone; limit: 0 until tomorrow (UTC). Use your own API key to keep going${more}`);
	if (full === 'owner') return json(429, `daily limit reached for ${claims.repository_owner}; limit: 0 until tomorrow (UTC)${more}`);
	if (full) return json(429, `daily limit reached for ${claims.repository}; limit: 0 until tomorrow (UTC)${more}`);

	let res;
	let text = '';
	try {
		res = await fetchImpl(`${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
			method: 'POST',
			// Pass holders run on their own key in the paid project, else on the paid project's shared key, else the relay key.
			headers: { 'content-type': 'application/json', 'x-goog-api-key': (paid && ((await ownerKey(env, owner, info, fetchImpl, now)) || env.GEMINI_PAID_API_KEY)) || env.GEMINI_API_KEY },
			body: JSON.stringify(body),
		});
		text = await res.text();
	} finally {
		// Recorded after the call so the tokens Gemini billed are kept. A failed call still counts as a request, with 0 tokens.
		// Statistics only: a failure here must not cost the client a reply that was already produced.
		if (paid) {
			try {
				await passCall(env, 'use', { owner, repoId: String(claims.repository_id), repo: claims.repository, public: claims.repository_visibility === 'public', now, tokens: usageTokens(text) });
			} catch (e) {
				console.log(JSON.stringify({ usage: 'record-failed', owner, error: e.message }));
			}
		}
	}
	return new Response(text, { status: res.status, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' } });
}

/** Total tokens Gemini counted for a reply; 0 for an error reply or one without usage. */
function usageTokens(text) {
	try {
		const n = JSON.parse(text).usageMetadata?.totalTokenCount;
		return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
	} catch {
		return 0;
	}
}

// Owner -> unix seconds until which a refused key creation is not retried, so each review does not ask Google again.
const keyRetryAfter = new Map();
export const _resetKeyRetry = () => keyRetryAfter.clear();

/** The pass holder's own Gemini key, made on first use; null when per-account keys are off or Google refused. */
async function ownerKey(env, owner, info, fetchImpl, now) {
	if (info.key) return info.key;
	const kc = keysConfig(env);
	if (!kc || (keyRetryAfter.get(owner) ?? 0) > now) return null;
	try {
		const key = await createKey(kc, owner, { fetchImpl, now });
		await passCall(env, 'setkey', { owner, key });
		console.log(JSON.stringify({ key: 'created', owner }));
		return key;
	} catch (e) {
		keyRetryAfter.set(owner, now + 600);
		console.log(JSON.stringify({ key: 'create-failed', owner, error: e.message }));
		return null;
	}
}

/** Daily cron: delete the keys of passes that have ended. A failure is retried the next day. */
export async function cleanupKeys(env, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const kc = keysConfig(env);
	if (!kc || !env.QUOTA) return [];
	const { owners } = await passCall(env, 'expired', { now });
	const done = [];
	for (const owner of owners) {
		try {
			await deleteKey(kc, owner, { fetchImpl, now });
			await passCall(env, 'dropkey', { owner });
			done.push(owner);
		} catch (e) {
			console.log(JSON.stringify({ key: 'delete-failed', owner, error: e.message }));
		}
	}
	if (done.length) console.log(JSON.stringify({ key: 'deleted', owners: done }));
	return done;
}

export default {
	fetch: (request, env) => handle(request, env),
	scheduled: (_event, env, ctx) => ctx.waitUntil(cleanupKeys(env)),
};
