// GitHub sign-in and the pass holder's dashboard: pass status, a subscribe button, usage charts and connected repositories.
// Sign-in uses a GitHub OAuth App (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET); the session is an HMAC-signed cookie
// (SESSION_SECRET) listing the accounts the user may manage: their own, and organizations where they are an admin.
// The GitHub token is used once at sign-in and never stored.

import { esc, page, passCall, passConfig, php, signInReady, viewOf } from './pass.js';
import { avatar } from './avatar.js';
import { areaChart, barChart, calendar, calendarLegend, hasActivity, series } from './charts.js';
import { accountLink, alert, badge, button, card, linkButton, meter, stat, table, td, th, tr } from './ui.js';

const SESSION = '__Host-aninipot';
const STATE = '__Host-aninipot-state';
const SESSION_HOURS = 2;
const MAX_ACCOUNTS = 20; // the user plus 19 organizations: bounds the cookie size and the store calls per page
const enc = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const when = (t) => (!Number.isFinite(t) ? 'never' : `${new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
const count = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const gh = { 'user-agent': 'aninipot-relay', accept: 'application/vnd.github+json' };
const heading = (text) => `<div class="flex flex-col gap-2"><h1 class="text-2xl font-semibold tracking-tight">${text}</h1></div>`;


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

/** The subscribe / add-days form for one account. `back` is 'dashboard' so the checkout returns here. */
function subscribeForm(cfg, account, active) {
	return `<form method="post" action="/pass"><input type="hidden" name="account" value="${esc(account.login)}"><input type="hidden" name="account_id" value="${esc(account.id)}"><input type="hidden" name="back" value="dashboard">${button(`${active ? `Add ${cfg.days} days` : 'Subscribe'}: ${php(cfg.price)}`)}</form>`;
}

/** Handle /login, /auth/callback, /logout, /dashboard and /dashboard/repo. Returns null for other paths. */
export async function handleDashboard(request, env, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const url = new URL(request.url);
	if (!['/login', '/auth/callback', '/logout', '/dashboard', '/dashboard/repo'].includes(url.pathname)) return null;
	const cfg = passConfig(env);
	const view = viewOf(request);
	const pg = (t, b, s, user = null) => page(t, b, s, { dashboard: true, user, wide: t === 'Dashboard', ...view });
	if (!signInReady(env) || !cfg || !env.QUOTA) return pg('Dashboard', `${heading('Dashboard')}<p>Sign-in is not available on this relay.</p>`, 503);
	const base = `${url.protocol}//${url.host}`;

	if (url.pathname === '/login') {
		const state = b64u(crypto.getRandomValues(new Uint8Array(24)));
		const to = new URL('https://github.com/login/oauth/authorize');
		to.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: `${base}/auth/callback`, scope: 'read:org', state });
		return redirect(to.toString(), setCookie(STATE, state, 600));
	}

	if (url.pathname === '/auth/callback') {
		const state = cookie(request, STATE);
		const fail = (msg, status) => pg('Sign in', `${heading('Sign in')}${alert('error', esc(msg))}${linkButton('/login', 'Try again', { variant: 'outline' })}`, status);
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

	// Sign-out is a POST from this site, so a link elsewhere or a prefetch cannot sign the user out. A GET only goes back.
	if (url.pathname === '/logout') {
		if (request.method !== 'POST') return redirect('/dashboard');
		if (!sameOrigin(request, url)) return pg('Dashboard', '<p>Refused: not sent from this relay.</p>', 403);
		return redirect('/dashboard', setCookie(SESSION, '', 0));
	}

	const session = await readSession(env, request, now);
	if (!session) {
		if (request.method !== 'GET') return pg('Dashboard', '<p>Sign in first.</p>', 401);
		return pg('Dashboard', `${heading('Aninipot relay dashboard')}<p class="text-muted-foreground">Sign in with the GitHub account that owns your repositories, or that administers their organization.</p>${linkButton('/login', 'Sign in with GitHub')}<p class="text-sm text-muted-foreground">At sign-in the relay reads your user ID and the organizations you administer. It does not keep your GitHub token.</p>`);
	}
	const mine = (id) => session.accounts.find((a) => a.id === String(id));
	const user = session.accounts[0]; // the signed-in user's own account, always first

	if (url.pathname === '/dashboard/repo' && request.method === 'POST') {
		if (!sameOrigin(request, url)) return pg('Dashboard', '<p>Refused: not sent from this relay.</p>', 403, user);
		const form = await request.formData();
		const account = mine(form.get('account'));
		if (!account) return pg('Dashboard', '<p>You cannot manage that account.</p>', 403, user);
		const repo = String(form.get('repo') ?? '');
		const action = form.get('action');
		if (!/^\d+$/.test(repo) || !['connect', 'disconnect'].includes(action)) return pg('Dashboard', '<p>Unknown repository or action.</p>', 400, user);
		await passCall(env, 'connect', { owner: account.id, repoId: repo, off: action === 'disconnect' });
		return redirect(`/dashboard?account=${encodeURIComponent(account.id)}`);
	}

	if (url.pathname !== '/dashboard' || request.method !== 'GET') return pg('Dashboard', '<p>Not found.</p>', 404, user);

	// The account shown: the one named in ?account= when the session holds it, else the first (the user's own).
	const selected = mine(url.searchParams.get('account')) ?? session.accounts[0];
	const passes = await Promise.all(session.accounts.map(async (a) => (await passCall(env, 'get', { owner: a.id })).until ?? 0));
	const untilOf = (a) => passes[session.accounts.indexOf(a)];
	const until = untilOf(selected);
	const active = until > now;
	const usage = await passCall(env, 'usage', { owner: selected.id, now });
	const today = Number(usage.today) || 0;
	const todayTokens = Number(usage.todayTokens) || 0;
	const repos = usage.repos ?? {};
	const days = usage.days ?? {};
	const usageView = { today, todayTokens, days };
	const window30 = series(usageView, now, 30);
	const window371 = series(usageView, now, 371);
	const tokens30 = window30.reduce((sum, p) => sum + p.t, 0);
	const limit = active ? cfg.daily : Number(env.DAILY_LIMIT || 50);
	const left = Math.max(0, limit - today);
	const daysLeft = active ? Math.ceil((until - now) / 86400) : 0;
	const rows = Object.entries(repos)
		.sort(([, x], [, y]) => (Number(y.last) || 0) - (Number(x.last) || 0))
		.map(([id, r]) => {
			const verb = r.off ? 'Reconnect' : 'Disconnect';
			return tr([
				td(`${esc(r.name)}${r.public ? '' : ' (private)'}`),
				td(badge(r.off ? 'Disconnected' : 'Connected', r.off ? 'muted' : 'success')),
				td(`${count(r.t)} / ${cfg.repo}`),
				td(count(r.n)),
				td(count(r.tk)),
				td(when(r.last)),
				td(`<form method="post" action="/dashboard/repo"><input type="hidden" name="account" value="${esc(selected.id)}"><input type="hidden" name="repo" value="${esc(id)}"><input type="hidden" name="action" value="${r.off ? 'connect' : 'disconnect'}">${button(verb, { variant: 'outline', attrs: `aria-label="${verb} ${esc(r.name)}"` })}</form>`),
			]);
		})
		.join('');
	const connected = Object.values(repos).filter((r) => !r.off).length;

	const accountList = (label) => `<nav aria-label="${label}" class="flex flex-col gap-1">${session.accounts.map((a) => accountLink(a, untilOf(a) > now, a.id === selected.id)).join('')}</nav>`;
	const chartBox = (inner, name) => `<div role="region" aria-label="${esc(name)}" tabindex="0" class="overflow-x-auto rounded-md">${inner}</div>`;
	const empty = '<p class="text-sm text-muted-foreground">Usage history starts with your next review.</p>';
	const reqChart = hasActivity(window30) ? chartBox(barChart(`req-${selected.id}`, window30, { title: 'Requests per day, last 30 days', desc: `${window30.reduce((s, p) => s + p.r, 0)} requests in the last 30 days, UTC days.` }), 'Requests per day, last 30 days') : empty;
	const tokChart = hasActivity(window30) ? chartBox(areaChart(`tok-${selected.id}`, window30, { title: 'Tokens per day, last 30 days', desc: `${count(tokens30)} tokens in the last 30 days, UTC days.` }), 'Tokens per day, last 30 days') : empty;
	const cal = hasActivity(window371) ? calendar(`cal-${selected.id}`, usageView, now) : null;
	const calBlock = cal ? `<div class="flex flex-col gap-3">${chartBox(cal.svg, 'Requests per day, last 53 weeks')}${calendarLegend()}</div>` : empty;

	const thanks = url.searchParams.get('paid') === '1' ? alert('success', 'Thank you. A payment can take a minute to show; reload the page.') : '';
	const cardHead = `<div class="flex flex-wrap items-center justify-between gap-4"><div class="flex min-w-0 items-center gap-4">${avatar(selected.login, 'size-12 shrink-0')}<div class="flex min-w-0 flex-col gap-1"><h2 id="acct-${esc(selected.id)}" class="truncate text-xl font-semibold tracking-tight">${esc(selected.login)}</h2><div class="flex flex-wrap items-center gap-2">${badge(active ? 'Active' : 'No pass', active ? 'success' : 'muted')}<span class="text-sm text-muted-foreground">${active ? `Pass active until <strong>${when(until)}</strong>, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.` : 'No active pass: reviews run on the free limits.'}</span></div></div></div></div>`;
	const kpis = [
		stat('Requests today', `${count(today)} of ${count(limit)}`, `${count(left)} left, resets 00:00 UTC`),
		stat('Tokens today', count(todayTokens), 'All repositories, UTC day'),
		stat('Tokens, last 30 days', count(tokens30), 'UTC days, today included'),
		stat('Active repositories', count(connected), `${count(Object.keys(repos).length - connected)} disconnected`),
		stat('Days left', count(daysLeft), active ? `Pass ends ${when(until).slice(0, 10)}` : 'No pass'),
	].join('');

	const body = `<div class="flex flex-col gap-6"><h1 class="text-2xl font-semibold tracking-tight">Dashboard</h1>${thanks}</div>
<details class="rounded-md border md:hidden"><summary class="flex cursor-pointer items-center justify-between gap-2 rounded-md px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Account: ${esc(selected.login)}</summary><div class="border-t p-2">${accountList('Accounts, menu')}</div></details>
<div class="md:grid md:grid-cols-[14rem_minmax(0,1fr)] md:items-start md:gap-8">
<aside class="hidden md:block">${accountList('Accounts')}</aside>
<div class="flex min-w-0 flex-col gap-6">
<section aria-labelledby="acct-${esc(selected.id)}" class="rounded-xl border bg-card text-card-foreground shadow-sm"><div class="flex flex-col gap-4 p-6">${cardHead}</div></section>
<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">${kpis}</div>
<div class="grid grid-cols-1 gap-6 xl:grid-cols-2">
${card(`<h3 class="text-base font-semibold tracking-tight">Requests per day</h3>${reqChart}`)}
${card(`<h3 class="text-base font-semibold tracking-tight">Tokens per day</h3>${tokChart}`)}
</div>
${card(`<h3 class="text-base font-semibold tracking-tight">Contribution calendar</h3>${calBlock}`)}
${card(`<div class="flex flex-col gap-3"><h3 class="text-base font-semibold tracking-tight">Connected repositories</h3>${rows ? table(`Connected repositories for ${esc(selected.login)}`, tr([th('Repository'), th('Status'), th('Today'), th('Total'), th('Tokens'), th('Last used'), th('Action')]), rows) : '<p class="text-sm text-muted-foreground">None yet. A repository connects the first time it runs an Aninipot review through the relay with a pass: see <a href="https://aice09.github.io/aninipot/hosted/">set up the hosted relay</a>.</p>'}</div><p class="text-sm text-muted-foreground">The pass does not apply to a disconnected repository: its reviews run as if there were no pass.</p>`)}
${card(`<div class="flex flex-col gap-3"><h3 class="text-base font-semibold tracking-tight">Billing</h3><p class="text-sm">${php(cfg.price)} for ${cfg.days} days. The pass does not renew by itself: buy another before it ends, and the days add up.</p>${cfg.live ? '' : `<p class="text-sm text-muted-foreground">${badge('Test mode', 'warning')} No real money is taken.</p>`}</div>${subscribeForm(cfg, selected, active)}`)}
</div></div>`;
	// The usage numbers are for the holder, not the public: only this signed-in page shows them.
	return pg('Dashboard', body, 200, user);
}
