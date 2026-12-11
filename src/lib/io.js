// GitHub Actions runner protocol without @actions/core: inputs, outputs, masking, annotations, job summary.
import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { maskCredentials } from './secrets.js';

export function getInput(name, env = process.env) {
	return (env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] ?? '').trim();
}

// Escape so untrusted text can never start a new workflow command (lines beginning with "::").
const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export function createIO({ env = process.env, write = (s) => process.stdout.write(s) } = {}) {
	const secrets = [];
	// Known keys first, then anything shaped like a credential (a model may quote a secret from the diff).
	const redact = (s) => maskCredentials(secrets.reduce((acc, v) => acc.split(v).join('***'), String(s)));
	const command = (cmd, msg) => write(`::${cmd}::${escapeData(redact(msg))}\n`);
	const appendFile = (file, text) => file && appendFileSync(file, text);
	return {
		redact,
		mask(value) {
			if (!value) return;
			secrets.push(value);
			write(`::add-mask::${escapeData(value)}\n`);
		},
		info: (msg) => write(`${redact(msg).replace(/^::/gm, ': :')}\n`),
		notice: (msg) => command('notice', msg),
		warning: (msg) => command('warning', msg),
		error: (msg) => command('error', msg),
		setOutput(name, value) {
			const delim = `ANINIPOT_${randomBytes(8).toString('hex')}`;
			appendFile(env.GITHUB_OUTPUT, `${name}<<${delim}\n${redact(value)}\n${delim}\n`);
		},
		summary: (markdown) => appendFile(env.GITHUB_STEP_SUMMARY, `${redact(markdown)}\n`),
	};
}
