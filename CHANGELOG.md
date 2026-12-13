# Changelog

All notable changes to this project are documented here. This project uses [semantic versioning](https://semver.org).

## [Unreleased]

### Changed

- Hosted relay: the requests and tokens charts sit side by side on wide screens and, like the calendar, fit a phone screen without scrolling. The account list moved from the top of the sidebar into the account menu at its foot (switch account, theme, sign out). Text in the disconnect confirmation and in alerts wraps inside its box. The theme control is a shadcn Switch between a sun and a moon. Hovering or tapping a bar, a point of the tokens line or a calendar day shows a popover with the day and its values.

- Hosted relay: the theme toggle showed the sun and the moon together. Each button now has one base display class, so one icon shows for the effective theme (cookie light or dark, or the OS setting with no cookie). A test checks it.

- Hosted relay: the colours, radius and chart tokens are shadcn's stock new-york-v4 neutral values (light and dark), replacing the tuned ones. The success and warning colours stay as extras, as shadcn has none. Chart bars and the usage line use `chart-2`: the stock `chart-1` is 1.5:1 on white. Text fields have a darker border than the stock `input` token (1.26:1 on white), and focus rings are muted-foreground, not the stock ring (2.6:1 on white). Button, badge, alert, table, card and sidebar classes follow the shadcn markup more closely. The font is Tailwind's default stack.

- Hosted relay: the content-security-policy adds `script-src 'self'`, and nothing else changes. The sign-in, pass and dashboard pages are otherwise unchanged in behaviour.

- Hosted relay: the dashboard's sidebar links keep the selected account (`?account=`). The sidebar's "Buy a pass" item is now "Pass".

### Added

- Hosted relay: a Pass page at `/dashboard/pass?account=<id>`, in the app shell, for the account the session holds (other IDs fall back to the first, as on the dashboard). It shows the pass status, what the pass includes (the limits), the price and days, a subscribe or add-days button, a test-mode badge, a refund note (a refund ends its days) and a link to the public status page. The public `/pass` works as before for signed-out visitors.

- Hosted relay: notices after a form submit. A disconnect or reconnect redirects with a notice token and the repository's number, and the dashboard shows a success alert that names the repository (from the account's usage record, never from the URL). A theme change shows a short alert. An unknown token shows nothing. Refused or unknown submits show a destructive alert inside the app shell, with the same status code as before.

- Hosted relay: disconnecting asks first. The Disconnect button opens a confirmation (a disclosure that works without JavaScript: Cancel returns to the page, Disconnect submits). Reconnect needs no confirmation.

- Hosted relay: progressive enhancement with Motion (`motion/mini`, MIT). The page script is served at `GET /assets/app.js` (`text/javascript`, `cache-control: public, max-age=3600`, `nosniff`). It closes menus, the mobile sheet and the confirmation on Escape and on an outside click, and animates the dashboard: cards rise in with a stagger, bars grow from the baseline, the usage line draws in, calendar cells fade in and KPI numbers count up. Reduced motion skips the animations; with JavaScript off every value is shown as written. The bundle is about 11 KB (`ui-js.js`, the minified script plus its escaped string).

- Hosted relay: the build step `npm --prefix relay run build` regenerates `ui-css.js` and `ui-js.js`. Motion and esbuild are development dependencies of `relay/package.json`: the Worker has no runtime dependencies.

- Hosted relay: the dashboard is an app UI. It shows the selected account (`?account=`, default the signed-in user; other IDs fall back to the first): pass status, KPI cards (requests and tokens today, tokens over 30 days, active repositories, days left), server-rendered SVG charts of requests and tokens per day (30 days) and a 53-week requests calendar, the repositories with their tokens, and a billing card. A sidebar lists the session's accounts with avatars. Avatars are generated from each GitHub login. A light or dark theme can be chosen with the navbar toggle (a cookie); with no choice the OS setting applies.

- Hosted relay: the pages use the shadcn sidebar layout. The dashboard has a sidebar (the accounts with an "Active" badge on each active pass, the relay links, a user menu with the theme choice and sign-out) that opens from a menu button on narrow screens, and a top bar with a breadcrumb. Cards, badges, buttons, alerts, separators, progress, empty states, a dropdown and fields are shadcn-style HTML; the charts are shadcn chart cards with the 30-day total in the footer. Still no JavaScript; the sidebar's icon-collapse mode is not ported.
- Hosted relay: the line-art avatars are replaced by Notion-style illustrations by Felix Wong (CC0), via mayandev/notion-avatar, served at `GET /avatar/<login>.svg` from the login alone. The page Content-Security-Policy adds `img-src 'self'`. Attribution is in `NOTICE`.

## [1.1.0] - 2026-12-14

### Changed

- The hosted relay's GitHub OIDC token is minted for the relay's origin (`https://aninipot-relay.phlopentech.org`), not the fixed audience `aninipot-relay`, so a token for one relay is refused by another. The relay accepts its own origin and the values in its `AUDIENCE` setting. Self-hosters: a relay still on older code with only `AUDIENCE = "aninipot-relay"` refuses clients from this version until it is redeployed from this version or its origin is added to `AUDIENCE`. Clients before this version keep working while `aninipot-relay` stays in `AUDIENCE` (it is listed in `wrangler.toml`).
- Hosted relay: a pass holder's usage is recorded after Gemini replies, with the tokens Gemini counted. A failed call still counts as a request, with 0 tokens. The `usage` data for the dashboard adds per-day history (`days`, requests and tokens, the last 400 days), today's tokens (`todayTokens`) and each repository's total tokens (`tk`). The pages and the reply to the client are unchanged.
- Hosted relay hardening: repository IDs and dashboard actions are validated; pass traffic has a relay-wide daily cap (`PAID_GLOBAL_LIMIT`); GitHub account lookups are cached for ten minutes; the pass pages are rate limited per client address; a payment is granted only in PHP; a refused key creation is not retried for ten minutes; the relay is served on its custom domain only (`workers_dev` off).
- Hosted relay: a refund ends the pass it paid for. The webhook takes back that checkout's days (a pass bought in several checkouts keeps the others) and ends the pass now if fewer days remain. Refunds arrive as `payment.refunded` and `payment.refund.updated`; subscribe the webhook to both.
- Hosted relay: dashboard sessions last 2 hours (were 8).
- Hosted relay: sign-out is a POST from the dashboard. A GET to `/logout` only returns to the dashboard.
- Hosted relay: the dashboard's subscribe button sends the account ID, so a signed-in user's purchase is recorded under that account's ID.
- Hosted relay: the pages send `cache-control: no-store`, and the Content-Security-Policy adds `base-uri 'none'`.

### Added

- Hosted relay: a relay pass. At `/pass` on the relay, anyone can buy 30 days of higher limits for a GitHub account (300 requests a day for the account, 100 per repository, outside the shared limit) through PayMongo Checkout. Passes stack and do not renew by themselves. The PayMongo webhook is signature-checked and grants each checkout once. Off on a self-hosted relay until its PayMongo secrets are set.
- Hosted relay: each pass holder can get its own Gemini key in the paid Google Cloud project, created on its first review, kept on the relay, and deleted by a daily cron after the pass ends. Off until the `GCP_SERVICE_ACCOUNT` secret is set.
- Hosted relay: a dashboard at `/dashboard`. Pass holders sign in with GitHub (an OAuth App, read:org) and see, for their own account and each organization they administer: the pass and its end date, a Subscribe or Add days button, the requests used and left today, and the repositories the pass has served (status, today, total, last use). They can disconnect a repository, which then runs on the free limits, and reconnect it. The relay keeps up to 50 repositories per account and does not store the GitHub token. Off until `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SESSION_SECRET` are set. The public `/pass/status` page shows only the pass end date.
- Hosted relay: the pass, dashboard and sign-in pages use a shadcn/ui-style look (Tailwind CSS compiled into `relay/ui-css.js`, light and dark, responsive, no JavaScript). The pages, headers and behaviour are unchanged.

## [1.0.0] - 2026-12-13

The first stable release. Within version 1, no input or output is removed or renamed and no default changes in a way that turns a passing check into a failing one. Use `@v1`; `@v0` stays at 0.3.8 and gets no more changes.

### Upgrade from 0.x

1. Change `@v0` to `@v1` (or pin a v1.0.0 commit SHA with Dependabot, see [Pin the version](https://aice09.github.io/aninipot/getting-started/#5-pin-the-version-for-production)).
2. If the review check is required and forks or Dependabot open pull requests, read the first item below: their check now fails until a maintainer merges them, unless you set `require-review: false`.
3. If you triage issues from people outside the repository, set `allowed-authors: everyone`.

### Breaking

- `require-review` is `true` by default: when no review ran (no API key, as on fork and Dependabot pull requests; every provider failed; or every changed file was skipped), the merge gate fails instead of passing as `unreviewed`. Set `require-review: false` for the old behaviour. The reusable workflow has a `require-review` input too.
- Issue triage handles only issues from the owner, organization members and collaborators by default (`allowed-authors: trusted`), so strangers cannot spend your key or relay limit by opening issues. `contributors` adds anyone with a merged commit, `everyone` restores the old behaviour, and a run with `issue-number` triages any issue.

### Changed

- `@v1` moves to a release only after the end-to-end suite passed on that release and a maintainer approved the move (`promote.yml`); publishing a release no longer moves the major tag.
- `provider: anthropic` no longer sends `temperature`, which API version `2026-10-21` rejects on every model; `deterministic: true` has no effect there.
- Docs: a versioning policy, pinning a commit SHA with Dependabot updates, and which providers have run live.

- Hosted relay: open sign-up. Any public repository can use it with no allowlist, within daily limits per repository (20), per account (50) and for the whole relay (500). The counters moved from KV to a Durable Object, so parallel requests cannot overshoot a limit, and a refused request counts against none. Relay owners can block an account with `relay/allow.sh block`, and keep the old behaviour with `SIGNUP = "allowlist"`.

## [0.3.8] - 2026-12-12

### Changed

- The release workflow runs in a protected `release` environment, so each release waits for a maintainer's approval. Version tags can be created, moved or deleted only by repository admins, and major version tags cannot be deleted.

## [0.3.7] - 2026-12-12

### Security

- Relay: an unknown signing key forces at most one refetch of GitHub's keys a minute; the body limit counts bytes; replies are capped at 32768 output tokens; the relay refuses requests (HTTP 503) when its usage store or daily limit is misconfigured instead of running without a limit; a malformed model path returns 404.
- `relay/.wrangler/` is no longer tracked.
- A fallback on a different provider gets only `fallback-api-key`; `ai-api-key` is never sent to another provider. Before, it was the default.
- When every changed file is skipped (generated, vendored, binary or over the size budget), the merge gate reports `unreviewed` instead of `pass`. A pull request that only deletes files still passes.
- Model text in posts: reference-style link definitions are defused, including inside quotes and lists, the gate verdict comes before the model's summary, commit categories outside the schema are rejected, and issue components stay on one line. Suggested changes carry a note to read them before committing.
- `provider: hosted` accepts only an `https://` `base-url`.
- Release workflow: the tag must point at a commit on `main`, the checkout keeps no credentials, the major tag moves through the API, and the changelog section is matched exactly.
- Docs: the issue triage example and the No API key page explain how to limit triage to trusted authors; the merge gate page explains `require-review` for forks and Dependabot; the reusable workflow page says it runs `@v0` inside.

## [0.3.6] - 2026-12-12

### Fixed

- Release review: the model now gets the list of changed files, so the readiness check can confirm that `CHANGELOG.md` was updated instead of warning that it cannot tell. The `release-notes` skill is 0.2.0.

## [0.3.5] - 2026-12-12

### Security

- Table cells in posted reviews escape a `|` even when the model writes `\|`, and the comment filter also removes the `--!>` closer. Found by CodeQL code scanning, now on for the repository.

## [0.3.4] - 2026-12-12

### Added

- Docs: a search box in the sidebar (press `/` to focus). It searches every page in the browser from a `search.json` index that Jekyll builds; no outside service.
- Dependabot: weekly grouped updates for the SHA-pinned GitHub Actions in the workflows. Dependabot alerts and security updates are on for the repository.

## [0.3.3] - 2026-12-12

### Added

- Docs: a Copy button on every code block. It falls back to selecting the code where the clipboard is not available.

## [0.3.2] - 2026-12-12

### Changed

- Docs: light theme by default, with a Light / Night / Black switch. The footer no longer repeats the pstack credit, which stays in `NOTICE` and on the pstack page.
- The hosted relay now calls Gemini with its own key, in a separate Google project from the maintainer's own reviews.
- Docs: a diagram of how the hosted relay handles a request, on the No API key page and in `relay/README.md`.
- Docs: `id-token: write` is listed as needed for `provider: hosted`; the configuration reference covers `hosted` and all reusable workflow inputs; fixed list formatting on the reviewers and No API key pages; updated the roadmap.

## [0.3.1] - 2026-12-12

### Added

- `relay/allow.sh`: add, remove and list the accounts allowed to use a relay, from a local list file. The relay README describes the steps.

## [0.3.0] - 2026-12-11

### Added

- Hosted relay: `provider: hosted` runs a reviewer without an API key in your repository. The workflow sends a GitHub OIDC token (`id-token: write`) to a relay that checks it, checks the account against an allowlist, and calls Gemini with the relay's key. Public repositories only, 50 requests per account per day. See the new [No API key](https://aice09.github.io/aninipot/hosted/) page.
- `relay/`: the relay itself, a Cloudflare Worker with no dependencies, and how to deploy your own.
- `examples/hosted-review.yml`.

## [0.2.5] - 2026-12-11

### Changed

- The mascot is now a peacock. The logo, icon, favicon, social preview and docs header use it; `mascot/firefly*.svg` are replaced by `mascot/peacock*.svg`.
- The third-party pstack notice moved from `LICENSE` to `NOTICE`, so GitHub detects the license as MIT.

## [0.2.4] - 2026-12-11

### Changed

- Review, issue triage and commit review headings start with 🦚 instead of ✨.

## [0.2.3] - 2026-12-11

### Changed

- Deterministic mode is now opt-in. The default is back to the provider's own temperature, as before 0.2.2. Set `deterministic: true` (CLI: `--deterministic`) to send temperature 0.
- The `temperature` input from 0.2.2 is replaced by `deterministic`. Workflows that set `temperature` get GitHub's "unexpected input" warning and run with the provider default.

### Added

- One-command setup for each reviewer, with no fork: download its example workflow into `.github/workflows/` and set your own key with `gh secret set`. Commands are in the README and on the reviewers docs page.
- Example workflows for the security and documentation reviewers.
- A versions section in the docs: `@v0`, an exact release such as `@v0.2.3`, or a commit SHA.

## [0.2.2] - 2026-12-11

### Added

- `temperature` input on every action, default `0`, and `--temperature` in the CLI. Reviews of the same diff vary less; they are still not identical. `default` leaves the provider's default. A model that rejects the value with HTTP 400 is retried once without it.

## [0.2.1] - 2026-12-11

### Changed

- Shorter posts. Every review, issue triage, commit review and release note ends with one line, `AI Reviewer: <provider>/<model> · <n> input + <n> output tokens`. The extra AI-generated notes and per-comment footers are gone.
- Headings start with ✨ only. The 🪲 emoji showed as an empty box on some systems.
- CI tests on Node 24 and 26.x, and releases build on Node 26.x. The action runtime stays `node24`: the GitHub Actions runner (v2.339.0) supports only `node20` and `node24`.

## [0.2.0] - 2026-12-11

### Changed

- **Behavior change: the review step now fails on P0 and P1 findings by default** (`fail-on: P1`). Set `fail-on: none` to keep the 0.1 behavior of never failing. Make the check required in branch protection to block merges.
- Findings carry a priority from P0 (Blocker) to P4 (Info), mapped from the model's severity. Inline comments show **Finding** and **Resolution**, and the review body lists every finding with its priority, location and resolution.
- The review marker now stores the priority counts. A review posted by 0.1 has no counts, so 0.2 reviews that commit once more.
- `action.yml` files are generated from one spec by `scripts/gen-actions.mjs`.

### Added

- Merge gate with `fail-on`, `override-label` (default `aninipot-override`), `require-review` and a `gate` output (`pass`, `blocked`, `overridden`, `unreviewed`). A re-run applies the gate to the stored counts instead of calling the model again.
- One-click suggested changes (`suggestion` blocks) when a finding quotes whole added lines.
- Deterministic secret scan of added lines (AWS, GitHub, Google, Slack, Stripe, Anthropic, OpenAI keys and private keys). It runs even when the model fails and never repeats the matched value.
- Reviewers as separate actions under `actions/review/`: `issue`, `release`, `security`, `commit` and `documentation`. The security and documentation reviewers post their own review with their own marker and merge gate, so they run beside `actions/review` without skipping it.
- Issue review (`actions/review/issue`): type, P0–P3 priority, duplicates, existing labels, reproduction steps, next step. Labels are applied only with `apply-labels: true`.
- Release review (`actions/review/release`): notes grouped by category with commit citations, semver bump, risk and readiness checks; `update-release` keeps text a person wrote.
- Commit review (`actions/review/commit`): message quality, suggested messages and flags for commits that do not match their message.
- Skills `security-review`, `test-review`, `docs-review`, `issue-triage`, `release-notes`, `commit-review`, and pstack `tdd` and `technical-writing` adapted for CI.
- Priority matrix in the README and docs, generated from the code.
- Credentials are masked in the prompt, in every posted text, log, output and report. The secret scan covers every text patch, including generated and over-budget files.
- A warning when a finding at `fail-on` or higher is dropped by the evidence check.
- CLI `review` prints priorities and suggested code, and takes `--fail-on` (exit 1 when the gate blocks).
- Examples for issue triage, release notes and commit review. The release workflow adds AI notes to each Aninipot release.

## [0.1.0] - 2026-12-11

### Added

- AI pull request review action (`actions/review` and the repository root action) on the `node24` runtime, with no runtime dependencies.
- Evidence check: each finding must quote code from the diff. Findings with a wrong line move to the line that holds the quote. Findings that cite missing files or code are dropped and listed. Findings about removed lines anchor on the old side of the diff.
- Comment-only reviews with inline comments (multi-line when a finding quotes several lines), a fallback to a body-only review when GitHub rejects an inline position, and one review per commit.
- Provider adapters for Gemini, OpenAI, Anthropic, OpenRouter, Ollama and custom OpenAI-compatible APIs, with timeouts, retries, fallback models and token usage reporting.
- SkillBase with the `pr-review` skill, four pstack skills adapted for CI, and 32 unmodified pstack skills pinned to `cursor/plugins@76d1fb3` with SHA-256 provenance.
- Reusable workflow `.github/workflows/ai-review.yml`.
- CLI: `--version`, `doctor`, `skills list|validate|show`, `review --diff|--pr`.
- Firefly mascot, logos, icon, favicon, animated mascot and social preview.
- Documentation site for GitHub Pages.

### Known limitations

- Gemini and the OpenAI-compatible adapter are tested against a live API. The OpenAI, Anthropic, OpenRouter and Ollama endpoints are covered by contract tests only.
- The evidence check proves that a quote is in the diff, not that the analysis is right. Live testing produced one wrong finding with a real quote.
- Only the pull request reviewer exists. The other assistants are on the roadmap.
