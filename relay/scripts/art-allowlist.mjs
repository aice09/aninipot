// The only markup a vendored avatar part may contain: plain shapes with presentation attributes. An allowlist, so any
// element, attribute, entity, namespace prefix, comment, CDATA or CSS escape that is not listed fails the check.
const ELEMENTS = new Set(['g', 'path', 'line', 'circle', 'polygon', 'polyline', 'rect', 'ellipse']);
const ATTRIBUTES = new Set(['stroke', 'stroke-width', 'fill-rule', 'stroke-linecap', 'stroke-linejoin', 'd', 'fill', 'transform', 'clip-rule', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-miterlimit']);
const VALUE = /^[A-Za-z0-9 .,#()-]*$/; // numbers, path commands, colours and translate(); no ':', '&', '\', ';' or quotes
const TAG = /<(\/?)([a-z][a-z0-9-]*)((?:\s+[a-z][a-z0-9-]*="[^"]*")*)\s*(\/?)>/gy;

/** Throws unless `body` is a sequence of allowed tags with allowed attributes and nothing between them. */
export function checkArt(body, where = 'part') {
	TAG.lastIndex = 0;
	let at = 0;
	while (at < body.length) {
		TAG.lastIndex = at;
		const m = TAG.exec(body);
		if (!m) throw new Error(`${where}: unexpected markup at ${at}: ${JSON.stringify(body.slice(at, at + 40))}`);
		if (!ELEMENTS.has(m[2])) throw new Error(`${where}: element <${m[2]}> is not allowed`);
		for (const [, name, value] of m[3].matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g)) {
			if (!ATTRIBUTES.has(name)) throw new Error(`${where}: attribute ${name} is not allowed`);
			if (!VALUE.test(value) || /url/i.test(value)) throw new Error(`${where}: value of ${name} is not allowed`);
		}
		at = TAG.lastIndex;
	}
	return body;
}
