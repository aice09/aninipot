// SkillBase: discover, parse, validate and compose Agent Skills (SKILL.md with YAML frontmatter).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const SKILLBASE = new URL('../../skillbase/', import.meta.url).pathname;
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function scalar(raw) {
	const v = raw.trim();
	if (v.startsWith('"')) return JSON.parse(v);
	if (v.startsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
	if (v === 'true' || v === 'false') return v === 'true';
	return v;
}

// shortcut: supports the YAML subset skills use (scalars, quoted strings, >- / | blocks, one nested map level).
// Upgrade to a YAML library if skills need lists or deeper nesting.
export function parseFrontmatter(text) {
	const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
	if (!m) throw new Error('missing YAML frontmatter');
	const lines = m[1].split(/\r?\n/);
	const meta = {};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!line.trim() || line.trimStart().startsWith('#')) continue;
		const kv = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
		if (!kv) throw new Error(`cannot parse frontmatter line ${i + 1}: ${line}`);
		const [, key, rest] = kv;
		const value = rest.trim();
		const block = [];
		while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === '')) block.push(lines[++i]);
		if (value === '>-' || value === '>' || value === '|' || value === '|-') {
			const body = block.map((l) => l.trim());
			meta[key] = value.startsWith('>') ? body.filter(Boolean).join(' ') : body.join('\n').trim();
		} else if (value === '' && block.length) {
			meta[key] = {};
			for (const b of block.filter((l) => l.trim())) {
				const nested = /^\s+([A-Za-z0-9_-]+):(.*)$/.exec(b);
				if (!nested) throw new Error(`cannot parse nested line under ${key}: ${b}`);
				meta[key][nested[1]] = scalar(nested[2]);
			}
		} else {
			if (block.some((l) => l.trim())) throw new Error(`unexpected indented line after ${key}`);
			meta[key] = scalar(value);
		}
	}
	return { meta, body: text.slice(m[0].length).trim() };
}

function* skillFiles(dir) {
	if (!existsSync(dir)) return;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const p = join(dir, entry.name);
		if (existsSync(join(p, 'SKILL.md'))) yield join(p, 'SKILL.md');
		else yield* skillFiles(p);
	}
}

/** Load every skill under the roots. Later roots override earlier ones by name. */
export function loadSkills(roots = [SKILLBASE]) {
	const skills = new Map();
	for (const root of roots) {
		for (const file of skillFiles(root)) {
			const rel = relative(root, file);
			const { meta, body } = parseFrontmatter(readFileSync(file, 'utf8'));
			skills.set(meta.name, { name: meta.name, file, rel, meta, body, upstream: rel.startsWith('upstream/') });
		}
	}
	return skills;
}

/** Return a list of problems with one skill. Upstream copies are checked only against the base spec. */
export function validateSkill(skill) {
	const errs = [];
	const { meta } = skill;
	const dir = skill.rel.split('/').at(-2);
	if (!meta.name || !NAME_RE.test(meta.name) || meta.name.length > 64) errs.push('name must be lowercase-hyphenated, 1-64 chars');
	if (meta.name !== dir) errs.push(`name "${meta.name}" must match its folder "${dir}"`);
	if (typeof meta.description !== 'string' || !meta.description.trim() || meta.description.length > 1024) errs.push('description must be 1-1024 chars');
	if (!skill.body) errs.push('body is empty');
	if (skill.upstream) return errs;
	const md = meta.metadata ?? {};
	if (!SEMVER_RE.test(md.version ?? '')) errs.push('metadata.version must be semver');
	for (const k of ['inputs', 'outputs', 'permissions']) if (!md[k]) errs.push(`metadata.${k} is required`);
	if (skill.rel.startsWith('adapted/') && !(md.upstream && md['upstream-commit'])) errs.push('adapted skill needs metadata.upstream and metadata.upstream-commit');
	if (skill.rel.startsWith('adapted/') && !/## Differences from upstream/.test(skill.body)) errs.push('adapted skill needs a "## Differences from upstream" section');
	return errs;
}

/** Resolve a skill and its metadata.composes list into ordered, de-duplicated skills. */
export function resolveSkill(skills, name, seen = new Set(), stack = []) {
	if (stack.includes(name)) throw new Error(`skill cycle: ${[...stack, name].join(' -> ')}`);
	const skill = skills.get(name);
	if (!skill) throw new Error(`unknown skill "${name}"`);
	const out = [];
	const composes = (skill.meta.metadata?.composes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
	if (!seen.has(name)) {
		seen.add(name);
		out.push(skill);
	}
	for (const c of composes) out.push(...resolveSkill(skills, c, seen, [...stack, name]));
	return out;
}

/** The instruction text sent to the model: the main skill first, then each composed skill. */
export function renderInstructions(resolved) {
	return resolved.map((s) => `<skill name="${s.name}" version="${s.meta.metadata?.version ?? 'upstream'}">\n${s.body.replace(/^## Differences from upstream[\s\S]*$/m, '').trim()}\n</skill>`).join('\n\n');
}
