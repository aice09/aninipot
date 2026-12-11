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
