// shadcn/ui building blocks for the relay pages: plain functions that return HTML strings. Every page renders and works without
// JavaScript: disclosures (<details>/<summary>) open and close by themselves. ui/app.js adds Escape and outside-click closing,
// and the motion (progressive enhancement); it changes nothing a page needs to show its content.
// Callers escape every value they interpolate (esc() from html.js). Class strings are literals so Tailwind (relay/ui/input.css) finds them.
// The sidebar's icon-collapse mode is not ported: it needs JavaScript state, so the sidebar is always expanded on md+.
import css from './ui-css.js';
import { avatar } from './avatar.js';
import { esc } from './html.js';
import { themeToggle } from './theme.js';

export { css };

// Focus: a 2px outline in muted-foreground (3:1 on both backgrounds). shadcn's ring/50 is too faint on white.
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-muted-foreground';
// shadcn Button: base, variants and sizes (new-york-v4).
const BUTTON = `inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors ${FOCUS}`;
const VARIANT = {
	default: 'bg-primary text-primary-foreground hover:bg-primary/90',
	destructive: 'bg-destructive text-white hover:bg-destructive/90 dark:bg-destructive/60',
	outline: 'border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
	secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
	ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
};
// shadcn's default also has has-[>svg]:px-3; no relay button holds an icon, and that selector's '>' would break attribute matching.
const SIZE = { default: 'h-9 px-4 py-2', sm: 'h-8 gap-1.5 px-3', icon: 'size-9' };
// shadcn Input and Label. Text fields get a darker border than the stock --input (1.26:1 on white); see input.css.
const INPUT = `flex h-9 w-full min-w-0 rounded-md border border-muted-foreground bg-transparent px-3 py-1 text-base shadow-xs placeholder:text-muted-foreground dark:border-input dark:bg-input/30 md:text-sm ${FOCUS}`;
const BADGE = 'inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-transparent px-2 py-0.5 text-xs font-medium';
const TONE = {
	success: 'bg-success-bg text-success-fg',
	warning: 'bg-warning-bg text-warning-fg',
	muted: 'bg-secondary text-secondary-foreground',
};
const CARD = 'flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm';
const MENU_ITEM = `flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground ${FOCUS}`;
const NAV_ITEM = 'flex h-8 items-center gap-2 rounded-md px-2 text-sm';
const ICON = 'size-4 shrink-0';

/** A line icon from a 24x24 path string (Feather/Lucide style), decorative. */
const icon = (paths, cls = ICON) => `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" class="${cls}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

/** A button. `attrs` is a raw attribute string the caller has escaped. */
export const button = (label, { variant = 'default', size = 'default', type = 'submit', attrs = '' } = {}) => `<button type="${type}" class="${BUTTON} ${VARIANT[variant]} ${SIZE[size]}"${attrs ? ` ${attrs}` : ''}>${label}</button>`;
/** A link styled as a button. `href` is a constant or escaped by the caller. */
export const linkButton = (href, label, { variant = 'default', size = 'default' } = {}) => `<a href="${href}" class="${BUTTON} ${VARIANT[variant]} ${SIZE[size]}">${label}</a>`;
export const link = (href, label) => `<a href="${href}" class="underline underline-offset-4 hover:text-muted-foreground">${label}</a>`;

/** shadcn Card: the section, then the slots. `inner` is built from cardHeader / cardContent / cardFooter. */
export const card = (inner, attrs = '') => `<section class="${CARD}"${attrs ? ` ${attrs}` : ''}>${inner}</section>`;
/** CardHeader with CardTitle (an h3 by default) and an optional CardDescription. Title and description are caller-escaped. */
export const cardHeader = (title, description = '') => `<div class="grid auto-rows-min items-start gap-2 px-6"><h3 class="leading-none font-semibold">${title}</h3>${description ? `<p class="text-sm text-muted-foreground">${description}</p>` : ''}</div>`;
export const cardContent = (inner) => `<div class="flex min-w-0 flex-col gap-3 px-6">${inner}</div>`;
export const cardFooter = (inner) => `<div class="flex items-center px-6 text-sm text-muted-foreground">${inner}</div>`;

export const badge = (label, tone = 'muted') => `<span class="${BADGE} ${TONE[tone]}">${label}</span>`;
export const label = (forId, text) => `<label for="${forId}" class="flex items-center gap-2 text-sm leading-none font-medium select-none">${text}</label>`;
/** A text input. `attrs` is a raw attribute string the caller has escaped. */
export const input = (attrs) => `<input ${attrs} class="${INPUT}">`;

/**
 * shadcn Alert. A success is role=status (polite live region); an error is role=alert. `html` is caller-escaped.
 * The content is a title line and a description, as in shadcn's AlertTitle and AlertDescription.
 */
export const alert = (tone, html, id = '') => {
	const error = tone === 'error';
	return `<div${id ? ` id="${id}"` : ''} data-slot="alert" role="${error ? 'alert' : 'status'}"${error ? '' : ' aria-live="polite"'} class="relative grid w-full min-w-0 gap-1 rounded-lg border px-4 py-3 text-sm [overflow-wrap:anywhere] ${error ? 'border-destructive/50 bg-card text-destructive' : 'border-success-fg/40 bg-success-bg text-success-fg'}">${html}</div>`;
};

// Notices shown once after a redirect. The URL carries only a token; the text is ours. `repo` is the name a caller escapes.
const NOTICE = {
	disconnected: { title: 'Repository disconnected', text: (repo) => `${repo} disconnected: its reviews now run on the free limits, not your pass. Reconnect any time.` },
	reconnected: { title: 'Repository reconnected', text: (repo) => `${repo} reconnected: its reviews use your pass again.` },
	'theme-light': { title: 'Theme changed', text: () => 'Light theme on.' },
	'theme-dark': { title: 'Theme changed', text: () => 'Dark theme on.' },
};
/** The success alert for a notice token, or '' for any other value (an unknown or forged token shows nothing). */
export function noticeFor(token, repo = '') {
	if (!token || !Object.hasOwn(NOTICE, token)) return '';
	const n = NOTICE[token];
	return alert('success', `<p class="font-medium tracking-tight">${n.title}</p><p>${n.text(esc(repo || 'The repository'))}</p>`);
}

/** shadcn Progress, hidden from assistive tech: the sentence beside it carries the same numbers. */
export function meter(value, max) {
	const pct = Math.min(100, Math.max(0, Math.round((value / max) * 100)));
	return `<div aria-hidden="true" data-slot="progress" class="relative h-2 w-full overflow-hidden rounded-full bg-primary/20"><div data-slot="progress-indicator" class="h-full bg-primary" style="width:${pct}%"></div></div>`;
}
/** shadcn Separator. Decorative: role none. */
export const separator = (vertical = false) => `<div data-slot="separator" role="none" aria-hidden="true" class="shrink-0 bg-border ${vertical ? 'h-4 w-px' : 'h-px w-full'}"></div>`;
/** shadcn Empty: a dashed box with an icon, a title and a description. `title` and `description` are caller-escaped HTML. */
export const empty = (title, description) => `<div data-slot="empty" class="flex min-w-0 flex-1 flex-col items-center justify-center gap-6 rounded-lg border border-dashed p-6 text-center text-balance"><div class="flex max-w-sm flex-col items-center gap-2 text-center"><div class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">${icon('<path d="M3 3v18h18"/><path d="M7 14l4-4 3 3 5-6"/>', 'size-6')}</div><p class="text-lg font-medium tracking-tight">${title}</p><p class="text-sm/relaxed text-muted-foreground">${description}</p></div></div>`;
/** Scrollable table region. Cells: th(), td(), tr(). `name` is the region's accessible name (escaped by the caller). */
export const table = (name, head, body) => `<div role="region" aria-label="${name}" tabindex="0" class="overflow-x-auto rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-muted-foreground [&_td]:p-2 [&_td]:align-middle [&_td]:whitespace-nowrap [&_th]:h-10 [&_th]:px-2 [&_th]:text-left [&_th]:align-middle [&_th]:font-medium [&_th]:text-foreground [&_th]:whitespace-nowrap"><table class="w-full border-collapse text-sm"><thead class="[&_tr]:border-b">${head}</thead><tbody>${body}</tbody></table></div>`;
export const tr = (cells) => `<tr class="border-b transition-colors last:border-0 hover:bg-muted/50">${cells.join('')}</tr>`;
export const th = (html, scope = 'col') => `<th scope="${scope}">${html}</th>`;
export const td = (html) => `<td>${html}</td>`;

/**
 * A KPI tile: a label, a large value, a hint and an optional progress bar after the hint. Caller-escaped values.
 * `count` (a whole number) lets app.js count the value up; without JavaScript the value is shown as written.
 */
export const stat = (name, value, hint, bar = '', count = null) => `<section data-animate="in" class="flex flex-col gap-1 rounded-xl border bg-card p-5 text-card-foreground shadow-sm" aria-label="${name}"><p class="text-sm font-medium text-muted-foreground">${name}</p><p class="text-2xl font-semibold tracking-tight tabular-nums"${count == null ? '' : ` data-count="${count}"`}>${value}</p><p class="text-xs text-muted-foreground">${hint}</p>${bar ? `<div class="mt-2">${bar}</div>` : ''}</section>`;

/**
 * A destructive action behind a confirmation, as a disclosure that works without JavaScript. The summary is the trigger; the open
 * panel is an AlertDialog-style box (a disclosure cannot be modal, so there is no backdrop; app.js closes it on Escape or an outside click).
 * `trigger` is the visible label, `label` the accessible name (both escaped by the caller). `action` is the form that performs the change; Cancel is a link to `cancelHref`.
 */
export function confirmDisclosure({ id, trigger, label, question, detail, cancelHref, action }) {
	return `<details class="[&::-webkit-details-marker]:hidden"><summary aria-label="${label}" class="${BUTTON} ${VARIANT.outline} ${SIZE.default} cursor-pointer list-none">${trigger}</summary><div role="group" aria-labelledby="${esc(id)}" class="fixed inset-x-4 top-1/3 z-40 mx-auto flex max-w-md flex-col gap-4 rounded-lg border bg-background p-6 text-left whitespace-normal [overflow-wrap:anywhere] text-foreground shadow-lg"><div class="flex flex-col gap-2"><p id="${esc(id)}" class="font-semibold tracking-tight">${question}</p><p class="text-sm text-muted-foreground">${detail}</p></div><div class="flex flex-wrap justify-end gap-2"><a href="${cancelHref}" class="${BUTTON} ${VARIANT.outline} ${SIZE.default}">Cancel</a>${action}</div></div></details>`;
}

const navLink = (href, text) => `<a href="${href}" class="rounded-md px-3 py-2 text-muted-foreground hover:bg-accent hover:text-accent-foreground ${FOCUS}">${text}</a>`;

/**
 * Header with the relay name, navigation, the theme toggle and (when signed in) the user with a sign-out button,
 * then the page content. `user` is { id, login } or null. `back` is the current path, for the theme toggle.
 * `app` (the dashboard) switches to the sidebar shell (appShell) instead. `notice` is the html from noticeFor().
 */
export function shell(body, { dashboard = false, user = null, back = '/pass', wide = false, app = null, notice = '' } = {}) {
	if (app) return appShell(body, { ...app, back, notice });
	const who = user
		? `<div class="flex items-center gap-2 border-l pl-3">${avatar(user.login, 'size-7 shrink-0')}<span class="max-w-[9rem] truncate text-sm font-medium">${esc(user.login)}</span><form method="post" action="/logout" class="inline">${button('Sign out', { variant: 'ghost' })}</form></div>`
		: '';
	return `<header class="border-b bg-card"><div class="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2"><span class="font-semibold tracking-tight">Aninipot relay</span><div class="flex flex-wrap items-center gap-1 text-sm"><nav aria-label="Relay" class="flex items-center gap-1">${navLink('/pass', 'Pass')}${dashboard ? navLink('/dashboard', 'Dashboard') : ''}</nav>${themeToggle(back)}${who}</div></div></header><main class="mx-auto flex ${wide ? 'max-w-6xl' : 'max-w-4xl'} flex-col gap-6 px-4 py-8">${notice}${body}</main>`;
}

/**
 * An account in the sidebar: avatar, name and, when its pass is active, an "Active" badge. The selected one has aria-current.
 * Clicking keeps the page: the dashboard's or the pass page's for that account.
 */
function accountItem(a, selected, section) {
	const current = selected ? ' aria-current="page" data-active="true"' : '';
	const href = section === 'pass' ? `/dashboard/pass?account=${esc(a.id)}` : `/dashboard?account=${esc(a.id)}`;
	const cls = `flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ${a.active ? 'pr-16' : ''} ${selected ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'} ${FOCUS}`;
	const badgeHtml = a.active ? '<span data-slot="sidebar-menu-badge" class="pointer-events-none absolute top-1.5 right-1 flex h-5 items-center rounded-md bg-success-bg px-1.5 text-xs font-medium text-success-fg">Active</span>' : '';
	return `<li data-slot="sidebar-menu-item" class="relative"><a href="${href}"${current} data-slot="sidebar-menu-button" class="${cls}">${avatar(a.login, 'size-6 shrink-0')}<span class="min-w-0 flex-1 truncate">${esc(a.login)}</span></a>${badgeHtml}</li>`;
}

/**
 * The sidebar's three parts: brand, the groups (Accounts, Relay) and the user menu. Used for the desktop sidebar and the
 * mobile sheet; `suffix` keeps the two navigation labels unique (", menu" on the sheet). `section` is the current page.
 */
function sidebarBody({ accounts, selected, user, back, suffix, section }) {
	const accountNav = accounts.map((a) => accountItem(a, a.id === selected.id, section)).join('');
	const id = esc(selected.id);
	const relay = [
		{ key: 'dashboard', href: `/dashboard?account=${id}`, text: 'Dashboard' },
		{ key: 'pass', href: `/dashboard/pass?account=${id}`, text: 'Pass' },
		{ key: 'docs', href: 'https://aice09.github.io/aninipot/hosted/', text: 'Docs' },
	];
	const relayNav = relay.map((i) => {
		const current = i.key === section;
		return `<li data-slot="sidebar-menu-item"><a href="${i.href}"${current ? ' aria-current="page" data-active="true"' : ''} data-slot="sidebar-menu-button" class="${NAV_ITEM} ${current ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'} ${FOCUS}">${i.text}</a></li>`;
	}).join('');
	const group = (name, inner) => `<div data-slot="sidebar-group" class="relative flex w-full min-w-0 flex-col p-2"><p data-slot="sidebar-group-label" class="flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-muted-foreground">${name}</p>${inner}</div>`;
	return `<div data-slot="sidebar-header" class="flex flex-col gap-2 p-2"><p class="flex h-8 items-center gap-2 px-2 font-semibold tracking-tight">Aninipot relay</p></div>${separator()}<div data-slot="sidebar-content" class="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">${group('Relay', `<nav aria-label="Relay${suffix}"><ul data-slot="sidebar-menu" class="flex w-full min-w-0 flex-col gap-1">${relayNav}</ul></nav>`)}</div>${separator()}<div data-slot="sidebar-footer" class="flex flex-col gap-2 p-2">${userMenu(user, back, selected, `<nav aria-label="Accounts${suffix}"><ul data-slot="sidebar-menu" class="flex w-full min-w-0 flex-col gap-1">${accountNav}</ul></nav>`)}</div>`;
}

/** The account menu (a disclosure): switch account, the theme choice and Sign out. Sign-out stays a POST form to /logout. */
function userMenu(user, back, selected, accountNav) {
	const badge = selected.active ? '<span class="rounded-md bg-success-bg px-1.5 text-xs font-medium text-success-fg">Active</span>' : '';
	return `<details class="relative [&::-webkit-details-marker]:hidden"><summary aria-label="Account menu, signed in as ${esc(user.login)}, showing ${esc(selected.login)}" class="flex w-full cursor-pointer list-none items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-sidebar-accent ${FOCUS}">${avatar(selected.login, 'size-8 shrink-0')}<span class="flex min-w-0 flex-1 flex-col"><span class="truncate font-medium">${esc(selected.login)}</span><span class="truncate text-xs text-muted-foreground">Signed in as ${esc(user.login)}</span></span>${badge}</summary><div class="absolute bottom-full left-0 z-20 mb-1 flex max-h-[70svh] w-full min-w-56 flex-col gap-1 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"><p class="px-2 py-1.5 text-xs font-medium text-muted-foreground">Accounts</p>${accountNav}<div role="none" class="my-1 -mx-1 h-px bg-border"></div><form method="post" action="/theme" class="flex flex-col"><input type="hidden" name="back" value="${esc(back)}"><button type="submit" name="theme" value="light" class="${MENU_ITEM}">Light theme</button><button type="submit" name="theme" value="dark" class="${MENU_ITEM}">Dark theme</button></form><div role="none" class="my-1 -mx-1 h-px bg-border"></div><form method="post" action="/logout" class="flex flex-col"><button type="submit" class="${MENU_ITEM}">Sign out</button></form></div></details>`;
}

// The chart popover (shadcn chart tooltip look). app.js fills and places it on hover or tap; it stays hidden without JavaScript.
const CHART_TIP = '<div data-chart-tip hidden role="tooltip" class="pointer-events-none fixed z-50 grid min-w-32 gap-1.5 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-xl"><p class="font-medium"></p><p class="flex items-center gap-2"><span class="size-2.5 shrink-0 rounded-[2px] bg-chart-2"></span><span class="tabular-nums text-muted-foreground"></span></p></div>';

/**
 * The signed-in app shell: a sidebar (sticky on md+, a sheet behind a menu button below md) with the accounts,
 * the relay links and the user menu; a top bar with the breadcrumb and the theme toggle; then the page's single <main>.
 * `accounts` is [{ id, login, active }], `selected` the account shown, `user` the signed-in account (for the menu).
 * `section` is 'dashboard' or 'pass': the current item. `notice` is the html from noticeFor().
 */
export function appShell(body, { accounts, selected, user, back = '/dashboard', section = 'dashboard', notice = '' }) {
	const sheet = `<details class="relative md:hidden"><summary data-slot="sidebar-trigger" aria-label="Navigation menu" class="flex size-9 cursor-pointer list-none items-center justify-center rounded-md hover:bg-accent [&::-webkit-details-marker]:hidden ${FOCUS}">${icon('<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>', 'size-5')}</summary><div data-slot="sidebar" data-mobile="true" class="fixed top-14 bottom-0 left-0 z-30 flex w-64 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground shadow-lg">${sidebarBody({ accounts, selected, user, back, suffix: ', menu', section })}</div></details>`;
	const home = `<li><a href="/dashboard?account=${esc(selected.id)}" class="rounded-sm transition-colors hover:text-foreground ${FOCUS}">Dashboard</a></li><li aria-hidden="true">/</li>`;
	const crumbs = section === 'pass'
		? `<nav aria-label="Breadcrumb" class="min-w-0"><ol class="flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-muted-foreground">${home}<li class="min-w-0"><a href="/dashboard?account=${esc(selected.id)}" class="block max-w-[14rem] truncate rounded-sm transition-colors hover:text-foreground ${FOCUS}">${esc(selected.login)}</a></li><li aria-hidden="true">/</li><li><span aria-current="page" class="font-normal text-foreground">Pass</span></li></ol></nav>`
		: `<nav aria-label="Breadcrumb" class="min-w-0"><ol class="flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-muted-foreground">${home}<li class="min-w-0"><span aria-current="page" class="block max-w-[14rem] truncate font-normal text-foreground">${esc(selected.login)}</span></li></ol></nav>`;
	return `<div data-slot="sidebar-wrapper" class="flex min-h-svh w-full bg-background font-sans text-foreground"><aside aria-label="Sidebar" data-slot="sidebar" class="hidden h-svh w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:sticky md:top-0 md:flex">${sidebarBody({ accounts, selected, user, back, suffix: '', section })}</aside><div data-slot="sidebar-inset" class="flex min-w-0 flex-1 flex-col"><header class="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4">${sheet}<div role="none" aria-hidden="true" class="h-4 w-px shrink-0 bg-border md:hidden"></div>${crumbs}<div class="ml-auto flex items-center">${themeToggle(back)}</div></header><main class="flex min-w-0 flex-1 flex-col gap-6 p-4 md:p-6">${notice}${body}</main></div></div>${CHART_TIP}`;
}
