// Deterministic secret scan of added diff lines. Runs on every pull request review, with or without AI.
// Findings never contain the matched value: not in the comment, the summary, the report or the logs.
import { commentableLines } from './diff.js';

const PATTERNS = [
	['AWS access key ID', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
	['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
	['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
	['Slack token', /\bxox[abposr]-[0-9A-Za-z-]{10,}/],
	['Stripe live secret key', /\b[sr]k_live_[0-9A-Za-z]{20,}/],
	['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
	['OpenAI API key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
	['private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
];

const GLOBAL = PATTERNS.map(([, re]) => new RegExp(re.source, 'g'));
/** Replace anything that looks like a credential. Used on every posted, logged or prompted text. */
export const maskCredentials = (text) => GLOBAL.reduce((s, re) => s.replace(re, '[credential removed]'), String(text));

/** Return P0 security findings for added lines that look like credentials. */
export function scanSecrets(files, patchFor = (f) => f.patch) {
	const findings = [];
	for (const f of files) {
		const added = new Set((patchFor(f) ?? '').split('\n'));
		for (const [line, text] of commentableLines(patchFor(f))) {
			if (!added.has(`+${text}`)) continue;
			const hit = PATTERNS.find(([, re]) => re.test(text));
			if (!hit) continue;
			findings.push({
				title: `Possible ${hit[0]} committed`,
				severity: 'critical',
				category: 'security',
				path: f.filename,
				line,
				side: 'RIGHT',
				evidence: '',
				explanation: `Line ${line} adds text that looks like a credential (${hit[0]} pattern). Anyone who can read this repository or its history can use a committed credential.`,
				recommendation: 'Remove it from the change, rotate the credential now (it stays in Git history), and load it from a secret store or an environment variable.',
				confidence: 'high',
				suggestion: '',
				deterministic: true,
				moved: false,
			});
		}
	}
	return findings;
}
