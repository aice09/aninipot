// Unified diff helpers. Lines on the new side (added or context) are the only ones a review comment can anchor to.

/** Parse one file patch (as GitHub returns it) into a Map of new-file line number -> line text. */
export function commentableLines(patch) {
	const lines = new Map();
	let n = 0;
	const rows = (patch ?? '').replace(/\n$/, '').split('\n');
	for (const raw of rows) {
		const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
		if (h) {
			n = Number(h[1]);
			continue;
		}
		if (!n || raw.startsWith('\\')) continue;
		if (raw.startsWith('-')) continue;
		// An empty row is a blank context line whose leading space was trimmed by an editor.
		if (raw.startsWith('+') || raw.startsWith(' ') || raw === '') lines.set(n++, raw.slice(1));
	}
	return lines;
}

/** Parse one file patch into a Map of old-file line number -> text, for deleted lines only. */
export function deletedLines(patch) {
	const lines = new Map();
	let n = 0;
	for (const raw of (patch ?? '').replace(/\n$/, '').split('\n')) {
		const h = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(raw);
		if (h) n = Number(h[1]);
		else if (!n || raw.startsWith('+') || raw.startsWith('\\')) continue;
		else if (raw.startsWith('-')) lines.set(n++, raw.slice(1));
		else n++;
	}
	return lines;
}

/** Split `git diff` output into [{ filename, status, patch }] like the GitHub pull files API. */
export function splitGitDiff(text) {
	const files = [];
	let cur = null;
	for (const line of text.split('\n')) {
		if (line.startsWith('diff --git ')) {
			cur = { filename: line.split(' b/').at(-1), status: 'modified', patch: [] };
			files.push(cur);
		} else if (!cur) continue;
		else if (line.startsWith('+++ ')) {
			if (line !== '+++ /dev/null') cur.filename = line.slice(4).replace(/^b\//, '');
			else cur.status = 'removed';
		} else if (line.startsWith('new file')) cur.status = 'added';
		else if (line.startsWith('@@') || cur.patch.length) cur.patch.push(line);
	}
	return files.map((f) => ({ ...f, patch: f.patch.join('\n').replace(/\n$/, '') }));
}

const SKIP = [/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|go\.sum|poetry\.lock|composer\.lock)$/, /(^|\/)(dist|vendor|node_modules)\//, /\.min\.(js|css)$/, /\.(png|jpe?g|gif|ico|pdf|zip|woff2?)$/i];

/** Pick files to review within a character budget. Returns { files, skipped: [{ filename, reason }] }. */
export function selectFiles(files, maxChars) {
	const picked = [];
	const skipped = [];
	let used = 0;
	for (const f of files) {
		if (f.status === 'removed') skipped.push({ filename: f.filename, reason: 'deleted' });
		else if (!f.patch) skipped.push({ filename: f.filename, reason: 'no text diff (binary or too large)' });
		else if (SKIP.some((re) => re.test(f.filename))) skipped.push({ filename: f.filename, reason: 'generated or lock file' });
		else if (used + f.patch.length > maxChars) skipped.push({ filename: f.filename, reason: 'over the diff size budget' });
		else {
			used += f.patch.length;
			picked.push(f);
		}
	}
	return { files: picked, skipped };
}
