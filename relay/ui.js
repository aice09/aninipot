// shadcn/ui-style building blocks for the relay pages: plain functions that return HTML strings. No JavaScript.
// Callers escape every value they interpolate (esc() from html.js). Class strings are literals so Tailwind (relay/ui/input.css) finds them.
import css from './ui-css.js';
import { avatar } from './avatar.js';
import { esc } from './html.js';
import { themeToggle } from './theme.js';

export { css };

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const BUTTON = `inline-flex h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 text-sm font-medium shadow-xs transition-colors ${FOCUS}`;
const VARIANT = {
	default: 'bg-primary text-primary-foreground hover:bg-primary/90',
	outline: 'border border-input bg-background hover:bg-muted',
	destructive: 'bg-destructive text-white hover:bg-destructive/90',
	ghost: 'hover:bg-muted',
};
const INPUT = `flex h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-base shadow-xs placeholder:text-muted-foreground ${FOCUS}`;
const BADGE = 'inline-flex w-fit items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium';
const TONE = {
	success: 'bg-success-bg text-success-fg',
	warning: 'bg-warning-bg text-warning-fg',
	muted: 'bg-muted text-muted-foreground',
};

/** A button. `attrs` is a raw attribute string the caller has escaped. */
export const button = (label, { variant = 'default', type = 'submit', attrs = '' } = {}) => `<button type="${type}" class="${BUTTON} ${VARIANT[variant]}"${attrs ? ` ${attrs}` : ''}>${label}</button>`;
/** A link styled as a button. `href` is a constant or escaped by the caller. */
export const linkButton = (href, label, { variant = 'default' } = {}) => `<a href="${href}" class="${BUTTON} ${VARIANT[variant]}">${label}</a>`;
export const link = (href, label) => `<a href="${href}" class="underline underline-offset-4 hover:text-muted-foreground">${label}</a>`;
export const card = (inner, attrs = '') => `<section class="rounded-xl border bg-card text-card-foreground shadow-sm"${attrs ? ` ${attrs}` : ''}><div class="flex flex-col gap-4 p-6">${inner}</div></section>`;
export const badge = (label, tone = 'muted') => `<span class="${BADGE} ${TONE[tone]}">${label}</span>`;
export const label = (forId, text) => `<label for="${forId}" class="text-sm font-medium leading-none">${text}</label>`;
/** A text input. `attrs` is a raw attribute string the caller has escaped. */
export const input = (attrs) => `<input ${attrs} class="${INPUT}">`;
/** Notice box. `error` uses role=alert, `success` role=status. `html` is caller-escaped. */
export const alert = (tone, html, id = '') => {
	const error = tone === 'error';
	return `<div${id ? ` id="${id}"` : ''} role="${error ? 'alert' : 'status'}" class="rounded-md border px-4 py-3 text-sm ${error ? 'border-destructive/50 bg-destructive/10 text-destructive-text' : 'border-success-fg/40 bg-success-bg text-success-fg'}">${html}</div>`;
};
/** Progress bar, hidden from assistive tech: the sentence beside it carries the same numbers. */
export function meter(value, max) {
	const pct = Math.min(100, Math.max(0, Math.round((value / max) * 100)));
	return `<div aria-hidden="true" class="h-2 w-full overflow-hidden rounded-full bg-muted"><div class="h-full bg-primary" style="width:${pct}%"></div></div>`;
}
/** Scrollable table region. Cells: th(), td(), tr(). `name` is the region's accessible name (escaped by the caller). */
export const table = (name, head, body) => `<div role="region" aria-label="${name}" tabindex="0" class="overflow-x-auto rounded-md border [&_td]:p-3 [&_td]:align-middle [&_td]:whitespace-nowrap [&_th]:h-10 [&_th]:px-3 [&_th]:text-left [&_th]:align-middle [&_th]:font-medium [&_th]:text-muted-foreground [&_th]:whitespace-nowrap"><table class="w-full border-collapse text-sm"><thead class="bg-muted/50">${head}</thead><tbody>${body}</tbody></table></div>`;
export const tr = (cells) => `<tr class="border-b last:border-0">${cells.join('')}</tr>`;
export const th = (html, scope = 'col') => `<th scope="${scope}">${html}</th>`;
export const td = (html) => `<td>${html}</td>`;

/** A KPI tile: a label, a large value and a hint. `value` and `hint` are caller-escaped. */
export const stat = (name, value, hint) => `<section class="rounded-xl border bg-card text-card-foreground shadow-sm" aria-label="${name}"><div class="flex flex-col gap-1 p-5"><p class="text-sm font-medium text-muted-foreground">${name}</p><p class="text-2xl font-semibold tracking-tight tabular-nums">${value}</p><p class="text-xs text-muted-foreground">${hint}</p></div></section>`;

const navLink = (href, text) => `<a href="${href}" class="rounded-md px-3 py-2 text-muted-foreground hover:bg-muted hover:text-foreground ${FOCUS}">${text}</a>`;

/**
 * Header with the relay name, navigation, the theme toggle and (when signed in) the user with a sign-out button,
 * then the page content. `user` is { id, login } or null. `back` is the current path, for the theme toggle.
 */
export function shell(body, { dashboard = false, user = null, back = '/pass', wide = false } = {}) {
	const who = user
		? `<div class="flex items-center gap-2 border-l pl-3">${avatar(user.login, 'size-7 shrink-0')}<span class="max-w-[9rem] truncate text-sm font-medium">${esc(user.login)}</span><form method="post" action="/logout" class="inline">${button('Sign out', { variant: 'ghost' })}</form></div>`
		: '';
	return `<header class="border-b bg-card"><div class="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2"><span class="font-semibold tracking-tight">Aninipot relay</span><div class="flex flex-wrap items-center gap-1 text-sm"><nav aria-label="Relay" class="flex items-center gap-1">${navLink('/pass', 'Pass')}${dashboard ? navLink('/dashboard', 'Dashboard') : ''}</nav>${themeToggle(back)}${who}</div></div></header><main class="mx-auto flex ${wide ? 'max-w-6xl' : 'max-w-4xl'} flex-col gap-6 px-4 py-8">${body}</main>`;
}

/** One account in the dashboard's account list: avatar, name, pass badge. The selected one has aria-current. */
export function accountLink(a, active, selected) {
	return `<a href="/dashboard?account=${esc(a.id)}" ${selected ? 'aria-current="page"' : ''} class="flex items-center gap-3 rounded-md px-3 py-2 text-sm ${selected ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'} ${FOCUS}">${avatar(a.login, 'size-7 shrink-0')}<span class="min-w-0 flex-1 truncate">${esc(a.login)}</span>${badge(active ? 'Active' : 'No pass', active ? 'success' : 'muted')}</a>`;
}
