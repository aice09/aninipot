// Per-account Gemini keys: each pass holder gets its own key in the paid Google Cloud project (GCP_PROJECT),
// created on its first review and deleted by the daily cron after the pass ends. The key never leaves the relay.
// Quota is per project, so a key adds no capacity: it gives per-account usage in Cloud Monitoring and lets one
// account be cut off without touching the others. Needs the GCP_SERVICE_ACCOUNT secret (a JSON key of a
// service account with only the API Keys Admin role on that project).

const APIKEYS = 'https://apikeys.googleapis.com/v2';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = (s) => new TextEncoder().encode(s);

/** keyId Google accepts: [a-z]([a-z0-9-]{0,61}[a-z0-9])? */
export const keyId = (owner) => `aninipot-owner-${owner}`;

export function keysConfig(env) {
	if (!env.GCP_SERVICE_ACCOUNT || !env.GCP_PROJECT) return null;
	let sa;
	try {
		sa = JSON.parse(env.GCP_SERVICE_ACCOUNT);
	} catch {
		return null;
	}
	if (!sa.client_email || !sa.private_key) return null;
	return { sa, project: env.GCP_PROJECT };
}

let cached = { token: '', exp: 0 };

/** OAuth access token for the service account (JWT bearer grant), cached until a minute before it expires. */
export async function accessToken(sa, fetchImpl, now) {
	if (cached.token && cached.exp - 60 > now && cached.email === sa.client_email) return cached.token;
	const header = b64url(text(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
	const claims = b64url(text(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: TOKEN_URL, iat: Math.floor(now), exp: Math.floor(now) + 3600 })));
	const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
	const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
	const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, text(`${header}.${claims}`)));
	const res = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${sig}` }) });
	const out = await res.json().catch(() => ({}));
	if (!res.ok || !out.access_token) throw new Error(`Google token: HTTP ${res.status} ${out.error ?? ''}`.trim());
	cached = { token: out.access_token, exp: Math.floor(now) + (out.expires_in ?? 3600), email: sa.client_email };
	return cached.token;
}

async function gapi(cfg, method, path, { fetchImpl, now, body } = {}) {
	const token = await accessToken(cfg.sa, fetchImpl, now);
	const res = await fetchImpl(`${APIKEYS}/${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const out = await res.json().catch(() => ({}));
	return { status: res.status, ok: res.ok, out };
}

/**
 * Create (or recover) the owner's key and return its key string. keyId is fixed per owner, so a race or a retry
 * finds the existing key (409) instead of making a second one; a key deleted when an earlier pass ended is undeleted.
 */
export async function createKey(cfg, owner, { fetchImpl = fetch, now = Date.now() / 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	const base = `projects/${cfg.project}/locations/global/keys`;
	const id = keyId(owner);
	const made = await gapi(cfg, 'POST', `${base}?keyId=${id}`, { fetchImpl, now, body: { displayName: `Aninipot relay pass, GitHub account ${owner}`, restrictions: { apiTargets: [{ service: 'generativelanguage.googleapis.com' }] } } });
	if (made.status === 409) {
		const un = await gapi(cfg, 'POST', `${base}/${id}:undelete`, { fetchImpl, now, body: {} });
		if (un.ok) await waitDone(cfg, un.out, { fetchImpl, now, sleep });
	} else if (!made.ok) throw new Error(`create key: HTTP ${made.status} ${made.out?.error?.message ?? ''}`.trim());
	else await waitDone(cfg, made.out, { fetchImpl, now, sleep });
	const ks = await gapi(cfg, 'GET', `${base}/${id}/keyString`, { fetchImpl, now });
	if (!ks.ok || !ks.out.keyString) throw new Error(`key string: HTTP ${ks.status}`);
	return ks.out.keyString;
}

// Key creation is a long-running operation; it usually finishes in a second or two.
async function waitDone(cfg, op, { fetchImpl, now, sleep }) {
	for (let i = 0; i < 8 && op && !op.done; i++) {
		await sleep(500 * (i + 1));
		op = (await gapi(cfg, 'GET', op.name, { fetchImpl, now })).out;
	}
	if (op?.error) throw new Error(`key operation: ${op.error.message ?? 'failed'}`);
	if (!op?.done) throw new Error('key operation did not finish in time');
}

/** Delete the owner's key. Google keeps a deleted key 30 days, so a returning buyer gets it undeleted. 404 counts as done. */
export async function deleteKey(cfg, owner, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const r = await gapi(cfg, 'DELETE', `projects/${cfg.project}/locations/global/keys/${keyId(owner)}`, { fetchImpl, now });
	if (!r.ok && r.status !== 404) throw new Error(`delete key: HTTP ${r.status}`);
}

export const _resetTokenCache = () => (cached = { token: '', exp: 0 });
