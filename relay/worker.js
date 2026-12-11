// Aninipot hosted relay: a Cloudflare Worker that lets allowlisted GitHub repositories run Aninipot
// reviews on the relay owner's Gemini key, with no secret in their repository.
// Auth is GitHub Actions OIDC: the workflow mints a token for audience AUDIENCE and sends it as a
// Bearer token. Allowlist, key and limits live in Worker config (see relay/README.md), never in the repo.

export const ISSUER = 'https://token.actions.githubusercontent.com';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_BODY = 1_000_000; // bytes
const MAX_OUTPUT_TOKENS = 32768; // generous: thinking tokens can count, and a cut-off reply fails the review
const SKEW = 60;
const REFETCH_COOLDOWN = 60_000; // an unknown kid forces at most one JWKS refetch a minute

const json = (status, message) => new Response(JSON.stringify({ error: { message } }), { status, headers: { 'content-type': 'application/json' } });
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

/** Verify a GitHub Actions OIDC token. Returns its claims or throws with a reason safe to show the caller. */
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
	if (!(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(audience)) throw new Error('wrong token audience');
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

// shortcut: KV is eventually consistent, so parallel requests can overshoot the daily cap slightly; use a Durable Object if that matters.
async function overDailyLimit(env, ownerId, now) {
	const limit = Number(env.DAILY_LIMIT || 50);
	const key = `${ownerId}:${new Date(now * 1000).toISOString().slice(0, 10)}`;
	const used = Number((await env.USAGE.get(key)) || 0);
	if (used >= limit) return true;
	await env.USAGE.put(key, String(used + 1), { expirationTtl: 2 * 86400 });
	return false;
}

export async function handle(request, env, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const url = new URL(request.url);
	if (request.method === 'GET' && url.pathname === '/') return new Response('aninipot relay\n');
	const m = url.pathname.match(/^\/models\/([^/:]+):generateContent$/);
	if (request.method !== 'POST' || !m) return json(404, 'not found');
	let model;
	try {
		model = decodeURIComponent(m[1]);
	} catch {
		return json(404, 'not found');
	}
	// fail closed: a missing usage store or a bad limit would otherwise mean no daily limit
	const limit = Number(env.DAILY_LIMIT || 50);
	if (!env.USAGE || !Number.isInteger(limit) || limit < 1) return json(503, 'relay is misconfigured');
	const models = list(env.MODELS || 'gemini-3.5-flash-lite,gemini-flash-latest');
	if (!models.includes(model)) return json(400, `model must be one of ${models.join(', ')}`);

	const auth = request.headers.get('authorization') ?? '';
	if (!/^Bearer \S+$/i.test(auth)) return json(401, 'missing GitHub OIDC token: add `permissions: id-token: write` to the workflow');
	let claims;
	try {
		claims = await verifyToken(auth.slice(7), { audience: env.AUDIENCE || 'aninipot-relay', fetchImpl, now });
	} catch (e) {
		return json(401, `invalid GitHub OIDC token: ${e.message}`);
	}
	if (!list(env.ALLOWED_OWNER_IDS).includes(String(claims.repository_owner_id))) return json(403, `${claims.repository_owner} is not on this relay's allowlist; ask the relay owner to add it`);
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
	if (await overDailyLimit(env, claims.repository_owner_id, now)) return json(429, `daily limit reached for ${claims.repository_owner}; limit: 0 until tomorrow (UTC)`);

	const res = await fetchImpl(`${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
		body: JSON.stringify(body),
	});
	return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } });
}

export default { fetch: (request, env) => handle(request, env) };
