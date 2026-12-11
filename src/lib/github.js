// Minimal GitHub REST client over fetch. Only the calls the review action needs.

export class GitHubError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

export function github({ token, apiUrl = 'https://api.github.com', fetchImpl = fetch }) {
	async function call(method, path, body) {
		for (let attempt = 0; ; attempt++) {
			const res = await fetchImpl(`${apiUrl}${path}`, {
				method,
				headers: {
					accept: 'application/vnd.github+json',
					authorization: `Bearer ${token}`,
					'x-github-api-version': '2022-11-28',
					'user-agent': 'aninipot',
					...(body ? { 'content-type': 'application/json' } : {}),
				},
				body: body ? JSON.stringify(body) : undefined,
				signal: AbortSignal.timeout(30000),
			});
			// Secondary rate limits and 5xx are worth one or two retries; everything else is the caller's problem.
			const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
			if ((limited || res.status >= 500) && attempt < 2) {
				const wait = Number(res.headers.get('retry-after')) || 2 ** attempt * 2;
				await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
				continue;
			}
			const text = await res.text();
			if (!res.ok) {
				let msg = text;
				try {
					msg = JSON.parse(text).message ?? text;
				} catch {}
				throw new GitHubError(`GitHub ${method} ${path.split('?')[0]}: HTTP ${res.status}: ${String(msg).slice(0, 300)}`, res.status);
			}
			return { data: text ? JSON.parse(text) : null, link: res.headers.get('link') ?? '' };
		}
	}
	async function paginate(path, limit = 3000) {
		const out = [];
		let next = `${path}${path.includes('?') ? '&' : '?'}per_page=100`;
		while (next && out.length < limit) {
			const { data, link } = await call('GET', next);
			out.push(...data);
			const m = /<([^>]+)>;\s*rel="next"/.exec(link);
			next = m ? m[1].replace(apiUrl, '') : null;
		}
		return out;
	}
	return {
		// Installation tokens (GITHUB_TOKEN) cannot call /user; they post as github-actions[bot].
		// null when the token cannot read /user (GITHUB_TOKEN and App tokens get 403); other errors are real failures.
		whoami: () => call('GET', '/user').then((r) => r.data.login, (e) => {
			if (e.status === 401 || e.status === 403) return null;
			throw e;
		}),
		getPull: (repo, n) => call('GET', `/repos/${repo}/pulls/${n}`).then((r) => r.data),
		listFiles: (repo, n) => paginate(`/repos/${repo}/pulls/${n}/files`),
		listReviews: (repo, n) => paginate(`/repos/${repo}/pulls/${n}/reviews`),
		createReview: (repo, n, review) => call('POST', `/repos/${repo}/pulls/${n}/reviews`, review).then((r) => r.data),
		listPullCommits: (repo, n) => paginate(`/repos/${repo}/pulls/${n}/commits`, 250),
		getIssue: (repo, n) => call('GET', `/repos/${repo}/issues/${n}`).then((r) => r.data),
		listIssues: (repo) => paginate(`/repos/${repo}/issues?state=open&sort=updated`, 200),
		listIssueComments: (repo, n) => paginate(`/repos/${repo}/issues/${n}/comments`),
		createIssueComment: (repo, n, body) => call('POST', `/repos/${repo}/issues/${n}/comments`, { body }).then((r) => r.data),
		listLabels: (repo) => paginate(`/repos/${repo}/labels`, 500),
		addLabels: (repo, n, labels) => call('POST', `/repos/${repo}/issues/${n}/labels`, { labels }).then((r) => r.data),
		listTags: (repo) => paginate(`/repos/${repo}/tags`, 500).then((t) => t.map((x) => x.name)),
		compare: (repo, base, head) => call('GET', `/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`).then((r) => r.data),
		listCommits: (repo, ref) => paginate(`/repos/${repo}/commits?sha=${encodeURIComponent(ref)}`, 250).then((c) => c.reverse()),
		getCommit: (repo, sha) => call('GET', `/repos/${repo}/commits/${sha}`).then((r) => r.data),
		getReleaseByTag: (repo, tag) => call('GET', `/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`).then((r) => r.data),
		updateRelease: (repo, id, patch) => call('PATCH', `/repos/${repo}/releases/${id}`, patch).then((r) => r.data),
	};
}
