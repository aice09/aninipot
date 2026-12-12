#!/usr/bin/env node
// Writes every actions/<name>/action.yml and the root action.yml from one spec, so shared inputs never drift.
// Usage: node scripts/gen-actions.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const COMMON = {
	'github-token': ['Token used to read and write on GitHub. The permissions each action needs are in its docs.', '${{ github.token }}'],
	provider: ['Model provider. One of gemini, openai, anthropic, openrouter, ollama, custom, hosted, mock. hosted uses the Aninipot relay instead of a key (needs id-token: write).', 'gemini'],
	model: ['Model ID for the provider. Defaults to gemini-3.5-flash-lite when provider is gemini or hosted; required otherwise.', ''],
	'ai-api-key': ['API key for the provider. Pass it from a repository secret. When empty, the action is skipped with a notice.', ''],
	'base-url': ['API base URL. Required for provider custom. For hosted, the relay URL (default https://aninipot-relay.phlopentech.org). Optional for the others (for example a self-hosted Ollama).', ''],
	'fallback-models': ['Comma-separated provider:model list tried in order when the main model fails, for example gemini:gemini-flash-latest.', ''],
	'fallback-api-key': ['API key for fallback models on a different provider. ai-api-key is never sent to another provider; a fallback on the same provider reuses it.', ''],
	deterministic: ['Deterministic mode: send temperature 0 so the model picks its most likely answer and repeated runs vary as little as the model allows. Off by default (the provider default). A model that rejects temperature 0 is retried without it. Not sent to Anthropic, whose API no longer accepts it.', 'false'],
	'timeout-seconds': ['Timeout for each model request (5-600).', '90'],
	'fail-on-error': ['Fail the step when the action cannot run. By default a failure is a warning. The pull request reviewers still fail their merge gate when no review ran, unless require-review is false.', 'false'],
};

const ACTIONS = {
	review: {
		name: 'Aninipot AI Pull Request Review',
		description: 'Evidence-checked AI review of a pull request with P0-P4 priorities, fix suggestions and a merge gate. Works with Gemini, OpenAI, Anthropic, OpenRouter, Ollama and OpenAI-compatible APIs.',
		icon: 'search',
		inputs: {
			skill: ['SkillBase skill that drives the review, for example pr-review or test-review. The security and documentation reviewers are separate actions.', 'pr-review'],
			'max-findings': ['Most AI findings to post (1-50). Secret-scan findings are always posted.', '10'],
			'max-diff-chars': ['Diff size budget in characters. Files past the budget are listed as not reviewed.', '100000'],
			'post-review': ['Post the review on the pull request. Set false for a dry run that only writes the job summary and report.', 'true'],
			'pr-number': ['Pull request number, for workflow_dispatch runs. Read from the event by default.', ''],
			'fail-on': ['Merge gate: fail the step when a finding at this priority or higher exists. P0, P1, P2, P3, P4 or none.', 'P1'],
			'override-label': ['A pull request label that lets the gate pass despite blocking findings. Add it after a human decides a finding is wrong or accepted.', 'aninipot-override'],
			'require-review': ['Fail the gate when no review could run (no API key, provider failure, every changed file skipped). Set false to let such pull requests pass as "unreviewed", for example when forks or Dependabot open pull requests without access to the key.', 'true'],
		},
		outputs: {
			status: 'reviewed, skipped or failed.',
			gate: 'pass, blocked, overridden or unreviewed.',
			findings: 'Number of findings posted. AI findings quote code found in the diff.',
			'review-url': 'URL of the posted review, or of the earlier review of the same commit.',
			report: 'Path to a JSON report with every finding, dropped finding and skipped file.',
			inline: 'Number of findings posted as inline comments; the rest are in the review body.',
		},
	},
	'review/issue': {
		name: 'Aninipot AI Issue Review',
		description: 'Triage a new issue: type, P0-P3 priority, duplicates, existing labels, reproduction steps and next step, in one comment.',
		icon: 'tag',
		inputs: {
			skill: ['SkillBase skill that drives the triage.', 'issue-triage'],
			'issue-number': ['Issue number, for workflow_dispatch runs. Read from the event by default.', ''],
			'post-comment': ['Post the triage as an issue comment.', 'true'],
			'apply-labels': ['Apply the suggested labels. Off by default: labels are only suggested.', 'false'],
			'max-body-chars': ['Most characters of the issue body sent to the model (500-50000).', '8000'],
			'allowed-authors': ['Whose issues are triaged: trusted (owner, organization members and collaborators), contributors (also anyone with a merged commit) or everyone. Other issues are skipped, so strangers cannot spend the key\'s quota. A run with issue-number set triages any issue.', 'trusted'],
		},
		outputs: {
			status: 'triaged, skipped or failed.',
			type: 'bug, feature, question, documentation, security or chore.',
			priority: 'P0, P1, P2 or P3.',
			labels: 'Comma-separated suggested labels that exist in the repository.',
			duplicates: 'Comma-separated numbers of possible duplicate issues.',
			'comment-url': 'URL of the triage comment.',
			reason: 'Why the issue was skipped, when status is skipped.',
		},
	},
	'review/release': {
		name: 'Aninipot AI Release Review',
		description: 'Release notes, breaking changes, semver advice, risk and readiness checks from the commits since the previous release tag.',
		icon: 'package',
		inputs: {
			skill: ['SkillBase skill that writes the notes.', 'release-notes'],
			tag: ['Release tag to describe. Read from a release event by default.', ''],
			'update-release': ['Append the notes to the GitHub release body. Off by default: notes go to the job summary and the notes output.', 'false'],
		},
		outputs: {
			status: 'generated, skipped or failed.',
			notes: 'Path to the generated Markdown release notes.',
			'version-bump': 'Recommended bump: major, minor or patch.',
			risk: 'Release risk: low, medium or high.',
			base: 'The previous tag the notes start from.',
			'release-url': 'URL of the updated release, when update-release is true.',
			reason: 'Why notes were not generated, when status is skipped.',
		},
	},
	'review/commit': {
		name: 'Aninipot AI Commit Review',
		description: 'Review commit messages, categorize commits and flag commits whose message does not match what they change.',
		icon: 'git-commit',
		inputs: {
			skill: ['SkillBase skill that drives the commit review.', 'commit-review'],
			'post-comment': ['On pull requests, post the result as a comment. Push events only write the job summary.', 'true'],
		},
		outputs: {
			status: 'reviewed, skipped or failed.',
			flagged: 'Number of commits with a weak message or a suspicious change.',
			suspicious: 'Number of commits flagged as suspicious.',
			'comment-url': 'URL of the comment, on pull requests.',
		},
	},
};

// JSON strings are valid YAML scalars, so no quoting rules to get wrong.
const q = (v) => JSON.stringify(v);
function yaml(spec, main) {
	const inputs = { ...COMMON, ...spec.inputs };
	return `# Generated by scripts/gen-actions.mjs. Do not edit.
name: ${q(spec.name)}
description: ${q(spec.description)}
author: Aninipot contributors
branding:
  icon: ${spec.icon}
  color: yellow
inputs:
${Object.entries(inputs).map(([k, [d, def]]) => `  ${k}:\n    description: ${q(d)}\n    default: ${q(def)}`).join('\n')}
outputs:
${Object.entries(spec.outputs).map(([k, d]) => `  ${k}:\n    description: ${q(d)}`).join('\n')}
runs:
  using: node24
  main: ${main}
`;
}

// Specialised pull request reviewers: same inputs and outputs as review, their own skill, marker and gate.
const prReviewer = (name, description, skill, skillText) => ({
	...ACTIONS.review,
	name,
	description,
	inputs: { ...ACTIONS.review.inputs, skill: [skillText, skill] },
});
ACTIONS['review/security'] = prReviewer(
	'Aninipot AI Security Review',
	'Security-focused pull request review with P0-P4 priorities, fix suggestions, a secret scan and its own merge gate.',
	'security-review',
	'SkillBase skill that drives the security review.',
);
ACTIONS['review/documentation'] = prReviewer(
	'Aninipot AI Documentation Review',
	'Documentation-focused pull request review: wrong, missing or unclear docs, with P0-P4 priorities, fix suggestions and its own merge gate.',
	'docs-review',
	'SkillBase skill that drives the documentation review.',
);

const files = Object.fromEntries([
	...Object.entries(ACTIONS).map(([name, spec]) => [`actions/${name}/action.yml`, yaml(spec, 'index.js')]),
	['action.yml', yaml(ACTIONS.review, 'actions/review/index.js')],
]);
export const SPEC = { COMMON, ACTIONS };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const stale = Object.entries(files).filter(([p, text]) => {
		try {
			return readFileSync(join(ROOT, p), 'utf8') !== text;
		} catch {
			return true;
		}
	});
	if (process.argv.includes('--check')) {
		if (stale.length) {
			console.error(`stale: ${stale.map(([p]) => p).join(', ')}. Run node scripts/gen-actions.mjs`);
			process.exit(1);
		}
		console.log('action.yml files are up to date');
	} else {
		for (const [p, text] of Object.entries(files)) writeFileSync(join(ROOT, p), text);
		console.log(`wrote ${Object.keys(files).length} action.yml files`);
	}
}
