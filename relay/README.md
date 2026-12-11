# Hosted relay

A Cloudflare Worker that lets people you allow run Aninipot reviews on your Gemini key, with no secret in their repository.

Their workflow asks GitHub for an OIDC token (`permissions: id-token: write`) and sends it to the relay. The relay checks:

- the token signature, against GitHub's published keys, the issuer, the audience `aninipot-relay` and the expiry;
- the repository owner's numeric ID against your allowlist. IDs survive account renames; names do not.
- the repository is public, unless `ALLOW_PRIVATE` is `true`;
- the model is in `MODELS`, the request is under 1 MB, and the owner has used fewer than `DAILY_LIMIT` requests today (UTC).

It then sends a rebuilt request to Gemini with your key. It does not log tokens or request bodies.

## What you are agreeing to

- Requests from allowlisted repositories use your Gemini quota and are billed to your Google account, if it is billed.
- Their pull request diffs pass through your Worker and your Gemini account. Gemini's free tier terms allow Google to use that data. Tell the people you allow.
- Anyone with write access to an allowlisted repository can send their own prompts through the relay, up to the daily limit. The limits are the only control.

Use a Gemini key from a separate Google Cloud project, so the relay cannot exhaust the quota your own repositories depend on.

## Deploy

Run these from this folder. `wrangler` comes through `npx`; it is not a dependency of the action.

```bash
npx wrangler login                                  # browser sign-in to Cloudflare
npx wrangler kv namespace create USAGE              # put the printed id in wrangler.toml
npx wrangler secret put GEMINI_API_KEY              # paste the relay's Gemini key at the prompt
npx wrangler secret put ALLOWED_OWNER_IDS           # comma-separated owner IDs, see below
npx wrangler deploy
curl https://aninipot-relay.<your-subdomain>.workers.dev/   # prints "aninipot relay"
```

## Allow someone

Look up the account or organization ID, then add it to the list and set the secret again with the full list:

```bash
gh api users/<github-name> --jq .id
npx wrangler secret put ALLOWED_OWNER_IDS           # for example 1234567,7654321
```

To remove someone, set the list again without them. The change applies within seconds.

## How the Aninipot relay was deployed

The public relay at `https://aninipot-relay.phlopentech.org` was created on 2026-12-11 with Wrangler 4, from this folder, on the maintainer's Cloudflare account (Workers Free plan, no cost).

1. Signed in with only the scopes the relay needs:

   ```bash
   npx wrangler login --device --scopes account:read user:read workers:write workers_scripts:write workers_kv:write zone:read workers_routes:write ssl_certs:write
   ```

   The last three scopes are needed only to attach the custom domain.
2. Created the daily counter: `npx wrangler kv namespace create USAGE`. Its id is in `wrangler.toml`.
3. Set the secrets. The key was piped from a local file so it never appeared on screen or in a log:

   ```bash
   printf '<owner ids>' | npx wrangler secret put ALLOWED_OWNER_IDS
   sed -n 's/^GEMINI_API_KEY=//p' ~/.config/aninipot/gemini.env | npx wrangler secret put GEMINI_API_KEY
   ```

4. Deployed with `npx wrangler deploy`. The `routes` entry in `wrangler.toml` attaches `aninipot-relay.phlopentech.org` as a Workers custom domain; Cloudflare creates its DNS record and certificate.
5. Checked it: `curl https://aninipot-relay.phlopentech.org/` prints `aninipot relay`, a request without a token gets HTTP 401, and the [e2e repository](https://github.com/aice09/aninipot-e2e) runs a real review through it (`hosted.yml`).

To change the code or the limits, edit `worker.js` or `wrangler.toml` and run `npx wrangler deploy` again. Secrets are kept across deploys.
