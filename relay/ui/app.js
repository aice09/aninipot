// The page script: progressive enhancement, bundled to ui-js.js (npm --prefix relay run js). Nothing here is needed to see or use
// a page. Menus, the mobile sheet and confirmations close on Escape and on an outside click. Motion (its WAAPI build, motion/mini)
// animates the dashboard: cards rise in, bars grow from the baseline, the usage line draws in, calendar cells fade in, and KPI
// numbers count up. Starting states are set here, not in CSS, so a page without JavaScript shows everything. Reduced motion skips it.
import { animate } from 'motion/mini';

document.addEventListener('keydown', (e) => {
	if (e.key !== 'Escape') return;
	for (const d of document.querySelectorAll('details[open]')) {
		const focused = d.contains(document.activeElement);
		d.open = false;
		if (focused) d.querySelector('summary')?.focus();
	}
});
document.addEventListener('pointerdown', (e) => {
	for (const d of document.querySelectorAll('details[open]')) if (!d.contains(e.target)) d.open = false;
});

// Chart popovers: each bar, dot and calendar cell carries its text in a <title> ("12 requests on 2027-01-14"). The titles
// move to data-tip (a native tooltip would show next to the popover; inside role="img" they are not read out anyway), and the
// popover shows the day and the value. Bars and the line pick the day nearest the pointer; the calendar uses the cell under it.
const tip = document.querySelector('[data-chart-tip]');
if (tip) {
	const [day, row] = tip.children;
	const value = row.lastElementChild;
	const charts = [...document.querySelectorAll('svg[data-animate]')];
	for (const svg of charts) {
		for (const t of svg.querySelectorAll('rect > title, circle > title')) {
			t.parentElement.dataset.tip = t.textContent;
			t.remove();
		}
	}
	const hide = () => (tip.hidden = true);
	const show = (el, x, y) => {
		const i = el.dataset.tip.lastIndexOf(' on ');
		day.textContent = el.dataset.tip.slice(i + 4);
		value.textContent = el.dataset.tip.slice(0, i);
		tip.hidden = false;
		const r = tip.getBoundingClientRect();
		tip.style.left = `${Math.min(innerWidth - r.width - 8, Math.max(8, x - r.width / 2))}px`;
		tip.style.top = `${y - r.height - 12 < 8 ? y + 16 : y - r.height - 12}px`;
	};
	const pick = (svg, e) => {
		if (svg.dataset.animate === 'cells') return e.target.closest('[data-tip]');
		let best = null;
		let gap = Infinity;
		for (const el of svg.querySelectorAll('[data-tip]')) {
			const b = el.getBoundingClientRect();
			const d = Math.abs(b.left + b.width / 2 - e.clientX);
			if (d < gap) [best, gap] = [el, d];
		}
		return best;
	};
	for (const svg of charts) {
		const move = (e) => {
			const el = pick(svg, e);
			if (el) show(el, e.clientX, e.clientY);
			else hide();
		};
		svg.addEventListener('pointermove', move);
		svg.addEventListener('pointerdown', move);
		svg.addEventListener('pointerleave', hide);
	}
	addEventListener('scroll', hide, { passive: true });
}

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
	// Runs `frames` on each element, one after another (`step` seconds apart), then clears the inline styles the start state used.
	const each = (els, frames, { duration, delay = 0, step = 0, ease = 'easeOut' }, clear) =>
		els.forEach((el, i) =>
			animate(el, frames, { duration, ease, delay: delay + i * step }).finished.then(() => clear.forEach((p) => el.style.removeProperty(p))),
		);
	// Calls fn once, when the element first scrolls into view.
	const onView = (el, fn) => {
		const io = new IntersectionObserver((entries) => {
			if (!entries.some((e) => e.isIntersecting)) return;
			io.disconnect();
			fn();
		});
		io.observe(el);
	};

	// Cards and KPI tiles: rise and fade in, one after another.
	const cards = [...document.querySelectorAll('[data-animate="in"]')];
	for (const el of cards) el.style.opacity = '0';
	each(cards, { opacity: [0, 1], transform: ['translateY(12px)', 'translateY(0px)'] }, { duration: 0.5, step: 0.06 }, ['opacity', 'transform']);

	// KPI numbers count up to the value the server wrote; the final text stays as written.
	for (const el of document.querySelectorAll('[data-count]')) {
		const text = el.textContent;
		const to = Number(el.dataset.count);
		const t0 = performance.now();
		const frame = (now) => {
			const p = Math.min(1, (now - t0) / 900);
			el.textContent = Math.round(to * (1 - (1 - p) ** 3)).toLocaleString('en-US');
			if (p < 1) requestAnimationFrame(frame);
			else el.textContent = text;
		};
		requestAnimationFrame(frame);
	}

	// Bars grow from the baseline (transform-origin is set in charts.js), when the chart scrolls into view.
	for (const svg of document.querySelectorAll('[data-animate="bars"]')) {
		const bars = [...svg.querySelectorAll('rect')];
		for (const b of bars) b.style.transform = 'scaleY(0)';
		onView(svg, () => each(bars, { transform: ['scaleY(0)', 'scaleY(1)'] }, { duration: 0.6, step: 0.02 }, ['transform']));
	}

	// The usage line draws in (its stroke dash moves from the whole length to none), then its area and points fade in.
	for (const svg of document.querySelectorAll('[data-animate="area"]')) {
		const line = svg.querySelector('[data-draw]');
		const fill = svg.querySelector('[data-fade]');
		const dots = [...svg.querySelectorAll('circle')];
		const length = Math.ceil(line.getTotalLength());
		const clearLine = (el) => ['stroke-dasharray', 'stroke-dashoffset'].forEach((p) => el.style.removeProperty(p));
		line.style.strokeDasharray = `${length}px`;
		line.style.strokeDashoffset = `${length}px`;
		fill.style.opacity = '0';
		for (const c of dots) c.style.opacity = '0';
		onView(svg, () => {
			animate(line, { strokeDashoffset: [`${length}px`, '0px'] }, { duration: 1.1, ease: 'easeInOut' }).finished.then(() => clearLine(line));
			each([fill], { opacity: [0, 1] }, { duration: 0.8, delay: 0.5 }, ['opacity']);
			each(dots, { opacity: [0, 1] }, { duration: 0.3, delay: 0.6, step: 0.02 }, ['opacity']);
		});
	}

	// Calendar cells fade in, in order, when the calendar scrolls into view.
	for (const svg of document.querySelectorAll('[data-animate="cells"]')) {
		const cells = [...svg.querySelectorAll('rect')];
		for (const c of cells) c.style.opacity = '0';
		onView(svg, () => each(cells, { opacity: [0, 1] }, { duration: 0.3, step: 0.0015 }, ['opacity']));
	}
}
