// Notion-style avatars for the relay: illustrations by Felix Wong (CC0), vendored from mayandev/notion-avatar into
// avatar-parts.js (see NOTICE). A picture is seeded by the GitHub login (FNV-1a, then a small PRNG), so a login
// always gets the same picture. The Worker serves it at GET /avatar/<login>.svg: a pure function of the login, no GitHub call.
import { PARTS } from './avatar-parts.js';
import { esc } from './html.js';

// GitHub's rules for user and organization names; anything else is not served (404).
export const AVATAR_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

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

// The filter upstream applies to the whole picture: it firms up the edges of the strokes.
const FILTER = '<defs><filter id="filter" x="-20%" y="-20%" width="140%" height="140%" filterUnits="objectBoundingBox" primitiveUnits="userSpaceOnUse" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 20 -10" in="SourceGraphic" result="colormatrix"/><feBlend mode="normal" in="SourceGraphic" in2="colormatrix" result="blend"/></filter></defs>';

/**
 * The avatar as an SVG document for a login. Parts are picked in PARTS' key order (the layer order: face at the bottom,
 * hair on top), the way upstream's random generator composes them. Beard, details and accessories are not used.
 */
export function avatarSvg(login) {
	const r = prng(seedOf(login));
	const layers = Object.entries(PARTS).map(([part, list]) => `<g${part === 'face' ? ' fill="#ffffff"' : ''}>${list[Math.floor(r() * list.length)]}</g>`);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" fill="none">${FILTER}<g filter="url(#filter)">${layers.join('')}</g></svg>`;
}

/** The <img> for a login. Decorative (alt=""): the name is printed next to it. The CSS size class sets the rendered size. */
export function avatar(login, cls = 'size-8') {
	return `<img src="/avatar/${esc(encodeURIComponent(String(login)))}.svg" alt="" width="32" height="32" class="${cls} rounded-full bg-white">`;
}

/** GET /avatar/<login>.svg. Returns null for other paths. */
export function handleAvatar(request) {
	const m = new URL(request.url).pathname.match(/^\/avatar\/([^/]+)\.svg$/);
	if (!m) return null;
	const headers = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff' };
	if ((request.method !== 'GET' && request.method !== 'HEAD') || !AVATAR_LOGIN.test(m[1])) return new Response('Not found', { status: 404, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
	return new Response(avatarSvg(m[1]), { headers: { ...headers, 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });
}
