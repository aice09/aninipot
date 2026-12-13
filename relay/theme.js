// Light/dark theme: a cookie the user sets with the navbar toggle (POST /theme). With no cookie the CSS follows prefers-color-scheme.
import { esc } from './html.js';

const YEAR = 31536000;
const cookieValue = (request, name) => {
	for (const part of (request.headers.get('cookie') ?? '').split(';')) {
		const i = part.indexOf('=');
		if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
	}
	return null;
};

/** 'light' | 'dark' from the cookie, or null when the visitor has not chosen one. */
export const themeOf = (request) => {
	const t = cookieValue(request, 'theme');
	return t === 'light' || t === 'dark' ? t : null;
};

/**
 * Where to go back to: a same-origin path only. Resolving the value (not just checking its prefix) rejects
 * "/\evil.test" and "//evil.test", which browsers read as another host.
 */
export function safeBack(back, base) {
	try {
		const u = new URL(String(back ?? ''), base);
		// The pathname check catches dot segments such as "/..//evil.test", which resolve to "//evil.test".
		if (u.origin !== base || !String(back).startsWith('/') || u.pathname.startsWith('//')) return '/dashboard';
		return `${u.pathname}${u.search}`;
	} catch {
		return '/dashboard';
	}
}

/**
 * The navbar theme switch, shadcn Switch markup (role="switch") between a sun and a moon. Without JavaScript a switch is a
 * submit button: two are rendered and CSS shows the one for the effective theme, so a visitor without a cookie still gets the
 * right one. Off (light) submits "dark"; on (dark) submits "light". Each button has exactly one base display class
 * (inline-flex or hidden); `show` adds the dark: variant that swaps it. `back` is the page to return to.
 */
export function themeToggle(back) {
	const ico = (path) => `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" class="size-4 text-muted-foreground" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
	const sun = ico('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>');
	const moon = ico('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>');
	const sw = (on, show) => {
		const state = on ? 'checked' : 'unchecked';
		return `<button type="submit" name="theme" value="${on ? 'light' : 'dark'}" role="switch" aria-checked="${on}" aria-label="Dark theme" title="${on ? 'Switch to light theme' : 'Switch to dark theme'}" data-slot="switch" data-state="${state}" class="${show} h-[1.15rem] w-8 shrink-0 cursor-pointer items-center rounded-full border border-transparent shadow-xs transition-all ${on ? 'bg-primary' : 'bg-input dark:bg-input/80'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-muted-foreground"><span data-slot="switch-thumb" data-state="${state}" class="pointer-events-none block size-4 rounded-full ring-0 transition-transform ${on ? 'translate-x-[calc(100%-2px)] bg-background dark:bg-primary-foreground' : 'translate-x-0 bg-background dark:bg-foreground'}"></span></button>`;
	};
	return `<form method="post" action="/theme" class="inline-flex items-center gap-2"><input type="hidden" name="back" value="${esc(back)}">${sun}${sw(true, 'hidden dark:inline-flex')}${sw(false, 'inline-flex dark:hidden')}${moon}</form>`;
}

/** The theme cookie that a POST /theme sets. */
export const themeCookie = (theme) => `theme=${theme}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${YEAR}`;

const plain = (status, text) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });

/** POST /theme: store the chosen theme and go back. Same-origin POSTs only, like the other forms. Available with or without sign-in. */
export async function handleTheme(request) {
	const url = new URL(request.url);
	const base = `${url.protocol}//${url.host}`;
	if (request.method !== 'POST') return plain(405, 'Method not allowed');
	if (request.headers.get('origin') !== base) return plain(403, 'Refused: not sent from this relay.');
	if (Number(request.headers.get('content-length')) > 4096) return plain(413, 'Request too large.');
	let form;
	try {
		form = await request.formData();
	} catch {
		return plain(400, 'Bad request.');
	}
	const theme = form.get('theme');
	if (theme !== 'light' && theme !== 'dark') return plain(400, 'Unknown theme.');
	// Back to the same page with a notice token (ui.js noticeFor); the token is ours, never the visitor's text.
	const to = new URL(safeBack(form.get('back'), base), base);
	to.searchParams.set('notice', `theme-${theme}`);
	return new Response(null, { status: 303, headers: { location: `${to.pathname}${to.search}`, 'set-cookie': themeCookie(theme) } });
}
