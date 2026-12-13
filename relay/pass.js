// Paid relay pass: PayMongo Checkout sells N days of higher relay limits for one GitHub account.
// The pass is keyed by the GitHub owner ID, which the OIDC token proves on each review; dashboard.js adds GitHub sign-in to manage it.
// Anyone may buy a pass for any account (a gift); that grants nothing to the buyer.

import css from './ui-css.js';
import { alert, badge, button, card, cardContent, input, label, link, noticeFor, shell, table, td, th, tr } from './ui.js';
import { esc } from './html.js';
import { themeOf } from './theme.js';

export { esc };
const PAYMONGO = 'https://api.paymongo.com/v1';
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const MAX_REPOS = 50; // repositories remembered per pass holder; the least recently used drops off
const MAX_DAYS = 400; // days of usage history kept per pass holder; older days are dropped
// Pages load no script, style sheet or image from elsewhere: scripts and avatars come from this origin ('self').
// The one script is /assets/app.js (progressive enhancement: menus and motion); no inline script runs.
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self' https://*.paymongo.com; frame-ancestors 'none'; base-uri 'none'";

/**
 * What every page needs from the request: the theme cookie, the path to return to from the theme toggle (without a notice,
 * so the notice is shown once), and the notice token (ui.js noticeFor decides what it says; an unknown token shows nothing).
 */
export const viewOf = (request) => {
	const u = new URL(request.url);
	const notice = u.searchParams.get('notice');
	u.searchParams.delete('notice');
	return { theme: themeOf(request), back: `${u.pathname}${u.search}`, notice };
};
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** True when GitHub sign-in for the dashboard is configured (dashboard.js). */
export const signInReady = (env) => Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && String(env.SESSION_SECRET ?? '').length >= 32);

/** Pass settings from Worker vars; null when payments are not configured. */
export function passConfig(env) {
	if (!env.PAYMONGO_SECRET_KEY || !env.PAYMONGO_WEBHOOK_SECRET) return null;
	const price = Number(env.PASS_PRICE || 14900); // centavos
	const days = Number(env.PASS_DAYS || 30);
	const daily = Number(env.PAID_DAILY_LIMIT || 300);
	const repo = Number(env.PAID_REPO_LIMIT || 100);
	if (![price, days, daily, repo].every((n) => Number.isInteger(n) && n > 0) || price < 2000) return null;
	return { price, days, daily, repo, live: env.PAYMONGO_SECRET_KEY.startsWith('sk_live_'), methods: String(env.PASS_METHODS || 'card,gcash,paymaya').split(',').map((s) => s.trim()).filter(Boolean) };
}

/**
 * Verify a Paymongo-Signature header ("t=<unix>,te=<test hmac>,li=<live hmac>").
 * hmac = HMAC-SHA256(webhook secret, `${t}.${rawBody}`), hex. The mode comes from our own key, never from the body.
 */
export async function verifySignature(header, rawBody, secret, live) {
	if (!header || !secret) return false;
	const parts = Object.fromEntries(String(header).split(',').map((kv) => [kv.slice(0, kv.indexOf('=')).trim(), kv.slice(kv.indexOf('=') + 1).trim()]));
	const given = live ? parts.li : parts.te;
	if (!parts.t || !given) return false;
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${parts.t}.${rawBody}`)));
	if (expected.length !== given.length) return false;
	let diff = 0;
	for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
	return diff === 0;
}

const passes = (env) => env.QUOTA.get(env.QUOTA.idFromName('passes'));
export async function passCall(env, path, body) {
	const res = await passes(env).fetch(`https://quota/pass/${path}`, { method: 'POST', body: JSON.stringify(body) });
	return res.json();
}
/** The owner's pass: { until (unix seconds, 0 for none), key (its Gemini key, if one was made), off (the repository was disconnected) }. */
export const passInfo = async (env, ownerId, repoId) => passCall(env, 'get', { owner: String(ownerId), ...(repoId ? { repo: String(repoId) } : {}) });
export const passUntil = async (env, ownerId) => (await passInfo(env, ownerId)).until || 0;

/** Durable Object side: read or extend a pass. Extending is idempotent per checkout session. */
export async function passStore(storage, path, body) {
	const key = `p:${body.owner}`;
	if (path === 'get') {
		const rec = await storage.get(key);
		const repos = (await storage.get(`u:${body.owner}`))?.repos ?? {};
		const off = body.repo ? Boolean(Object.hasOwn(repos, body.repo) && repos[body.repo].off) : false;
		return { until: rec?.until ?? 0, key: rec?.key ?? null, off };
	}
	if (path === 'setkey' || path === 'dropkey') {
		const rec = await storage.get(key);
		if (!rec) return { ok: false };
		await storage.put(key, path === 'setkey' ? { ...rec, key: body.key } : { until: rec.until, login: rec.login });
		return { ok: true };
	}
	// Owners whose pass has ended but who still hold a key: the cron deletes those keys.
	if (path === 'expired') {
		const out = [];
		for (const [k, rec] of await storage.list({ prefix: 'p:' })) if (rec.key && rec.until <= body.now) out.push(k.slice(2));
		return { owners: out };
	}
	// Where a pass is used: kept per owner in the passes instance (never reset daily), apart from the key.
	if (path === 'use') {
		const u = (await storage.get(`u:${body.owner}`)) ?? { repos: {} };
		const day = new Date(body.now * 1000).toISOString().slice(0, 10);
		const r = Object.hasOwn(u.repos, body.repoId) ? u.repos[body.repoId] : { n: 0 };
		const tokens = Number(body.tokens) || 0;
		u.repos[body.repoId] = { ...r, name: body.repo, public: body.public, n: r.n + 1, last: body.now, d: day, t: r.d === day ? (r.t ?? 0) + 1 : 1, tk: (r.tk ?? 0) + tokens };
		const ids = Object.keys(u.repos);
		// Drop the least recently used, keeping disconnected ones so a disconnect is not undone silently.
		const pool = ids.filter((id) => !u.repos[id].off);
		if (ids.length > MAX_REPOS) delete u.repos[(pool.length ? pool : ids).reduce((a, b) => (u.repos[a].last <= u.repos[b].last ? a : b))];
		// Per-day history: 'YYYY-MM-DD' keys sort by date, so the oldest are the first ones.
		const days = { ...(u.days ?? {}) };
		days[day] = { r: (days[day]?.r ?? 0) + 1, t: (days[day]?.t ?? 0) + tokens };
		const keys = Object.keys(days).sort();
		for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete days[k];
		await storage.put(`u:${body.owner}`, { repos: u.repos, day, today: u.day === day ? (u.today ?? 0) + 1 : 1, days });
		return { ok: true };
	}
	if (path === 'usage') {
		const u = await storage.get(`u:${body.owner}`);
		const day = new Date(body.now * 1000).toISOString().slice(0, 10);
		const repos = Object.fromEntries(Object.entries(u?.repos ?? {}).map(([id, r]) => [id, { ...r, t: r.d === day ? r.t : 0, tk: r.tk ?? 0 }]));
		return { today: u?.day === day ? u.today : 0, todayTokens: u?.days?.[day]?.t ?? 0, repos, days: u?.days ?? {} };
	}
	// Disconnect (off) or reconnect a repository: a disconnected one runs on the free limits.
	if (path === 'connect') {
		const u = await storage.get(`u:${body.owner}`);
		if (!Object.hasOwn(u?.repos ?? {}, body.repoId)) return { ok: false };
		u.repos[body.repoId] = { ...u.repos[body.repoId], off: Boolean(body.off) };
		await storage.put(`u:${body.owner}`, u);
		return { ok: true };
	}
	if (path === 'add') {
		const marker = await storage.get(`s:${body.session}`);
		const rec = await storage.get(key);
		// A session marked by a refund (revoked) grants nothing either.
		if (marker) return { until: rec?.until ?? 0, duplicate: true, revoked: marker.revoked === true };
		const until = Math.max(body.now, rec?.until ?? 0) + body.days * 86400;
		await storage.put({ [key]: { ...rec, until, login: body.login }, [`s:${body.session}`]: { owner: body.owner, days: body.days } });
		return { until };
	}
	// A refunded checkout takes its days back. Legacy grants stored 1 and were for the configured days.
	if (path === 'revoke') {
		const marker = await storage.get(`s:${body.session}`);
		const rec = await storage.get(key);
		if (marker?.revoked) return { until: rec?.until ?? 0, duplicate: true };
		// Never granted: mark it, so a late paid event cannot grant it.
		if (!marker) {
			await storage.put(`s:${body.session}`, { revoked: true });
			return { until: rec?.until ?? 0 };
		}
		const until = rec?.until ?? 0;
		// Never extend a pass here: a pass that already ended stays as it is.
		const next = Math.min(until, Math.max(body.now, until - (marker.days ?? body.days) * 86400));
		await storage.put({ [`s:${body.session}`]: { revoked: true }, ...(rec ? { [key]: { ...rec, until: next } } : {}) });
		return { until: next };
	}
	throw new Error(`unknown pass path ${path}`);
}

/**
 * A full HTML page in the relay's shell. The Dashboard nav link appears only when sign-in is set up (dashboard: true).
 * Options: dashboard (Dashboard link, when sign-in is set up), user ({ id, login } for the navbar), theme ('light' | 'dark' from the
 * cookie, becomes the html class; none follows the OS), back (the current path, for the theme toggle), wide (dashboard width),
 * app ({ accounts, selected, user, section }: the signed-in sidebar layout, see ui.js appShell; it also loads /assets/app.js),
 * notice (a token from viewOf) and repo (the repository name a notice may name, escaped by the notice).
 */
export function page(title, body, status = 200, { dashboard = false, user = null, theme = null, back = '/pass', wide = false, app = null, notice = null, repo = '' } = {}) {
	const note = noticeFor(notice, repo);
	const script = app ? '<script type="module" src="/assets/app.js"></script>' : '';
	return new Response(`<!doctype html><html lang="en"${theme ? ` class="${theme}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Aninipot relay</title><style>${css}</style></head><body class="min-h-dvh bg-background font-sans text-foreground antialiased">${shell(body, { dashboard, user, back, wide, app, notice: note })}${script}</body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-security-policy': PAGE_CSP } });
}

/** The free and pass limits as a table (the pass page and the public /pass form). */
export function limitsTable(cfg, env) {
	return table('Free and pass limits', tr([th(''), th('Free'), th('Pass')]), [
		tr([th('Requests a day per account', 'row'), td(esc(env.DAILY_LIMIT || 50)), td(cfg.daily)]),
		tr([th('Requests a day per repository', 'row'), td(esc(env.REPO_LIMIT || 20)), td(cfg.repo)]),
		tr([th('Shared relay-wide limit', 'row'), td('yes'), td('no')]),
	].join(''));
}

export const php = (centavos) => `₱${(centavos / 100).toFixed(2)}`;

function form(cfg, env, { error = '', account = '', view = {} } = {}, status = 200) {
	const limits = limitsTable(cfg, env);
	return page('Relay pass', `<div class="flex flex-col gap-2"><h1 class="text-2xl font-semibold tracking-tight">Aninipot relay pass</h1>
<p class="text-muted-foreground">The hosted relay is free within its daily limits. A pass raises them for one GitHub account, a user or an organization, for ${cfg.days} days.</p></div>
${limits}
<p><strong>${php(cfg.price)} for ${cfg.days} days.</strong> It does not renew by itself: buy another pass before it ends, and the days add up.${cfg.live ? '' : ` ${badge('Test mode', 'warning')} <span class="text-muted-foreground">No real money is taken.</span>`}</p>
${card(cardContent(`<form method="post" action="/pass" class="flex flex-col gap-4">
${error ? alert('error', esc(error), 'account-error') : ''}
<div class="flex flex-col gap-2">${label('account', 'GitHub user or organization that owns the repositories')}
${input(`id="account" name="account" required autocomplete="off" spellcheck="false" pattern="[A-Za-z0-9][A-Za-z0-9\\-]{0,38}" value="${esc(account)}" aria-describedby="account-help"${error ? ' aria-invalid="true" aria-errormessage="account-error"' : ''}`)}
<p id="account-help" class="text-sm text-muted-foreground">For github.com/acme/app, enter <code class="font-mono">acme</code>.</p></div>
${button('Pay with PayMongo')}
</form>`))}
<p class="text-sm text-muted-foreground">Payment is handled by PayMongo (card, GCash or Maya). The relay keeps the account's ID, name and pass end date, and for each repository that uses the pass its name, request and token counts and last use, plus up to 400 days of daily totals. ${link('/pass/status', 'Check a pass')} · ${link('https://aice09.github.io/aninipot/hosted/', 'About the relay')}</p>`, status, { dashboard: signInReady(env), ...view });
}

const pmAuth = (env) => ({ authorization: `Basic ${btoa(`${env.PAYMONGO_SECRET_KEY}:`)}`, accept: 'application/json' });

/** The checkout session as PayMongo's API has it now. */
async function checkoutSession(env, id, fetchImpl) {
	const res = await fetchImpl(`${PAYMONGO}/checkout_sessions/${encodeURIComponent(id)}`, { headers: pmAuth(env) });
	if (!res.ok) throw new Error(`PayMongo HTTP ${res.status}`);
	return (await res.json()).data ?? {};
}

/** A PayMongo resource's data; {} when it does not exist (404). Other failures throw, so PayMongo retries. */
async function pmGet(env, path, fetchImpl) {
	const res = await fetchImpl(`${PAYMONGO}/${path}`, { headers: pmAuth(env) });
	if (res.status === 404) return {};
	if (!res.ok) throw new Error(`PayMongo HTTP ${res.status}`);
	return (await res.json()).data ?? {};
}

const REFUND_EVENTS = ['payment.refunded', 'payment.refund.updated'];

const GITHUB_ID_TTL = 600; // seconds: a name's account ID (or its absence) is reused for ten minutes

/** githubId, cached in the Workers Cache API under a synthetic URL on the relay host (absent outside Workers). */
async function githubId(env, name, fetchImpl, base) {
	const cache = typeof caches !== 'undefined' ? caches.default : null;
	const key = new Request(`${base}/github-id/${encodeURIComponent(name)}`);
	const hit = cache ? await cache.match(key) : null;
	if (hit) return (await hit.json()).who;
	const who = await lookupGithubId(env, name, fetchImpl);
	if (cache) await cache.put(key, Response.json({ who }, { headers: { 'cache-control': `max-age=${GITHUB_ID_TTL}` } })).catch(() => {});
	return who;
}

async function lookupGithubId(env, name, fetchImpl) {
	const res = await fetchImpl(`https://api.github.com/users/${encodeURIComponent(name)}`, { headers: { 'user-agent': 'aninipot-relay', accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) } });
	if (res.status === 404) return null;
	if (res.ok) {
		const u = await res.json();
		return { id: String(u.id), login: u.login };
	}
	// The anonymous API limit is shared by every Worker on Cloudflare's addresses. The profile picture URL
	// redirects to avatars.githubusercontent.com/u/<id> for users and organizations alike, without that limit.
	const pic = await fetchImpl(`https://github.com/${encodeURIComponent(name)}.png`, { redirect: 'manual', headers: { 'user-agent': 'aninipot-relay' } });
	if (pic.status === 404) return null;
	const id = (pic.headers.get('location') ?? '').match(/^https:\/\/avatars\.githubusercontent\.com\/u\/(\d+)\b/)?.[1];
	if (!id) throw new Error(`GitHub lookup failed (HTTP ${res.status}); try again in a few minutes`);
	return { id, login: name };
}

/** Handle /pass, /pass/status and /paymongo/webhook. Returns null for other paths. */
// sessionOf(request) -> the dashboard session or null (worker.js passes readSession; dashboard.js imports this file).
export async function handlePass(request, env, { fetchImpl = fetch, now = Date.now() / 1000, sessionOf = async () => null } = {}) {
	const url = new URL(request.url);
	if (!['/pass', '/pass/status', '/paymongo/webhook'].includes(url.pathname)) return null;
	const cfg = passConfig(env);
	const view = viewOf(request);
	const pg = (t, b, s) => page(t, b, s, { dashboard: signInReady(env), ...view });
	if (!cfg || !env.QUOTA) return pg('Relay pass', '<h1 class="text-2xl font-semibold tracking-tight">Relay pass</h1><p>Passes are not available on this relay.</p>', 503);
	const base = `${url.protocol}//${url.host}`;
	// Per-address limit on the pages that look GitHub accounts up; skipped when the Rate Limiting binding is absent (wrangler.toml).
	const limited = (url.pathname === '/pass' && request.method === 'POST') || (url.pathname === '/pass/status' && request.method === 'GET');
	if (limited && env.PASS_RATE && !(await env.PASS_RATE.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })).success) return pg('Relay pass', '<p>Too many requests, try again in a minute.</p>', 429);

	if (url.pathname === '/pass/status' && request.method === 'GET') {
		const account = url.searchParams.get('account') ?? '';
		const heading = '<h1 class="text-2xl font-semibold tracking-tight">Pass status</h1>';
		const ask = card(cardContent(`<form method="get" action="/pass/status" class="flex flex-col gap-4"><div class="flex flex-col gap-2">${label('account', 'GitHub user or organization')}${input(`id="account" name="account" required autocomplete="off" spellcheck="false" value="${esc(account)}"`)}</div>${button('Check')}</form>`));
		if (!account) return pg('Pass status', `${heading}${ask}`);
		if (!NAME.test(account)) return pg('Pass status', `${heading}${alert('error', 'That is not a GitHub name.')}${ask}`, 400);
		let who;
		try {
			who = await githubId(env, account, fetchImpl, base);
		} catch (e) {
			return pg('Pass status', `${heading}${alert('error', esc(e.message))}${ask}`, 502);
		}
		const until = who ? await passUntil(env, who.id) : 0;
		const paid = url.searchParams.get('paid') === '1' ? alert('success', 'Thank you. A payment can take a minute to show here; reload the page.') : '';
		const state = until > now ? `<p><strong>${esc(who.login)}</strong> has a pass until <strong>${new Date(until * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC</strong>.</p>` : `<p><strong>${esc(who?.login ?? account)}</strong> has no active pass. ${link('/pass', 'Buy one')}.</p>`;
		const dash = signInReady(env) ? `<p>${link('/dashboard', 'Sign in with GitHub')} to see usage and connected repositories.</p>` : '';
		return pg('Pass status', `${heading}${paid}${card(cardContent(`${state}${dash}`))}${ask}`);
	}

	if (url.pathname === '/pass' && request.method === 'GET') return form(cfg, env, { view });

	if (url.pathname === '/pass' && request.method === 'POST') {
		if (Number(request.headers.get('content-length')) > 4096) return pg('Relay pass', '<p>Request too large.</p>', 413);
		const fd = await request.formData();
		const account = String(fd.get('account') ?? '').trim();
		if (!NAME.test(account)) return form(cfg, env, { error: 'Enter a GitHub user or organization name.', account, view }, 400);
		// The dashboard sends the account ID: a signed-in user who manages that account pays for its ID, even if the name has moved.
		const sid = String(fd.get('account_id') ?? '');
		let who = /^\d+$/.test(sid) ? (await sessionOf(request))?.accounts.find((a) => a.id === sid) : undefined;
		if (!who) {
			try {
				who = await githubId(env, account, fetchImpl, base);
			} catch (e) {
				return form(cfg, env, { error: e.message, account, view }, 502);
			}
		}
		if (!who) return form(cfg, env, { error: `GitHub has no user or organization named ${account}.`, account, view }, 404);
		if (String(env.BLOCKED_OWNER_IDS ?? '').split(',').map((s) => s.trim()).includes(who.id)) return form(cfg, env, { error: `${who.login} is blocked on this relay.`, account, view }, 403);
		const res = await fetchImpl(`${PAYMONGO}/checkout_sessions`, {
			method: 'POST',
			headers: { ...pmAuth(env), 'content-type': 'application/json' },
			body: JSON.stringify({ data: { attributes: {
				line_items: [{ name: `Aninipot relay pass, ${cfg.days} days`, amount: cfg.price, currency: 'PHP', quantity: 1 }],
				payment_method_types: cfg.methods,
				description: `Relay pass for GitHub account ${who.login}`,
				send_email_receipt: true,
				show_description: true,
				show_line_items: true,
				success_url: fd.get('back') === 'dashboard' ? `${base}/dashboard?account=${encodeURIComponent(who.id)}&paid=1` : `${base}/pass/status?account=${encodeURIComponent(who.login)}&paid=1`,
				cancel_url: `${base}/pass`,
				// app tags our sessions: the PayMongo account is shared with other apps.
				metadata: { app: 'aninipot', owner_id: who.id, owner_login: who.login },
			} } }),
		});
		const out = await res.json().catch(() => ({}));
		if (!res.ok || !out?.data?.attributes?.checkout_url) return form(cfg, env, { error: 'PayMongo could not start the payment; try again later.', account, view }, 502);
		return Response.redirect(out.data.attributes.checkout_url, 303);
	}

	if (url.pathname === '/paymongo/webhook' && request.method === 'POST') {
		const raw = await request.text();
		if (raw.length > 1_000_000) return Response.json({ error: 'too large' }, { status: 413 });
		const sigHeader = request.headers.get('paymongo-signature');
		// One log line per webhook, without the signature or the body: enough to see why a pass was not granted.
		const log = (outcome, extra = {}) => console.log(JSON.stringify({ webhook: outcome, bytes: raw.length, signature_fields: String(sigHeader ?? '').split(',').map((kv) => kv.split('=')[0].trim()), ...extra }));
		if (!(await verifySignature(sigHeader, raw, env.PAYMONGO_WEBHOOK_SECRET, cfg.live))) {
			log('bad-signature');
			return Response.json({ error: 'bad signature' }, { status: 401 });
		}
		let event;
		try {
			event = JSON.parse(raw);
		} catch {
			return Response.json({ error: 'not json' }, { status: 400 });
		}
		const attrs = event?.data?.attributes;
		if (REFUND_EVENTS.includes(attrs?.type)) {
			const ignored = (extra) => {
				log('ignored', { type: attrs.type, ...extra });
				return Response.json({ received: true, ignored: true });
			};
			if (attrs.livemode !== cfg.live) return ignored({ livemode: attrs.livemode });
			// The refund event names the payment (or is the payment); the checkout and account come from PayMongo's API.
			const res = attrs.data ?? {};
			const payId = String(res.id).startsWith('pay_') ? res.id : res.attributes?.payment_id;
			if (!/^pay_\w+$/.test(String(payId))) return ignored({ payment: null });
			let payment;
			try {
				payment = await pmGet(env, `payments/${encodeURIComponent(payId)}`, fetchImpl);
			} catch (e) {
				log('lookup-failed', { payment: payId, error: e.message });
				return Response.json({ error: 'lookup failed, retry' }, { status: 502 }); // PayMongo retries
			}
			const pa = payment.attributes ?? {};
			// Refunded: the payment's status says so, or a refund that did not fail. A failed refund changes nothing.
			const refunded = pa.status === 'refunded' || (Array.isArray(pa.refunds) && pa.refunds.some((r) => r?.attributes?.status !== 'failed'));
			if (!refunded || !/^pi_\w+$/.test(String(pa.payment_intent_id))) return ignored({ payment: payId, refunded });
			let found;
			try {
				found = await pmGet(env, `checkout_sessions?payment_intent_id=${encodeURIComponent(pa.payment_intent_id)}`, fetchImpl);
			} catch (e) {
				log('lookup-failed', { payment: payId, error: e.message });
				return Response.json({ error: 'lookup failed, retry' }, { status: 502 });
			}
			const fm = found.attributes?.metadata ?? {};
			if (fm.app !== 'aninipot' || !/^\d+$/.test(String(fm.owner_id)) || !/^cs_\w+$/.test(String(found.id))) return ignored({ payment: payId, app: fm.app ?? null });
			const r = await passCall(env, 'revoke', { owner: String(fm.owner_id), session: found.id, days: cfg.days, now });
			log(r.duplicate ? 'duplicate-refund' : 'revoked', { session: found.id, owner: String(fm.owner_id), until: r.until });
			return Response.json({ received: true, until: r.until });
		}
		const session = attrs?.data;
		const meta = session?.attributes?.metadata ?? {};
		// Other apps' payments on the shared account, and other event types, are acknowledged and ignored.
		if (attrs?.type !== 'checkout_session.payment.paid' || meta.app !== 'aninipot' || attrs.livemode !== cfg.live) {
			log('ignored', { type: attrs?.type, app: meta.app ?? null, livemode: attrs?.livemode });
			return Response.json({ received: true, ignored: true });
		}
		if (!/^cs_\w+$/.test(String(session.id))) {
			log('ignored', { session: null });
			return Response.json({ received: true, ignored: true });
		}
		// The event only says which checkout to look at: the payment and the account come from PayMongo's API.
		// (A real checkout_session.payment.paid event carried no paid payment in session.attributes.payments.)
		let api;
		try {
			api = await checkoutSession(env, session.id, fetchImpl);
		} catch (e) {
			log('lookup-failed', { session: session.id, error: e.message });
			return Response.json({ error: 'lookup failed, retry' }, { status: 502 }); // PayMongo retries
		}
		const ameta = api.attributes?.metadata ?? {};
		const paid = (api.attributes?.payments ?? []).find((p) => p?.attributes?.status === 'paid');
		if (!paid || paid.attributes.amount !== cfg.price || paid.attributes.currency !== 'PHP' || ameta.app !== 'aninipot' || !/^\d+$/.test(String(ameta.owner_id))) {
			log('ignored', { session: session.id, paid: Boolean(paid), amount: paid?.attributes?.amount ?? null, currency: paid?.attributes?.currency ?? null, app: ameta.app ?? null, payments: (api.attributes?.payments ?? []).length, event_session_keys: Object.keys(session.attributes ?? {}) });
			return Response.json({ received: true, ignored: true });
		}
		const r = await passCall(env, 'add', { owner: String(ameta.owner_id), login: String(ameta.owner_login ?? ''), session: session.id, days: cfg.days, now });
		log(r.revoked ? 'refunded-before-paid' : r.duplicate ? 'duplicate' : 'granted', { session: session.id, owner: String(ameta.owner_id), until: r.until });
		return Response.json({ received: true, until: r.until });
	}

	return pg('Relay pass', '<p>Not found.</p>', 404);
}
