// GitHub sign-in and the pass holder's dashboard: pass status, a subscribe button, usage charts, connected repositories and the
// pass page. Sign-in uses a GitHub OAuth App (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET); the session is an HMAC-signed cookie
// (SESSION_SECRET) listing the accounts the user may manage: their own, and organizations where they are an admin.
// The GitHub token is used once at sign-in and never stored.

import { esc, limitsTable, page, passCall, passConfig, php, signInReady, viewOf } from './pass.js';
import { avatar } from './avatar.js';
import { areaChart, barChart, calendar, calendarLegend, hasActivity, series } from './charts.js';
import { alert, badge, button, card, cardContent, cardFooter, cardHeader, confirmDisclosure, empty, link, linkButton, meter, stat, table, td, th, tr } from './ui.js';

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
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;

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
	return `<form method="post" action="/pass">${hidden('account', account.login)}${hidden('account_id', account.id)}${hidden('back', 'dashboard')}${button(`${active ? `Add ${cfg.days} days` : 'Subscribe'}: ${php(cfg.price)}`)}</form>`;
}

/** Each account's pass end (unix seconds, 0 for none), in the session's order. */
const untilsOf = (env, session) => Promise.all(session.accounts.map(async (a) => (await passCall(env, 'get', { owner: a.id })).until ?? 0));

/** The app shell's data: every account with its pass state, the selected one and the signed-in user. */
function appOf(session, untils, now, selected, section) {
	return { accounts: session.accounts.map((a, i) => ({ ...a, active: untils[i] > now })), selected, user: session.accounts[0], section };
}

/** Handle /login, /auth/callback, /logout, /dashboard, /dashboard/pass and /dashboard/repo. Returns null for other paths. */
export async function handleDashboard(request, env, { fetchImpl = fetch, now = Date.now() / 1000 } = {}) {
	const url = new URL(request.url);
	if (!['/login', '/auth/callback', '/logout', '/dashboard', '/dashboard/pass', '/dashboard/repo'].includes(url.pathname)) return null;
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
		if (!sameOrigin(request, url)) return pg('Dashboard', `${heading('Dashboard')}${alert('error', 'Refused: not sent from this relay.')}`, 403);
		return redirect('/dashboard', setCookie(SESSION, '', 0));
	}

	const session = await readSession(env, request, now);
	if (!session) {
		if (request.method !== 'GET') return pg('Dashboard', `${heading('Dashboard')}${alert('error', 'Sign in first.')}`, 401);
		return pg('Dashboard', `${heading('Aninipot relay dashboard')}<p class="text-muted-foreground">Sign in with the GitHub account that owns your repositories, or that administers their organization.</p>${linkButton('/login', 'Sign in with GitHub')}<p class="text-sm text-muted-foreground">At sign-in the relay reads your user ID and the organizations you administer. It does not keep your GitHub token.</p>`);
	}
	const mine = (id) => session.accounts.find((a) => a.id === String(id));
	const user = session.accounts[0]; // the signed-in user's own account, always first

	// An error inside the app shell: the sidebar stays, the message is a destructive alert the screen reader is told about.
	const failed = async (msg, status, selected = user) => {
		const untils = await untilsOf(env, session);
		return page('Dashboard', `${heading('Dashboard')}${alert('error', esc(msg))}`, status, { dashboard: true, user, app: appOf(session, untils, now, selected, 'dashboard'), ...view });
	};

	if (url.pathname === '/dashboard/repo' && request.method === 'POST') {
		if (!sameOrigin(request, url)) return failed('Refused: not sent from this relay.', 403);
		const form = await request.formData();
		const account = mine(form.get('account'));
		if (!account) return failed('You cannot manage that account.', 403);
		const repo = String(form.get('repo') ?? '');
		const action = form.get('action');
		if (!/^\d+$/.test(repo) || !['connect', 'disconnect'].includes(action)) return failed('Unknown repository or action.', 400, account);
		const res = await passCall(env, 'connect', { owner: account.id, repoId: repo, off: action === 'disconnect' });
		if (!res.ok) return failed('That repository is not one of this account’s repositories.', 404, account);
		// The notice names the repository from the account's own usage record (see the GET below); the URL carries only its number.
		const notice = action === 'disconnect' ? 'disconnected' : 'reconnected';
		return redirect(`/dashboard?account=${encodeURIComponent(account.id)}&notice=${notice}&repo=${repo}`);
	}

	if (!['/dashboard', '/dashboard/pass'].includes(url.pathname) || request.method !== 'GET') return failed('Not found.', 404);

	// The account shown: the one named in ?account= when the session holds it, else the first (the user's own).
	const selected = mine(url.searchParams.get('account')) ?? session.accounts[0];
	const untils = await untilsOf(env, session);
	const untilOf = (a) => untils[session.accounts.indexOf(a)];
	const until = untilOf(selected);
	const active = until > now;
	const daysLeft = active ? Math.ceil((until - now) / 86400) : 0;
	const app = (section) => appOf(session, untils, now, selected, section);

	if (url.pathname === '/dashboard/pass') {
		const statusText = active ? `<p>Active until <strong>${when(until)}</strong>, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.</p>` : '<p>No active pass: reviews run on the free limits.</p>';
		const statusCard = card(`${cardHeader('Pass status', `For ${esc(selected.login)}.`)}${cardContent(`<div class="flex flex-wrap items-center gap-2">${badge(active ? 'Active' : 'No pass', active ? 'success' : 'muted')}</div>${statusText}`)}${cardFooter(link(`/pass/status?account=${encodeURIComponent(selected.login)}`, 'Public status page'))}`);
		const includesCard = card(`${cardHeader('What the pass includes', 'The pass applies to this account and its connected repositories.')}${cardContent(`${limitsTable(cfg, env)}<p class="text-sm text-muted-foreground">A disconnected repository runs on the free limits until it is reconnected on the dashboard.</p>`)}`);
		const buyCard = card(`${cardHeader('Buy or extend')}${cardContent(`<p class="text-sm">${php(cfg.price)} for ${cfg.days} days. The pass does not renew by itself: buy another before it ends, and the days add up.</p>${cfg.live ? '' : `<p class="text-sm text-muted-foreground">${badge('Test mode', 'warning')} No real money is taken.</p>`}<p class="text-sm text-muted-foreground">A refund ends the pass: the days that payment added are taken back, and the pass ends sooner if fewer days remain.</p>${subscribeForm(cfg, selected, active)}`)}`);
		const body = `<div class="flex flex-col gap-6"><div class="flex flex-col gap-2">${heading('Pass')}<p class="text-muted-foreground">The relay pass raises the daily limits for ${esc(selected.login)} and its repositories for ${cfg.days} days.</p></div><div class="grid grid-cols-1 gap-6 xl:grid-cols-2">${statusCard}${includesCard}</div>${buyCard}</div>`;
		return page('Pass', body, 200, { dashboard: true, user, app: app('pass'), ...view });
	}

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
	const rows = Object.entries(repos)
		.sort(([, x], [, y]) => (Number(y.last) || 0) - (Number(x.last) || 0))
		.map(([id, r]) => {
			const name = esc(r.name);
			const repoHidden = `${hidden('account', selected.id)}${hidden('repo', id)}`;
			const action = r.off
				? `<form method="post" action="/dashboard/repo">${repoHidden}${hidden('action', 'connect')}${button('Reconnect', { variant: 'outline', size: 'sm', attrs: `aria-label="Reconnect ${name}"` })}</form>`
				: confirmDisclosure({
						id: `confirm-${id}`,
						trigger: 'Disconnect',
						label: `Disconnect ${name}`,
						question: `Disconnect ${name}?`,
						detail: 'Its reviews then run on the free limits, not your pass. Reconnect any time.',
						cancelHref: `/dashboard?account=${encodeURIComponent(selected.id)}`,
						action: `<form method="post" action="/dashboard/repo">${repoHidden}${hidden('action', 'disconnect')}${button('Disconnect', { variant: 'destructive', attrs: `aria-label="Disconnect ${name}"` })}</form>`,
					});
			return tr([
				td(`${name}${r.public ? '' : ' (private)'}`),
				td(badge(r.off ? 'Disconnected' : 'Connected', r.off ? 'muted' : 'success')),
				td(`${count(r.t)} / ${cfg.repo}`),
				td(count(r.n)),
				td(count(r.tk)),
				td(when(r.last)),
				td(action),
			]);
		})
		.join('');
	const connected = Object.values(repos).filter((r) => !r.off).length;
	// The repository a notice names: its name from this account's usage record, looked up by its number (never taken from the text).
	const noticeRepo = /^\d+$/.test(url.searchParams.get('repo') ?? '') && Object.hasOwn(repos, url.searchParams.get('repo')) ? repos[url.searchParams.get('repo')].name : '';

	const chartBox = (inner, name) => `<div role="region" aria-label="${esc(name)}" tabindex="0" class="overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-muted-foreground">${inner}</div>`;
	const noUsage = empty('No usage yet', 'Usage history starts with your next review.');
	const reqTotal = window30.reduce((s, p) => s + p.r, 0);
	const reqChart = hasActivity(window30) ? chartBox(barChart(`req-${selected.id}`, window30, { title: 'Requests per day, last 30 days', desc: `${reqTotal} requests in the last 30 days, UTC days.` }), 'Requests per day, last 30 days') : noUsage;
	const tokChart = hasActivity(window30) ? chartBox(areaChart(`tok-${selected.id}`, window30, { title: 'Tokens per day, last 30 days', desc: `${count(tokens30)} tokens in the last 30 days, UTC days.` }), 'Tokens per day, last 30 days') : noUsage;
	const cal = hasActivity(window371) ? calendar(`cal-${selected.id}`, usageView, now) : null;
	const calBlock = cal ? chartBox(cal.svg, 'Requests per day, last 53 weeks') : noUsage;

	const thanks = url.searchParams.get('paid') === '1' ? alert('success', 'Thank you. A payment can take a minute to show; reload the page.') : '';
	const cardHead = `<div class="flex flex-wrap items-center justify-between gap-4"><div class="flex min-w-0 items-center gap-4">${avatar(selected.login, 'size-12 shrink-0')}<div class="flex min-w-0 flex-col gap-1"><h2 id="acct-${esc(selected.id)}" class="truncate text-xl font-semibold tracking-tight">${esc(selected.login)}</h2><div class="flex flex-wrap items-center gap-2">${badge(active ? 'Active' : 'No pass', active ? 'success' : 'muted')}<span class="text-sm text-muted-foreground">${active ? `Pass active until <strong>${when(until)}</strong>, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.` : 'No active pass: reviews run on the free limits.'}</span></div></div></div></div>`;
	const kpis = [
		stat('Requests today', `${count(today)} of ${count(limit)}`, `${count(left)} left, resets 00:00 UTC`, meter(today, limit)),
		stat('Tokens today', count(todayTokens), 'All repositories, UTC day', '', todayTokens),
		stat('Tokens, last 30 days', count(tokens30), 'UTC days, today included', '', tokens30),
		stat('Active repositories', count(connected), `${count(Object.keys(repos).length - connected)} disconnected`, '', connected),
		stat('Days left', count(daysLeft), active ? `Pass ends ${when(until).slice(0, 10)}` : 'No pass', '', daysLeft),
	].join('');

	const accountCard = card(cardContent(cardHead), `aria-labelledby="acct-${esc(selected.id)}" data-animate="in"`);
	const reqCard = card(`${cardHeader('Requests per day', 'Requests on each UTC day, last 30 days.')}${cardContent(reqChart)}${cardFooter(`${count(reqTotal)} requests in the last 30 days`)}`, 'data-animate="in"');
	const tokCard = card(`${cardHeader('Tokens per day', 'Tokens on each UTC day, last 30 days.')}${cardContent(tokChart)}${cardFooter(`${count(tokens30)} tokens in the last 30 days`)}`, 'data-animate="in"');
	const calCard = card(`${cardHeader('Contribution calendar', 'Requests per UTC day, last 53 weeks.')}${cardContent(calBlock)}${cal ? cardFooter(calendarLegend()) : ''}`, 'data-animate="in"');
	const repoCard = card(`${cardHeader('Connected repositories')}${cardContent(rows ? table(`Connected repositories for ${esc(selected.login)}`, tr([th('Repository'), th('Status'), th('Today'), th('Total'), th('Tokens'), th('Last used'), th('Action')]), rows) : empty('No repositories yet', 'A repository connects the first time it runs an Aninipot review through the relay with a pass: see <a href="https://aice09.github.io/aninipot/hosted/">set up the hosted relay</a>.'))}${cardFooter('The pass does not apply to a disconnected repository: its reviews run as if there were no pass.')}`, 'data-animate="in"');
	const billingCard = card(`${cardHeader('Billing')}${cardContent(`<p class="text-sm">${php(cfg.price)} for ${cfg.days} days. The pass does not renew by itself: buy another before it ends, and the days add up.</p>${cfg.live ? '' : `<p class="text-sm text-muted-foreground">${badge('Test mode', 'warning')} No real money is taken.</p>`}<div class="flex flex-wrap items-center gap-2">${subscribeForm(cfg, selected, active)}${linkButton(`/dashboard/pass?account=${encodeURIComponent(selected.id)}`, 'Pass details', { variant: 'outline' })}</div>`)}`, 'data-animate="in"');

	const body = `<div class="flex flex-col gap-6"><h1 class="text-2xl font-semibold tracking-tight">Dashboard</h1>${thanks}</div>
<div class="flex min-w-0 flex-col gap-6">
${accountCard}
<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">${kpis}</div>
<div class="grid grid-cols-1 gap-6 lg:grid-cols-2">${reqCard}${tokCard}</div>
${calCard}
${repoCard}
${billingCard}
</div>`;
	// The usage numbers are for the holder, not the public: only this signed-in page shows them.
	// The sidebar lists every account in the session, with its pass state; the selected one is marked.
	return page('Dashboard', body, 200, { dashboard: true, user, app: app('dashboard'), ...view, repo: noticeRepo });
}
