# Hosted relay

A Cloudflare Worker that runs Aninipot reviews on your Gemini key for other people's public repositories, with no secret in their repository. With `SIGNUP = "open"` anyone can use it within daily limits; with `SIGNUP = "allowlist"` only the accounts you add.

Their workflow asks GitHub for an OIDC token (`permissions: id-token: write`) and sends it to the relay. The relay checks:

- the token signature, against GitHub's published keys, the issuer, the audience and the expiry. The audience is the relay's own origin (`https://<your relay host>`), or a value listed in `AUDIENCE`. Clients before v1.1.0 mint `aninipot-relay`, so `wrangler.toml` lists it;
- the repository owner's numeric ID is not on the blocklist (`BLOCKED_OWNER_IDS`) and, unless `SIGNUP` is `open`, is on the allowlist (`ALLOWED_OWNER_IDS`). IDs survive account renames; names do not.
- the repository is public, unless `ALLOW_PRIVATE` is `true`;
- the model is in `MODELS` and the request is under 1 MB;
- today's (UTC) requests are under all three limits: `REPO_LIMIT` for the repository, `DAILY_LIMIT` for its owner (a user or organization, across all their repositories) and `GLOBAL_LIMIT` for the whole relay. A refused request counts against none of them. The counters live in one Durable Object (`QUOTA`), so parallel requests cannot overshoot. Without `QUOTA`, or with a limit that is not a positive whole number, the relay answers 503 to every request instead of running without a limit.

It then sends a rebuilt request to Gemini with your key. It does not log tokens or request bodies.

## What you are agreeing to

- Every request the relay serves uses your Gemini quota and is billed to your Google account, if it is billed. `GLOBAL_LIMIT` is the most the relay sends in a day: keep it at or under the key's daily quota, and if the project is billed, treat it as a spending ceiling.
- Pull request diffs pass through your Worker and your Gemini account. Gemini's free tier terms allow Google to use that data. The [No API key](https://aice09.github.io/aninipot/hosted/) page tells users this.
- Anyone with write access to a repository the relay serves can send their own prompts through it, up to the limits. With open sign-up, anyone can create accounts and repositories, so `DAILY_LIMIT` and `REPO_LIMIT` keep one user from crowding out the rest and `GLOBAL_LIMIT` bounds the total. Block abusers with `./allow.sh block`.

Use a Gemini key from a separate Google Cloud project, so the relay cannot exhaust the quota your own repositories depend on. Gemini quotas are per project, not per key, so extra keys in the same project add no quota.

## Deploy

Run these from this folder. `wrangler` comes through `npx`; it is not a dependency of the action.

Self-hosted relays: from v1.1.0 clients mint a token whose audience is the relay's origin. A relay deployed from v1.1.0 or later accepts that origin on its own. A relay still running older code, with `AUDIENCE = "aninipot-relay"` only, refuses v1.1.0 clients until you either redeploy it from v1.1.0 or add its origin to `AUDIENCE` (comma-separated). Clients before v1.1.0 send `aninipot-relay`, which stays accepted while it is listed in `AUDIENCE`, as in `wrangler.toml`.

```bash
npx wrangler login                                  # browser sign-in to Cloudflare
npx wrangler secret put GEMINI_API_KEY              # paste the relay's Gemini key at the prompt
./allow.sh list                                     # SIGNUP = "allowlist" only: creates the list with you, see below
npx wrangler deploy                                 # creates the QUOTA Durable Object on the first deploy
curl https://<your relay host>/                     # prints "aninipot relay"; wrangler.toml has workers_dev = false, so only the route in wrangler.toml serves
```

## How a request flows

```mermaid
sequenceDiagram
    participant W as Workflow (GitHub Actions)
    participant G as GitHub OIDC
    participant R as Relay (Cloudflare Worker)
    participant M as Gemini
    W->>G: request token (audience = the relay's origin)
    G-->>W: signed token: repository, owner ID, expiry
    W->>R: generateContent + Bearer token
    R->>G: JWKS (cached 1 hour)
    Note over R: verify RS256 signature, iss, aud, exp/nbf<br/>owner not blocked (and allowlisted unless SIGNUP=open)<br/>public repository, allowed model, size
    R->>R: QUOTA: repository, owner and relay-wide daily counts
    alt any check fails
        R-->>W: 400 / 401 / 403 / 429, Gemini is not called
    else all checks pass
        R->>M: rebuilt body + GEMINI_API_KEY
        M-->>R: findings JSON
        R-->>W: findings JSON
    end
```

## Sell a relay pass

A pass gives one GitHub account higher limits for `PASS_DAYS` days: `PAID_DAILY_LIMIT` a day for the account and `PAID_REPO_LIMIT` per repository, outside the shared `GLOBAL_LIMIT`. `PAID_GLOBAL_LIMIT` (default 3000 a day) caps all pass traffic together, so passes cannot exhaust the key; `GLOBAL_LIMIT` caps free traffic only. Anyone buys it at `/pass` on the relay, paying through [PayMongo Checkout](https://docs.paymongo.com/) (card, GCash or Maya). It does not renew by itself; a second pass adds its days. The pass pages `/pass` (POST) and `/pass/status` (GET) allow 20 requests a minute per client address through the `PASS_RATE` Rate Limiting binding in `wrangler.toml`; the binding is skipped when it is absent, as on a self-hosted relay without a rate limit namespace. Requests from pass holders use `GEMINI_PAID_API_KEY`, a key from a separate, billed Google Cloud project, when it is set, and the shared key otherwise.

1. Put the PayMongo secret key in the Worker. Use the test key (`sk_test_…`) until you have tested a purchase:

   ```bash
   sed -n 's/^PAYMONGO_SECRET_KEY=//p' ~/.config/aninipot/paymongo.env | npx wrangler secret put PAYMONGO_SECRET_KEY
   ```

2. Register the webhook and store its signing secret, without printing it. The webhook must subscribe to `checkout_session.payment.paid`, `payment.refunded` and `payment.refund.updated`:

   ```bash
   K=$(sed -n 's/^PAYMONGO_SECRET_KEY=//p' ~/.config/aninipot/paymongo.env)
   curl -s https://api.paymongo.com/v1/webhooks -u "$K:" -H 'content-type: application/json' \
     -d '{"data":{"attributes":{"url":"https://<your relay>/paymongo/webhook","events":["checkout_session.payment.paid","payment.refunded","payment.refund.updated"]}}}' \
     | jq -r .data.attributes.secret_key | npx wrangler secret put PAYMONGO_WEBHOOK_SECRET
   ```

3. Optional: `npx wrangler secret put GEMINI_PAID_API_KEY` (the paid project's Gemini key), and `GITHUB_TOKEN` (a fine-grained token with no permissions) if GitHub's anonymous rate limit makes the account lookup on `/pass` fail.
4. Optional, per-account keys: give each pass holder its own Gemini key in the paid project `GCP_PROJECT` ([`keys.js`](keys.js)). In that project, enable the API Keys API, create a service account with only the **API Keys Admin** role, download a JSON key for it, then:

   ```bash
   npx wrangler secret put GCP_SERVICE_ACCOUNT < ~/.config/aninipot/relay-keys-sa.json
   ```

   The relay creates the key `aninipot-owner-<account ID>`, restricted to the Generative Language API, on the account's first review with a pass, and keeps it in the `passes` store; buyers never see it. A daily cron (`[triggers]` in `wrangler.toml`) deletes the keys of passes that have ended; Google keeps a deleted key 30 days, and a returning buyer gets it back. Quota is per project, so the keys add no capacity: they give per-account usage in Cloud Monitoring and let you cut off one account by deleting its key. If Google refuses, the review runs on `GEMINI_PAID_API_KEY`, else the relay key.

Every checkout carries `metadata.app = "aninipot"`, the GitHub account's ID and name. The webhook checks the signature (`Paymongo-Signature`, the `te` value in test mode and `li` in live mode, chosen by the key, not by the event), the tag, the mode and the amount, and grants each checkout session once. A refund (`payment.refunded` or `payment.refund.updated`) is checked with PayMongo's API too: when the payment is refunded (a refund that did not fail, or a fully refunded payment), the checkout's days are taken back, and the pass ends now if fewer days remain. Days from other checkouts stay. A refund of a checkout that was never granted blocks its later grant. Payments of other apps on the same PayMongo account are acknowledged and ignored. Passes are kept in the `QUOTA` Durable Object (`passes` instance): account ID, name and end date. For each pass holder it also keeps the repositories served (up to 50, the least recently used dropping off) with a request count and last use, and the count for today; the [dashboard](#dashboard) shows them to the signed-in account. The public `/pass/status?account=<name>` page shows only the pass end date.

Before going live: switch to live keys and a live webhook, publish terms and a refund policy, and check a test purchase end to end with a [test card](https://docs.paymongo.com/docs/testing).

### Dashboard

At `/dashboard`, a pass holder signs in with GitHub and manages the pass for their own account and every organization where they are an admin: the end date, a button to subscribe or add days, requests used and left today, and the repositories the pass has served, each of which they can disconnect (its reviews then run as if there were no pass: the free limits, or a refusal on an allowlist relay) or reconnect. A user sees at most 20 accounts: their own and the first 19 organizations they administer. A repository appears the first time it runs a review with the pass.

1. On GitHub, **Settings → Developer settings → OAuth Apps → New OAuth App**: homepage `https://<your relay>/dashboard`, callback URL `https://<your relay>/auth/callback`. Generate a client secret.
2. Store the three secrets, without printing them:

   ```bash
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
   ```

The app asks for `read:org`, to list the organizations the user administers; organizations that restrict OAuth Apps must approve it before they appear. The relay uses the GitHub token once, at sign-in, and keeps only a signed cookie (2 hours) with the account IDs and names. Sign-out is a button that posts to `/logout` from the dashboard; a plain GET to `/logout` only returns to the dashboard. A user removed as an organization admin keeps access until the cookie expires. Changing `SESSION_SECRET` signs everyone out.

## Web UI

The pages (`/pass`, `/pass/status`, `/dashboard`, `/dashboard/pass`, sign-in and errors) are server-rendered HTML and work with JavaScript off. They are styled with Tailwind CSS v4 and shadcn/ui's stock neutral theme (new-york-v4, radius 0.625rem, light and dark), with Tailwind's default font stack (no web fonts). The theme follows the visitor's OS unless they choose one: the navbar's sun/moon button posts to `/theme`, which sets a one-year `theme` cookie (light or dark) and returns to the same page with a short notice. Signed-in pages get the shadcn sidebar layout: the session's accounts (the selected one marked, a badge for an active pass), the Dashboard, Pass and Docs links, and a user menu with the theme choice and sign-out. Below `md` the same sidebar opens from a menu button. The top bar has the breadcrumb and the theme toggle. Signed-out pages keep a simple navbar. The sidebar's icon-collapse mode is not ported. Menus and the disconnect confirmation are `<details>` disclosures: they work without JavaScript. `ui/app.js` adds Escape and outside-click closing, and Motion (`motion/mini`) animates the dashboard: cards rise in, bars grow from the baseline, the usage line draws in, calendar cells fade in and KPI numbers count up. The animation starts only when JavaScript runs and is skipped under `prefers-reduced-motion`. The Worker serves the bundle at `/assets/app.js` (`text/javascript`, cached an hour). The page Content-Security-Policy adds `script-src 'self'` and nothing else. `ui.js` holds the HTML helpers, `theme.js` the toggle, `avatar.js` the avatars and `charts.js` the server-rendered SVG charts. Build: `npm --prefix relay ci && npm --prefix relay run build` regenerates `ui-css.js` (from `ui/input.css`) and `ui-js.js` (from `ui/app.js`, bundled and minified with esbuild). Commit both generated files, and rebuild after any change to `ui/` or to the classes in the relay sources: CI does not rebuild them. The tests check that every class the pages use has a rule in `ui-css.js`.

Avatars: each GitHub login gets a Notion-style illustration, chosen deterministically from the lower-cased login. The artwork is vendored into `avatar-parts.js` by `node relay/scripts/vendor-notion-avatar.mjs` (it needs `gh`, pins the upstream commit it fetched, and refuses any part that is not plain SVG art). Two upstream glasses (indexes 12 and 13) are left out because they use an internal mask. The Worker serves `GET /avatar/<login>.svg` from the login alone, with no GitHub call; the pages reference it through `img-src 'self'`. Attribution: "Notion-style illustrations by Felix Wong (CC0), via mayandev/notion-avatar", in the repository's `NOTICE`. `ui/input.css` holds the tokens. The compiled stylesheet is committed as `ui-css.js`. After editing either, run `npm --prefix relay ci && npm --prefix relay run css`. Only the build needs `node_modules`; the Worker itself has no dependencies.

## Block someone

With open sign-up, nobody has to ask. If an account abuses the relay, block it; it gets HTTP 403 within seconds, in every `SIGNUP` mode:

```bash
cd relay
./allow.sh block <github-name>    # a user or organization
./allow.sh unblock <github-name>
./allow.sh blocked                # show the list
```

The blocklist is kept in `~/.config/aninipot/blocked-owners.txt` and sent as the `BLOCKED_OWNER_IDS` secret, the same way as the allowlist below.

## Allow someone

With `SIGNUP = "allowlist"`, the relay serves only the GitHub accounts and organizations whose IDs are in the `ALLOWED_OWNER_IDS` secret. Cloudflare cannot show a secret back, so `allow.sh` keeps the list in a local file, `~/.config/aninipot/allowed-owners.txt` (one `<id>  # <name>` per line, readable only by you, never in the repository), and sends the whole list on every change. It needs `gh` signed in and Wrangler signed in to the relay's Cloudflare account.

```bash
cd relay
./allow.sh list               # show the list; the first run creates it with your own account
./allow.sh add <github-name>  # a user, or the organization that owns their repository
./allow.sh remove <github-name>
./allow.sh sync               # send the file again, for example after a failed push
```

- **Add:** someone asks for access, usually in Discussions, with their GitHub name. If their repository belongs to an organization, add the organization's name instead. Then point them to the [No API key](https://aice09.github.io/aninipot/hosted/) page.
- **Remove:** they lose access within seconds. `remove` also finds a renamed account, by ID or by the name in the file. The script refuses to remove the last account.
- **Rename:** nothing to do. The relay checks the numeric ID, which never changes. Edit the name after `#` in the file if you like.
- **Move to an organization:** `add` the organization, then `remove` the personal account if it no longer needs access.

No redeploy is needed. Before the first `add`, make sure everyone you allowed by hand is in the file: the next change replaces the secret with the file's list.

## How the Aninipot relay was deployed

The public relay at `https://aninipot-relay.phlopentech.org` was created on 2026-12-11 with Wrangler 4, from this folder, on the maintainer's Cloudflare account (Workers Free plan, no cost).

1. Signed in with only the scopes the relay needs:

   ```bash
   npx wrangler login --device --scopes account:read user:read workers:write workers_scripts:write workers_kv:write zone:read workers_routes:write ssl_certs:write
   ```

   The last three scopes are needed only to attach the custom domain.
2. Created a KV namespace `USAGE` for the daily counter. Since 2026-12-13 the counters are in the `QUOTA` Durable Object instead, created by `npx wrangler deploy` from the `[[migrations]]` entry in `wrangler.toml`; the KV namespace is unused.
3. Set the secrets. The key was piped from a local file so it never appeared on screen or in a log:

   ```bash
   printf '<owner ids>' | npx wrangler secret put ALLOWED_OWNER_IDS
   sed -n 's/^GEMINI_API_KEY=//p' ~/.config/aninipot/gemini.env | npx wrangler secret put GEMINI_API_KEY
   ```

4. Deployed with `npx wrangler deploy`. The `routes` entry in `wrangler.toml` attaches `aninipot-relay.phlopentech.org` as a Workers custom domain; Cloudflare creates its DNS record and certificate.
5. Checked it: `curl https://aninipot-relay.phlopentech.org/` prints `aninipot relay`, a request without a token gets HTTP 401, and the [e2e repository](https://github.com/aice09/aninipot-e2e) runs a real review through it (`hosted.yml`).

To change the code, the limits or the sign-up mode, edit `worker.js` or `wrangler.toml` and run `npx wrangler deploy` again. Secrets are kept across deploys.
