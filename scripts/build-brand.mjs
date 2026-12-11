#!/usr/bin/env node
// Generates every Aninipot brand asset in mascot/ from one peacock drawing. Run: node scripts/build-brand.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'mascot');
const C = { yellow: '#F5C542', bg: '#101321', surface: '#191D2D', purple: '#A78BFA', text: '#F8FAFC', muted: '#9299AA', body: '#1B2036', edge: '#3A4166' };

const defs = (id) => `<defs>
	<radialGradient id="${id}-glow" cx="50%" cy="50%" r="50%">
		<stop offset="0" stop-color="${C.yellow}" stop-opacity="0.38"/>
		<stop offset="0.6" stop-color="${C.yellow}" stop-opacity="0.1"/>
		<stop offset="1" stop-color="${C.yellow}" stop-opacity="0"/>
	</radialGradient>
	<linearGradient id="${id}-body" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="#C4B1FD"/>
		<stop offset="0.5" stop-color="${C.purple}"/>
		<stop offset="1" stop-color="#6D4FD8"/>
	</linearGradient>
</defs>`;

// One tail feather at angle a (degrees from vertical) around the pivot (128, 200): stalk, vane, eye spot.
function feather(a, detail) {
	const r = (d) => [128 + d * Math.sin((a * Math.PI) / 180), 200 - d * Math.cos((a * Math.PI) / 180)].map((v) => v.toFixed(1));
	const [vx, vy] = r(84);
	const [ex, ey] = r(98);
	const stalk = detail ? `<line x1="128" y1="200" x2="${ex}" y2="${ey}" stroke="${C.purple}" stroke-opacity="0.55" stroke-width="2"/>` : '';
	return `${stalk}<ellipse cx="${vx}" cy="${vy}" rx="${detail ? 21 : 26}" ry="40" transform="rotate(${a} ${vx} ${vy})" fill="${C.purple}" fill-opacity="0.24" stroke="${C.purple}" stroke-width="3"/>
<circle class="eye" cx="${ex}" cy="${ey}" r="${detail ? 13 : 16}" fill="${C.yellow}"/><circle cx="${ex}" cy="${ey}" r="${detail ? 8 : 9}" fill="${C.purple}"/><circle cx="${ex}" cy="${ey}" r="${detail ? 4.5 : 5}" fill="${C.bg}"/>`;
}

// The peacock in a 256x256 box: tail fan behind, body in front. detail=false keeps the shapes that read at 16-32 px.
function peacock(id, { detail = true, glowClass = '' } = {}) {
	const angles = detail ? [-66, -42, -18, 18, 42, 66] : [-56, -20, 20, 56];
	return `${defs(id)}
<circle class="${glowClass}" cx="128" cy="140" r="112" fill="url(#${id}-glow)"/>
${angles.map((a) => feather(a, detail)).join('\n')}
<path d="M128 112 C112 112 108 140 114 160 C104 176 100 200 112 222 C120 232 136 232 144 222 C156 200 152 176 142 160 C148 140 144 112 128 112 Z" fill="url(#${id}-body)" stroke="${C.edge}" stroke-width="3"/>
<circle cx="128" cy="112" r="17" fill="url(#${id}-body)" stroke="${C.edge}" stroke-width="3"/>
<path d="M143 109 L157 114 L143 119 Z" fill="${C.yellow}"/>
${detail ? `<circle cx="133" cy="108" r="4" fill="${C.text}"/><circle cx="134" cy="108" r="2" fill="${C.bg}"/>` : ''}
<path d="M122 96 L112 74 M128 95 L128 70 M134 96 L144 74" fill="none" stroke="${C.muted}" stroke-width="${detail ? 3 : 5}" stroke-linecap="round"/>
<circle cx="112" cy="72" r="${detail ? 5 : 7}" fill="${C.yellow}"/><circle cx="128" cy="68" r="${detail ? 5 : 7}" fill="${C.yellow}"/><circle cx="144" cy="72" r="${detail ? 5 : 7}" fill="${C.yellow}"/>`;
}

const svg = (w, h, inner, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${title}</title>
${inner}
</svg>
`;
const at = (x, y, s, inner) => `<g transform="translate(${x} ${y}) scale(${s})">${inner}</g>`;
const word = (x, y, size, fill) => `<text x="${x}" y="${y}" font-family="'Inter','Segoe UI',system-ui,-apple-system,sans-serif" font-size="${size}" font-weight="700" letter-spacing="-1" fill="${fill}">aninipot</text>`;

const files = {
	'peacock.svg': svg(256, 256, peacock('pk'), 'Aninipot peacock'),
	'peacock-animated.svg': svg(256, 256, `<style>
	.pulse { animation: pulse 2.8s ease-in-out infinite; transform-origin: 128px 140px; }
	.eye { animation: shimmer 2.8s ease-in-out infinite; }
	@keyframes pulse { 0%, 100% { opacity: 0.5; transform: scale(0.94); } 50% { opacity: 1; transform: scale(1.04); } }
	@keyframes shimmer { 0%, 100% { fill: ${C.yellow}; } 50% { fill: #FFE7A0; } }
	@media (prefers-reduced-motion: reduce) { .pulse, .eye { animation: none; } }
</style>
${peacock('pka', { glowClass: 'pulse' })}`, 'Aninipot peacock, shimmering'),
	'icon.svg': svg(256, 256, `<rect width="256" height="256" rx="56" fill="${C.bg}"/>${at(16, 20, 0.875, peacock('ic'))}`, 'Aninipot'),
	'favicon.svg': svg(64, 64, `<rect width="64" height="64" rx="14" fill="${C.bg}"/>${at(-2, 0, 0.27, peacock('fv', { detail: false }))}`, 'Aninipot'),
	'logo-dark.svg': svg(720, 200, `${at(0, -14, 0.88, peacock('ld'))}${word(220, 128, 92, C.text)}`, 'Aninipot'),
	'logo-light.svg': svg(720, 200, `${at(0, -14, 0.88, peacock('ll'))}${word(220, 128, 92, C.bg)}`, 'Aninipot'),
	'social-preview.svg': svg(1280, 640, `<rect width="1280" height="640" fill="${C.bg}"/>
<rect x="40" y="40" width="1200" height="560" rx="32" fill="${C.surface}"/>
${at(120, 150, 1.35, peacock('sp'))}
${word(500, 300, 120, C.text)}
<text x="504" y="370" font-family="'Inter','Segoe UI',system-ui,sans-serif" font-size="40" font-weight="600" fill="${C.yellow}">Illuminate every change.</text>
<text x="504" y="440" font-family="'Inter','Segoe UI',system-ui,sans-serif" font-size="28" fill="${C.muted}">AI GitHub Actions and engineering skills.</text>
<text x="504" y="480" font-family="'Inter','Segoe UI',system-ui,sans-serif" font-size="28" fill="${C.muted}">Evidence-checked PR reviews. Any model provider.</text>`, 'Aninipot: Illuminate every change.'),
};

mkdirSync(OUT, { recursive: true });
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
console.log(`wrote ${Object.keys(files).length} files to mascot/`);
