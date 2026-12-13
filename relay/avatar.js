// Deterministic line-art avatars for the relay: a face in a simple black-line illustration style on a pastel disc.
// Seeded by the GitHub login (FNV-1a, then a small PRNG), so a login always gets the same picture. Original artwork:
// every path here is drawn for this file. No external references (no href, url(), images or fonts), no ids.
import { esc } from './html.js';

const INK = '#1f1f1f';
const SKIN = '#ffffff';
const BACKGROUNDS = ['#fde7d9', '#d8f0e4', '#dde8fb', '#f8ebc0', '#e7ddf8', '#fcdce7', '#d6eef4', '#e8f2d4'];

/** FNV-1a 32-bit hash of the UTF-8 bytes of the login (lower-cased: GitHub logins are case-insensitive). */
export function seedOf(login) {
	let h = 0x811c9dc5;
	for (const b of new TextEncoder().encode(String(login).toLowerCase())) h = Math.imul(h ^ b, 0x01000193);
	return h >>> 0;
}

/** mulberry32: a small deterministic generator. Returns a function giving numbers in [0, 1). */
function prng(seed) {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const HEADS = [
	'<ellipse cx="50" cy="46" rx="22" ry="25"/>',
	'<ellipse cx="50" cy="47" rx="25" ry="22"/>',
	'<rect x="27" y="22" width="46" height="48" rx="20"/>',
	'<ellipse cx="50" cy="45" rx="21" ry="26"/>',
	'<rect x="28" y="24" width="44" height="44" rx="16"/>',
	'<ellipse cx="50" cy="46" rx="23" ry="24"/>',
];

// Hair: `back` is drawn behind the head, `front` over it.
const HAIR = [
	{ back: '', front: '<path d="M27 42C26 22 40 16 50 16C62 16 74 22 73 42C68 34 60 30 50 30C40 30 32 34 27 42Z"/>' },
	{ back: '<path d="M24 46C20 20 36 12 50 12C64 12 80 20 76 46L80 84C70 78 62 72 50 72C38 72 30 78 20 84Z"/>', front: '<path d="M26 44C24 24 36 16 50 16C64 16 76 24 74 44C66 36 58 34 50 34C42 34 34 36 26 44Z"/>' },
	{ back: '<circle cx="50" cy="14" r="9"/>', front: '<path d="M27 42C26 22 40 16 50 16C62 16 74 22 73 42C68 34 60 30 50 30C40 30 32 34 27 42Z"/>' },
	{ back: '', front: '<path d="M26 46C24 22 40 14 54 16C68 18 76 30 74 46C70 36 62 30 46 30C40 36 34 40 26 46Z"/>' },
	{ back: '', front: `<circle cx="36" cy="24" r="7"/><circle cx="50" cy="19" r="8"/><circle cx="64" cy="24" r="7"/><circle cx="28" cy="36" r="6"/><circle cx="72" cy="36" r="6"/>` },
	{ back: '', front: '<path d="M34 34L36 14L44 26L50 10L56 26L64 14L66 34C58 28 42 28 34 34Z"/>' },
	{ back: '', front: '<path d="M28 40C28 30 36 26 50 26C64 26 72 30 72 40C66 34 58 32 50 32C42 32 34 34 28 40Z"/>' },
	{ back: '', front: '' },
];

const BROWS = [
	['M36 38L45 37', 'M55 37L64 38'],
	['M35 39Q40 35 45 38', 'M55 38Q60 35 65 39'],
	['M36 36L45 39', 'M55 39L64 36'],
	['M36 40Q40 37 45 38', 'M55 38Q60 37 64 40'],
	['M35 38Q40 36 45 38', 'M55 38Q60 36 65 38'],
	['M36 37L45 37', 'M55 37L64 37'],
];

const stroke = `fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"`;
const EYES = [
	(x, y) => `<circle cx="${x}" cy="${y}" r="2.4" fill="${INK}"/>`,
	(x, y) => `<circle cx="${x}" cy="${y}" r="3.4" fill="${INK}"/>`,
	(x, y) => `<ellipse cx="${x}" cy="${y}" rx="2" ry="3" fill="${INK}"/>`,
	(x, y) => `<path d="M${x - 4} ${y + 1}Q${x} ${y + 5} ${x + 4} ${y + 1}" ${stroke}/>`,
	(x, y) => `<path d="M${x - 4} ${y}Q${x} ${y - 4} ${x + 4} ${y}" ${stroke}/>`,
	(x, y) => `<circle cx="${x}" cy="${y}" r="3.2" fill="${SKIN}" stroke="${INK}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="1.3" fill="${INK}"/>`,
];
const NOSES = ['M50 46Q47 52 51 53', 'M50 47L48 52L51 52', 'M50 46Q52 50 50 53', 'M49 48Q51 51 49 53Q52 54 53 52', 'M50 46L49 53L52 53', 'M51 47Q48 50 50 53'];
const MOUTHS = [
	`<path d="M42 58Q50 65 58 58" ${stroke}/>`,
	`<path d="M42 57Q50 66 58 57Z" fill="${INK}"/>`,
	`<path d="M43 60L57 60" ${stroke}/>`,
	`<path d="M44 58Q50 62 56 58" ${stroke}/>`,
	`<path d="M42 59Q46 64 50 61Q54 64 58 59" ${stroke}/>`,
	`<path d="M45 59Q50 63 55 59" ${stroke}/>`,
];
const GLASSES = [
	'',
	`<circle cx="41" cy="46" r="7.5" ${stroke}/><circle cx="59" cy="46" r="7.5" ${stroke}/><path d="M48.5 46H51.5" ${stroke}/>`,
	`<rect x="34" y="41" width="14" height="11" rx="2" ${stroke}/><rect x="52" y="41" width="14" height="11" rx="2" ${stroke}/><path d="M48 45H52" ${stroke}/>`,
	`<circle cx="41" cy="46" r="6" ${stroke}/><circle cx="59" cy="46" r="6" ${stroke}/><path d="M47 46H53" ${stroke}/>`,
];
const BEARDS = ['', `<path d="M29 52C30 70 40 72 50 72C60 72 70 70 71 52C68 60 62 64 50 64C38 64 32 60 29 52Z" fill="${INK}"/>`];
const EARRINGS = ['', `<circle cx="25" cy="56" r="2" fill="${INK}"/><circle cx="75" cy="56" r="2" fill="${INK}"/>`];

/** The avatar as an SVG string for a GitHub login. Same login, same string; different logins usually differ. */
export function avatar(login, cls = 'size-8') {
	const r = prng(seedOf(login));
	const pick = (list) => list[Math.floor(r() * list.length)];
	const head = pick(HEADS);
	const hair = pick(HAIR);
	const [browL, browR] = pick(BROWS);
	const eye = pick(EYES);
	const nose = pick(NOSES);
	const mouth = pick(MOUTHS);
	const glasses = pick(GLASSES);
	const beard = pick(BEARDS);
	const earrings = pick(EARRINGS);
	const bg = pick(BACKGROUNDS);
	const ears = `<circle cx="27" cy="48" r="4.5" fill="${SKIN}" stroke="${INK}" stroke-width="2.2"/><circle cx="73" cy="48" r="4.5" fill="${SKIN}" stroke="${INK}" stroke-width="2.2"/>`;
	const shoulders = `<path d="M26 90C26 76 36 70 50 70C64 70 74 76 74 90Z" fill="${SKIN}" stroke="${INK}" stroke-width="2.2"/>`;
	const face = `<g fill="${SKIN}" stroke="${INK}" stroke-width="2.2">${head}</g>`;
	return `<svg role="img" aria-label="${esc(login)} avatar" viewBox="0 0 100 100" class="${cls}"><circle cx="50" cy="50" r="50" fill="${bg}"/>${shoulders}${ears}${earrings}${hair.back ? `<g fill="${INK}">${hair.back}</g>` : ''}${face}${hair.front ? `<g fill="${INK}" stroke="${INK}" stroke-width="1">${hair.front}</g>` : ''}<path d="${browL}" ${stroke}/><path d="${browR}" ${stroke}/>${eye(41, 46)}${eye(59, 46)}<path d="${nose}" ${stroke}/>${mouth}${glasses}${beard}</svg>`;
}
