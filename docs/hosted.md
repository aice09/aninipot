---
title: No API key
permalink: /hosted/
---
{% raw %}

# Run reviews without your own API key

Normally each reviewer runs on your own model API key. If you would rather not get one, you can use the **Aninipot hosted relay**: a small service run by the Aninipot maintainer that holds a Gemini key and makes the model call for you.

There are three ways to give Aninipot a model:

| Option | You need | Who pays for the model | Where your diff goes |
|---|---|---|---|
| Your own key (recommended) | A key, for example a free one from [Google AI Studio](https://aistudio.google.com/apikey) | You | Your model provider |
| Hosted relay | A public repository; no sign-up form | The relay owner | The relay, then the relay owner's Gemini account |
| Your own relay | A Cloudflare account | You | Your relay, then your Gemini account |

## Use the hosted relay

1. **Nothing to sign up for.** Any public repository can use the relay right away, within the [limits](#limits). You need no account, key or form.
2. **Add the workflow**:

   ```bash
   mkdir -p .github/workflows && curl -fsSL https://raw.githubusercontent.com/aice09/aninipot/v1/examples/hosted-review.yml -o .github/workflows/aninipot-review.yml
   ```

   Or write it yourself. The differences from the normal setup are `provider: hosted`, no key, and the `id-token: write` permission:

   ```yaml
   permissions:
     contents: read
     pull-requests: write
     id-token: write
   jobs:
     review:
       runs-on: ubuntu-latest
       steps:
         - uses: aice09/aninipot/actions/review@v1
           with:
             provider: hosted
             fallback-models: hosted:gemini-flash-latest
             require-review: false
   ```

3. **Open a pull request.** The review appears as usual. The footer reads `AI Reviewer: hosted/gemini-3.5-flash-lite`.

`provider: hosted` works the same way with every reviewer: issue, release, security, commit and documentation. Add `id-token: write` to each workflow that uses it.

Each triaged issue uses one request of your daily relay limit. Issue triage handles only trusted authors' issues by default (`allowed-authors: trusted`), so strangers cannot use up your limit by opening issues. See [who gets triaged](../issue/#who-gets-triaged).

## How it works

The relay runs at `https://aninipot-relay.phlopentech.org`. It never receives a key from you. Instead, your workflow asks GitHub for a short-lived signed token that says which repository and account the run belongs to (`id-token: write` allows this). The relay checks the token's signature against GitHub's published keys, then checks that your account is not blocked, the repository is public and the daily limits have room. Only then does it call Gemini, with a request rebuilt from the fields Aninipot sends.

{% endraw %}{% include relay-diagram.svg %}{% raw %}

Pull requests from forks get no token, so on them the review is skipped, the same as when a fork gets no API key.

## Limits

- Per day (UTC): 20 model requests per repository, 50 per account (a user or organization, across all its repositories), and 500 for everyone together. One review uses one request, or more when it retries or falls back.
- The shared limit keeps the relay inside its Gemini quota. On a busy day it can run out before yours does; use your own key for anything that must not miss a review.
- The example workflow sets `require-review: false`, so a fork pull request, a used-up limit or a relay outage leaves the check green with an `unreviewed` notice instead of red. Remove that line if a pull request must never merge without a review.
- Models: `gemini-3.5-flash-lite` and `gemini-flash-latest`.
- Public repositories only.
- The relay is a free service on the maintainer's free Gemini tier. It can be slow, out of quota, or turned off. Use your own key for anything that must not miss a review.

## Relay pass

If the free limits are not enough, a [relay pass](https://aninipot-relay.phlopentech.org/pass) raises them for one GitHub account, a user or an organization, for 30 days: 300 requests a day for the account and 100 per repository, outside the shared limit. It costs ₱149.00, paid through PayMongo by card, GCash or Maya. It does not renew by itself; buy another before it ends and the days add up. You can buy a pass for any account, for example your organization. Sign in to the [dashboard](https://aninipot-relay.phlopentech.org/dashboard) with GitHub to see the pass, the requests left today and the repositories using it, to disconnect a repository from the pass, or to add days. Anyone can check when a pass ends at [`/pass/status`](https://aninipot-relay.phlopentech.org/pass/status).

Passes are in a test phase: the page says when it is in test mode, and no real money is taken then.

## Privacy

Your pull request diffs and the prompt go through the relay and the maintainer's Gemini account. On Gemini's free tier, Google may use that data to improve its products. The relay does not log tokens or request bodies, but you are trusting its operator. For a pass it keeps the account's ID, name and end date, and each repository using the pass with its request and token counts and last use (up to 50), plus up to 400 days of daily totals; signed in, you see these on the dashboard. PayMongo handles the payment details. Reviews with a pass can run on a Gemini key made for that account in a separate Google Cloud project; the key stays on the relay. Do not use it for code you would not post publicly. For public repositories the code is already public.

## Errors

| Message | Fix |
|---|---|
| `provider hosted needs a GitHub OIDC token` | Add `id-token: write` to the workflow `permissions`. |
| `… is blocked on this relay` | The relay owner blocked the account for abuse. Use your own key. |
| `this relay serves public repositories only` | Use your own key for private repositories. |
| `daily limit reached for <repository>` or `for <account>` | Wait until 00:00 UTC, or use your own key. |
| `the relay has reached its daily limit for everyone` | Everyone's shared limit is used up. Wait until 00:00 UTC, or use your own key. |

## Run your own relay

The relay is [`relay/worker.js`](https://github.com/aice09/aninipot/tree/main/relay), a Cloudflare Worker with no dependencies. [`relay/README.md`](https://github.com/aice09/aninipot/blob/main/relay/README.md) shows how to deploy it on your own Cloudflare account, open it or limit it to people you allow, and block abusers.

{% endraw %}
