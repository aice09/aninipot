// GitHub sign-in and the pass holder's dashboard: pass status, a subscribe button, connected repositories and use today.
// Sign-in uses a GitHub OAuth App (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET); the session is an HMAC-signed cookie
// (SESSION_SECRET) listing the accounts the user may manage: their own, and organizations where they are an admin.
// The GitHub token is used once at sign-in and never stored.

import { esc, page, passCall, passConfig, php, signInReady } from './pass.js';

const SESSION = '__Host-aninipot';
const STATE = '__Host-aninipot-state';
const SESSION_HOURS = 8;
const MAX_ACCOUNTS = 20; // the user plus 19 organizations: bounds the cookie size and the store calls per page
const enc = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const when = (t) => `${new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const gh = { 'user-agent': 'aninipot-relay', accept: 'application/vnd.github+json' };


async function hmacKey(secret) {
	return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function makeSession(env, data, now) {
	const body = b64u(enc.encode(JSON.stringify({ ...data, exp: Math.floor(now) + SESSION_HOURS * 3600 })));
	const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET), enc.encode(body)));
	return `${body}.${b64u(sig)}`;
}

export async function readSession(env, request, now) {
	const raw = cookie(request, SESSION);
	if (!raw || !raw.includes('.')) return null;
	const [body, sig] = raw.split('.');
	try {
		if (!(await crypto.subtle.verify('HMAC', await hmacKey(env.SESSION_SECRET), unb64u(sig), enc.encode(body)))) return null;
		const s = JSON.parse(new TextDecoder().decode(unb64u(body)));
		return s.exp > now && Array.isArray(s.accounts) ? s : null;
	} catch {
		return null;
	}
}

function cookie(request, name) {
	for (const part of (request.headers.get('cookie') ?? '').split(';')) {
		const i = part.indexOf('=');
		if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
	}
	return null;
}

const setCookie = (name, value, maxAge) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
function redirect(to, ...cookies) {
	const res = new Response(null, { status: 303, headers: { location: to } });
	for (const c of cookies) res.headers.append('set-cookie', c);
	return res;
}

// A state-changing POST must come from this relay's own pages.
const sameOrigin = (request, url) => request.headers.get('origin') === `${url.protocol}//${url.host}`;

/** Handle /login, /auth/callback, /logout, /dashboard and /dashboard/repo. Returns null for other paths. */
export async function handleDashboard(request, env, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const url = new URL(request.url);
	if (!['/login', '/auth/callback', '/logout', '/dashboard', '/dashboard/repo'].includes(url.pathname)) return null;
	const cfg = passConfig(env);
	if (!signInReady(env) || !cfg || !env.QUOTA) return page('Dashboard', '<h1>Dashboard</h1><p>Sign-in is not available on this relay.</p>', 503);
	const base = `${url.protocol}//${url.host}`;

	if (url.pathname === '/login') {
		const state = b64u(crypto.getRandomValues(new Uint8Array(24)));
		const to = new URL('https://github.com/login/oauth/authorize');
		to.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: `${base}/auth/callback`, scope: 'read:org', state });
		return redirect(to.toString(), setCookie(STATE, state, 600));
	}

	if (url.pathname === '/auth/callback') {
		const state = cookie(request, STATE);
		const fail = (msg, status) => page('Sign in', `<h1>Sign in</h1><p class="err" role="alert">${esc(msg)}</p><p><a href="/login">Try again</a></p>`, status);
		if (!state || state !== url.searchParams.get('state')) return fail('The sign-in link expired or was not started here.', 400);
		const code = url.searchParams.get('code');
		if (!code) return fail('GitHub did not sign you in.', 400);
		let accounts;
		try {
			const tok = await fetchImpl('https://github.com/login/oauth/access_token', {
				method: 'POST',
				headers: { accept: 'application/json', 'content-type': 'application/json' },
				body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${base}/auth/callback` }),
			});
			const token = (await tok.json()).access_token;
			if (!token) throw new Error('GitHub refused the sign-in code');
			const auth = { ...gh, authorization: `Bearer ${token}` };
			const me = await fetchImpl('https://api.github.com/user', { headers: auth });
			if (!me.ok) throw new Error(`GitHub HTTP ${me.status}`);
			const user = await me.json();
			// Organizations that restrict OAuth Apps answer without them; the user still gets their own account.
			const orgs = await fetchImpl('https://api.github.com/user/memberships/orgs?state=active&per_page=100', { headers: auth });
			const admin = orgs.ok ? (await orgs.json()).filter((m) => m.role === 'admin').map((m) => ({ id: String(m.organization.id), login: m.organization.login })) : [];
			accounts = [{ id: String(user.id), login: user.login }, ...admin].slice(0, MAX_ACCOUNTS);
		} catch (e) {
			return fail(`Sign-in failed: ${e.message}.`, 502);
		}
		return redirect('/dashboard', setCookie(SESSION, await makeSession(env, { accounts }, now), SESSION_HOURS * 3600), setCookie(STATE, '', 0));
	}

	if (url.pathname === '/logout') return redirect('/dashboard', setCookie(SESSION, '', 0));

	const session = await readSession(env, request, now);
	if (!session) {
		if (request.method !== 'GET') return page('Dashboard', '<p>Sign in first.</p>', 401);
		return page('Dashboard', `<h1>Aninipot relay dashboard</h1><p>Sign in with the GitHub account that owns your repositories, or that administers their organization.</p><p><a href="/login">Sign in with GitHub</a></p><p class="note">At sign-in the relay reads your user ID and the organizations you administer. It does not keep your GitHub token.</p>`);
	}
	const mine = (id) => session.accounts.find((a) => a.id === String(id));

	if (url.pathname === '/dashboard/repo' && request.method === 'POST') {
		if (!sameOrigin(request, url)) return page('Dashboard', '<p>Refused: not sent from this relay.</p>', 403);
		const form = await request.formData();
		const account = mine(form.get('account'));
		if (!account) return page('Dashboard', '<p>You cannot manage that account.</p>', 403);
		await passCall(env, 'connect', { owner: account.id, repoId: String(form.get('repo') ?? ''), off: form.get('action') === 'disconnect' });
		return redirect('/dashboard');
	}

	if (url.pathname !== '/dashboard' || request.method !== 'GET') return page('Dashboard', '<p>Not found.</p>', 404);
	const cards = [];
	for (const a of session.accounts) {
		const { until } = await passCall(env, 'get', { owner: a.id });
		const active = until > now;
		const { today, repos } = await passCall(env, 'usage', { owner: a.id, now });
		const rows = Object.entries(repos)
			.sort(([, x], [, y]) => y.last - x.last)
			.map(([id, r]) => {
				const verb = r.off ? 'Reconnect' : 'Disconnect';
				return `<tr><td>${esc(r.name)}${r.public ? '' : ' (private)'}</td><td>${r.off ? 'Disconnected' : 'Connected'}</td><td>${r.t} / ${cfg.repo}</td><td>${r.n}</td><td>${when(r.last)}</td><td><form method="post" action="/dashboard/repo"><input type="hidden" name="account" value="${esc(a.id)}"><input type="hidden" name="repo" value="${esc(id)}"><input type="hidden" name="action" value="${r.off ? 'connect' : 'disconnect'}"><button type="submit" aria-label="${verb} ${esc(r.name)}">${verb}</button></form></td></tr>`;
			})
			.join('');
		const left = Math.max(0, cfg.daily - today);
		cards.push(`<section aria-labelledby="acct-${esc(a.id)}"><h2 id="acct-${esc(a.id)}">${esc(a.login)}</h2>
<p>${active ? `Pass active until <strong>${when(until)}</strong>.` : 'No active pass: reviews run on the free limits.'}</p>
${active ? `<p>Used today: <strong>${today} of ${cfg.daily}</strong> requests, <strong>${left}</strong> left (resets 00:00 UTC). Each repository: up to ${cfg.repo} a day.</p>` : ''}
<form method="post" action="/pass"><input type="hidden" name="account" value="${esc(a.login)}"><input type="hidden" name="back" value="dashboard"><button type="submit">${active ? `Add ${cfg.days} days` : 'Subscribe'}: ${php(cfg.price)}</button></form>
<h3>Connected repositories</h3>
${rows ? `<table><thead><tr><th scope="col">Repository</th><th scope="col">Status</th><th scope="col">Today</th><th scope="col">Total</th><th scope="col">Last used</th><th scope="col">Action</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>None yet. A repository connects the first time it runs an Aninipot review through the relay with a pass: see <a href="https://aice09.github.io/aninipot/hosted/">set up the hosted relay</a>.</p>'}
<p class="note">The pass does not apply to a disconnected repository: its reviews run as if there were no pass.</p></section>`);
	}
	const thanks = url.searchParams.get('paid') === '1' ? '<p>Thank you. A payment can take a minute to show; reload the page.</p>' : '';
	return page('Dashboard', `<h1>Aninipot relay dashboard</h1>${thanks}${cards.join('')}<p class="note">${cfg.live ? '' : 'Test mode: no real money is taken. '}<a href="/logout">Sign out</a></p>`);
}
