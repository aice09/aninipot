// Usage charts for the dashboard, as inline SVG rendered on the server. Every value is numeric or escaped. The charts are complete
// without JavaScript; app.js animates the elements marked with data-animate / data-draw (see ui/app.js).
// Days are UTC. Missing history is zero: `usage.days` may be absent (today's data has none), and `today` / `todayTokens` fill today.
import { esc } from './html.js';

const DAY = 86400;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Calendar intensity, from no requests (muted) to the most (primary). Full class names so Tailwind finds them.
// Bars and the line use chart-2: the stock chart-1 is 1.5:1 on white, below the 3:1 a data mark needs (WCAG 1.4.11).
// Levels 1-3 are 72-91% primary: on the white card they stay at or above 3:1 (WCAG 1.4.11), which a lighter tint would not.
const LEVEL = ['fill-muted', 'fill-primary/72', 'fill-primary/82', 'fill-primary/91', 'fill-primary'];
const LEVEL_CSS = ['bg-muted', 'bg-primary/72', 'bg-primary/82', 'bg-primary/91', 'bg-primary'];

/** UTC date (YYYY-MM-DD) of a unix time in seconds, plus k days. */
export const dayKey = (sec, k = 0) => new Date((sec + k * DAY) * 1000).toISOString().slice(0, 10);
const dow = (key) => new Date(`${key}T00:00:00Z`).getUTCDay();
const addDays = (key, k) => dayKey(Date.parse(`${key}T00:00:00Z`) / 1000, k);
const num = (v) => Number(v) || 0;

/** Requests and tokens on one UTC day. Today falls back to `today` / `todayTokens` when `days` has no entry for it. */
function valueOn(usage, key, todayKey) {
	const hit = Object.hasOwn(usage.days ?? {}, key) ? usage.days[key] : null;
	const isToday = key === todayKey;
	return {
		r: num(hit?.r) || (isToday ? num(usage.today) : 0),
		t: num(hit?.t) || (isToday ? num(usage.todayTokens) : 0),
	};
}

/** The last `n` days, oldest first, ending today: [{ d, r, t }]. */
export function series(usage, nowSec, n) {
	const today = dayKey(nowSec);
	const out = [];
	for (let k = 1 - n; k <= 0; k++) out.push({ d: dayKey(nowSec, k), ...valueOn(usage, dayKey(nowSec, k), today) });
	return out;
}

/** Whether any point carries a request or a token: decides between a chart and the empty state. */
export const hasActivity = (points) => points.some((p) => p.r > 0 || p.t > 0);

/** A round axis maximum: 1, 2 or 5 times a power of ten, at least `v`. */
function niceMax(v) {
	if (!(v > 0)) return 1;
	const p = 10 ** Math.floor(Math.log10(v));
	for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p;
	return 10 * p;
}

/** Compact number for axis ticks: 1500 -> 1.5k. */
const fmt = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));
const shortDate = (d) => d.slice(5);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Plot geometry shared by the two line charts.
const W = 360;
const H = 200;
const L = 34;
const R = 8;
const T = 10;
const B = 22;

/** The frame: gridlines, tick labels and the x labels every week (and on the last day). */
function frame(points, max, y) {
	const slot = (W - L - R) / points.length;
	const ticks = [0, max / 2, max].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="stroke-border"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" class="fill-muted-foreground">${fmt(v)}</text>`).join('');
	// The last label (today) is right-aligned to the plot's edge so it is not clipped.
	const xs = points.map((p, i) => {
		if ((points.length - 1 - i) % 7 !== 0) return '';
		const last = i === points.length - 1;
		return `<text x="${last ? W - R : L + i * slot + slot / 2}" y="${H - B + 16}" text-anchor="${last ? 'end' : 'middle'}" font-size="11" class="fill-muted-foreground">${shortDate(p.d)}</text>`;
	}).join('');
	// The unit and "UTC days" are in the card title and description (and the SVG's <desc>), so the plot keeps the room.
	return `${ticks}${xs}`;
}

function svgOpen(id, title, desc, animate) {
	// The small viewBox keeps the 11-unit labels near 9 px on a phone and about 14 px side by side, with no scrolling.
	return `<svg role="img" aria-labelledby="${esc(id)}-t ${esc(id)}-d" viewBox="0 0 ${W} ${H}" class="block h-auto w-full"${animate ? ` data-animate="${animate}"` : ''}><title id="${esc(id)}-t">${esc(title)}</title><desc id="${esc(id)}-d">${esc(desc)}</desc>`;
}

/** Requests per day as bars. `id` makes the SVG ids unique on the page. */
export function barChart(id, points, { title, desc }) {
	const max = niceMax(Math.max(0, ...points.map((p) => p.r)));
	const y = (v) => T + (H - T - B) - (v / max) * (H - T - B);
	const slot = (W - L - R) / points.length;
	const bw = slot * 0.7;
	// The bars grow from their baseline: transform-origin at the bottom of each bar (app.js scales them).
	const bars = points.map((p, i) => `<rect x="${L + i * slot + (slot - bw) / 2}" y="${y(p.r)}" width="${bw}" height="${(p.r / max) * (H - T - B)}" rx="2" class="fill-chart-2" style="transform-box:fill-box;transform-origin:50% 100%"><title>${esc(p.r)} ${p.r === 1 ? 'request' : 'requests'} on ${esc(p.d)}</title></rect>`).join('');
	return `${svgOpen(id, title, desc, 'bars')}${frame(points, max, y)}${bars}</svg>`;
}

/** Tokens per day as a line with a filled area. */
export function areaChart(id, points, { title, desc }) {
	const max = niceMax(Math.max(0, ...points.map((p) => p.t)));
	const y = (v) => T + (H - T - B) - (v / max) * (H - T - B);
	const slot = (W - L - R) / points.length;
	const x = (i) => L + i * slot + slot / 2;
	const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.t)}`).join('');
	const base = H - B;
	const area = `${line}L${x(points.length - 1)} ${base}L${x(0)} ${base}Z`;
	const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.t)}" r="2" class="fill-chart-2"><title>${Math.round(p.t).toLocaleString('en-US')} tokens on ${esc(p.d)}</title></circle>`).join('');
	return `${svgOpen(id, title, desc, 'area')}${frame(points, max, y)}<path d="${area}" class="fill-chart-2/20" data-fade/><path d="${line}" fill="none" stroke-width="2" stroke-linejoin="round" class="stroke-chart-2" data-draw/>${dots}</svg>`;
}

/** GitHub-style contribution calendar: 53 weeks, Sunday to Saturday rows, today's week last. Future days are empty. */
export function calendar(id, usage, nowSec, { title = 'Requests per day, last 53 weeks' } = {}) {
	const today = dayKey(nowSec);
	const start = addDays(today, -dow(today) - 52 * 7);
	const STEP = 13;
	const LEFT = 30;
	const TOP = 18;
	const cells = [];
	const months = [];
	let total = 0;
	let busiest = { r: 0, d: '' };
	let max = 0;
	const all = [];
	for (let c = 0; c < 53; c++) {
		for (let r = 0; r < 7; r++) {
			const d = addDays(start, c * 7 + r);
			const future = d > today;
			const v = future ? { r: 0, t: 0 } : valueOn(usage, d, today);
			if (!future) {
				total += v.r;
				if (v.r > busiest.r) busiest = { r: v.r, d };
				max = Math.max(max, v.r);
			}
			all.push({ c, r, d, future, v });
		}
		const first = addDays(start, c * 7);
		const m = Number(first.slice(5, 7)) - 1;
		if (c === 0 || m !== Number(addDays(start, (c - 1) * 7).slice(5, 7)) - 1) months.push(`<text x="${LEFT + c * STEP}" y="10" font-size="10" class="fill-muted-foreground">${MONTHS[m]}</text>`);
	}
	for (const { c, r, d, future, v } of all) {
		const x = LEFT + c * STEP;
		const y = TOP + r * STEP;
		if (future) {
			cells.push(`<rect x="${x}" y="${y}" width="11" height="11" rx="2" class="fill-transparent"/>`);
			continue;
		}
		const level = v.r === 0 ? 0 : Math.ceil((v.r / Math.max(1, max)) * 4);
		cells.push(`<rect x="${x}" y="${y}" width="11" height="11" rx="2" class="${LEVEL[level]}"><title>${v.r} ${v.r === 1 ? 'request' : 'requests'}, ${Math.round(Number(v.t) || 0).toLocaleString('en-US')} tokens on ${d}</title></rect>`);
	}
	const rows = [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']].map(([r, t]) => `<text x="0" y="${TOP + r * STEP + 9}" font-size="10" class="fill-muted-foreground">${t}</text>`).join('');
	const desc = `${total} requests in the last 53 weeks${busiest.r ? `; busiest day ${busiest.d} with ${plural(busiest.r, 'request')}` : ''}.`;
	const svg = `<svg role="img" aria-labelledby="${esc(id)}-t ${esc(id)}-d" viewBox="0 0 ${LEFT + 53 * STEP} ${TOP + 7 * STEP}" class="block h-auto w-full" style="max-width:${LEFT + 53 * STEP}px" data-animate="cells"><title id="${esc(id)}-t">${esc(title)}</title><desc id="${esc(id)}-d">${esc(desc)}</desc>${months.join('')}${rows}${cells.join('')}</svg>`;
	return { svg, cells: all.length, total };
}

/** Legend for the calendar: Less, five swatches, More. The swatches are decorative. */
export const calendarLegend = () => `<div class="flex items-center gap-1 text-xs text-muted-foreground"><span>Less</span>${LEVEL_CSS.map((c, i) => `<span aria-hidden="true" class="size-3 rounded-[2px] ${LEVEL[i]} ${c}"></span>`).join('')}<span>More</span></div>`;
