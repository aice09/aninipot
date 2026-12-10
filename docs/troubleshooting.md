---
title: Troubleshooting
permalink: /troubleshooting/
---

# Troubleshooting

The action log names each model attempt and why it failed. The job summary and the `report` output hold the full result.

| Symptom | Cause | Fix |
|---|---|---|
| Notice: "no AI API key" | The secret is not set, or the pull request comes from a fork. | Set the secret. Fork pull requests are skipped by design. |
| Warning: "cannot post the review ... pull-requests: write" | The job token cannot write to pull requests. | Add `pull-requests: write` to the job permissions, or set `post-review: false`. |
| `HTTP 503 ... high demand` | The model is overloaded. Common on free tiers. | Add `fallback-models`. Aninipot retries 503 errors on its own. |
| `HTTP 404 ... no longer available` | The model ID is retired or wrong. | Change `model`. For Gemini, list the models your key can use, as shown in [providers](../providers/#gemini). |
| `HTTP 429 ... limit: 0` | Your plan has no quota for this model. | Use another model, or enable billing with the provider. |
| `HTTP 401` or `403` from the provider | The key is wrong or revoked. | Replace the secret. |
| `timed out after ... ms` | The model took longer than `timeout-seconds`. | Raise `timeout-seconds`, lower `max-diff-chars`, or add a fallback. |
| "all providers failed ... invalid response" | The model returned JSON that does not match the schema, twice. | Use a model that supports structured output. |
| "N findings dropped: quoted code not found" | The model quoted code that is not in the diff. | Nothing to fix. The check worked. Open the details in the review to see them. |
| "Files not reviewed: over the diff size budget" | The pull request is larger than `max-diff-chars`. | Raise `max-diff-chars`, or split the pull request. |
| Status `skipped` and a link to an older review | This commit was already reviewed. | Push a new commit to get a new review. |
| A finding is wrong although its quote is real | The evidence check proves the quoted code exists. It does not prove the model's reasoning. | Reply on the comment and ignore it. Report repeated false positives in an issue with the diff. |
| Inline comments missing, findings shown as a table | GitHub rejected an inline position (HTTP 422). | No action needed. The findings are in the review body. |
