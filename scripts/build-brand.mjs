#!/usr/bin/env node
// Generates every Aninipot brand asset in mascot/ from one firefly drawing. Run: node scripts/build-brand.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'mascot');
const C = { yellow: '#F5C542', bg: '#101321', surface: '#191D2D', purple: '#A78BFA', text: '#F8FAFC', muted: '#9299AA', body: '#1B2036', edge: '#3A4166' };

const defs = (id) => `<defs>
	<radialGradient id="${id}-glow" cx="50%" cy="50%" r="50%">
		<stop offset="0" stop-color="${C.yellow}" stop-opacity="0.55"/>
		<stop offset="0.55" stop-color="${C.yellow}" stop-opacity="0.18"/>
		<stop offset="1" stop-color="${C.yellow}" stop-opacity="0"/>
	</radialGradient>
	<linearGradient id="${id}-belly" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="#FFE7A0"/>
		<stop offset="0.45" stop-color="${C.yellow}"/>
		<stop offset="1" stop-color="#E09E24"/>
	</linearGradient>
</defs>`;

// The firefly in a 256x256 box, flying up. detail=false drops eyes and segments for 16-32 px sizes.
function firefly(id, { detail = true, glowClass = '' } = {}) {
	return `${defs(id)}
<circle class="${glowClass}" cx="128" cy="168" r="84" fill="url(#${id}-glow)"/>
<g stroke="${C.purple}" stroke-width="3" fill="${C.purple}" fill-opacity="0.26">
	<ellipse cx="90" cy="112" rx="30" ry="56" transform="rotate(-32 90 112)"/>
	<ellipse cx="166" cy="112" rx="30" ry="56" transform="rotate(32 166 112)"/>
</g>
<ellipse cx="128" cy="170" rx="30" ry="42" fill="url(#${id}-belly)"/>
${detail ? `<path d="M102 160 Q128 168 154 160 M104 178 Q128 186 152 178" fill="none" stroke="${C.bg}" stroke-opacity="0.22" stroke-width="3" stroke-linecap="round"/>` : ''}
<ellipse cx="128" cy="114" rx="24" ry="22" fill="${C.body}" stroke="${C.edge}" stroke-width="3"/>
<circle cx="128" cy="80" r="16" fill="${C.body}" stroke="${C.edge}" stroke-width="3"/>
${detail ? `<circle cx="121.5" cy="78" r="3.2" fill="${C.text}"/><circle cx="134.5" cy="78" r="3.2" fill="${C.text}"/>` : ''}
<path d="M121 67 Q112 46 96 38 M135 67 Q144 46 160 38" fill="none" stroke="${C.muted}" stroke-width="4" stroke-linecap="round"/>
<circle cx="96" cy="38" r="6" fill="${C.yellow}"/><circle cx="160" cy="38" r="6" fill="${C.yellow}"/>`;
}

const svg = (w, h, inner, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t">
<title id="t">${title}</title>
${inner}
</svg>
`;
const at = (x, y, s, inner) => `<g transform="translate(${x} ${y}) scale(${s})">${inner}</g>`;
const word = (x, y, size, fill) => `<text x="${x}" y="${y}" font-family="'Inter','Segoe UI',system-ui,-apple-system,sans-serif" font-size="${size}" font-weight="700" letter-spacing="-1" fill="${fill}">aninipot</text>`;

const files = {
	'firefly.svg': svg(256, 256, firefly('ff'), 'Aninipot firefly'),
	'firefly-animated.svg': svg(256, 256, `<style>
	.pulse { animation: pulse 2.4s ease-in-out infinite; transform-origin: 128px 168px; }
	@keyframes pulse { 0%, 100% { opacity: 0.55; transform: scale(0.92); } 50% { opacity: 1; transform: scale(1.06); } }
	@media (prefers-reduced-motion: reduce) { .pulse { animation: none; } }
</style>
${firefly('ffa', { glowClass: 'pulse' })}`, 'Aninipot firefly, glowing'),
	'icon.svg': svg(256, 256, `<rect width="256" height="256" rx="56" fill="${C.bg}"/>${at(16, 20, 0.875, firefly('ic'))}`, 'Aninipot'),
	'favicon.svg': svg(64, 64, `<rect width="64" height="64" rx="14" fill="${C.bg}"/>${at(-2, 0, 0.27, firefly('fv', { detail: false }))}`, 'Aninipot'),
	'logo-dark.svg': svg(720, 200, `${at(0, -14, 0.88, firefly('ld'))}${word(220, 128, 92, C.text)}`, 'Aninipot'),
	'logo-light.svg': svg(720, 200, `${at(0, -14, 0.88, firefly('ll'))}${word(220, 128, 92, C.bg)}`, 'Aninipot'),
	'social-preview.svg': svg(1280, 640, `<rect width="1280" height="640" fill="${C.bg}"/>
<rect x="40" y="40" width="1200" height="560" rx="32" fill="${C.surface}"/>
${at(120, 150, 1.35, firefly('sp'))}
${word(500, 300, 120, C.text)}
<text x="504" y="370" font-family="'Inter','Segoe UI',system-ui,sans-serif" font-size="40" font-weight="600" fill="${C.yellow}">Illuminate every change.</text>
<text x="504" y="440" font-family="'Inter','Segoe UI',system-ui,sans-serif" font-size="28" fill="${C.muted}">AI GitHub Actions and engineering skills.</text>
<text x="504" y="480" font-family="'Inter','Segoe UI',system-ui,sans-serif" font-size="28" fill="${C.muted}">Evidence-checked PR reviews. Any model provider.</text>`, 'Aninipot: Illuminate every change.'),
};

mkdirSync(OUT, { recursive: true });
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
console.log(`wrote ${Object.keys(files).length} files to mascot/`);
