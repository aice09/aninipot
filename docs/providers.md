---
title: Providers
permalink: /providers/
---
{% raw %}

# Model providers

A model provider is the API that runs the model. Aninipot talks to each provider over HTTPS with its own small adapter and asks for JSON that matches one findings schema. Every provider gets the same skills and the same evidence check.

| `provider` | Adapter | Default `base-url` | Key | Live-tested |
|---|---|---|---|---|
| `gemini` | Gemini `generateContent` with `responseJsonSchema` | `https://generativelanguage.googleapis.com/v1beta` | Google AI Studio key | Yes |
| `openai` | Chat Completions with `response_format: json_schema` | `https://api.openai.com/v1` | OpenAI key | Contract tests only |
| `openrouter` | Same as `openai` | `https://openrouter.ai/api/v1` | OpenRouter key | Contract tests only |
| `ollama` | Same as `openai` | `http://localhost:11434/v1` | none | Contract tests only |
| `custom` | Same as `openai` | required | optional | Yes, against Gemini's OpenAI-compatible endpoint |
| `anthropic` | Messages API with `output_config.format` | `https://api.anthropic.com` | Anthropic key | Contract tests only |
| `hosted` | Same as `gemini`, through the [hosted relay](../hosted/) | `https://aninipot-relay.phlopentech.org` | none: a GitHub OIDC token (`id-token: write`) | Yes, from 0.3.0 |
| `mock` | Returns `ANINIPOT_MOCK_RESPONSE` or an empty review | none | none | Used by the test suite |

"Contract tests only" means the request and response handling is tested against recorded API shapes, but no live call was made for this release. The inputs and outputs are the same stable 1.x interface for every provider; if a provider's API turns out to differ from its recorded shape, the fix ships as a patch release. Report a problem with any provider in an issue.

Anthropic's API (version `2026-10-21`) no longer accepts `temperature`, so `deterministic: true` has no effect with `provider: anthropic`.

## Gemini

```yaml
- uses: aice09/aninipot/actions/review@v1
  with:
    provider: gemini
    model: gemini-3.5-flash-lite
    fallback-models: gemini:gemini-flash-latest
    ai-api-key: ${{ secrets.GEMINI_API_KEY }}
```

`gemini-3.5-flash-lite` is the default because it worked on the free tier when this release was tested. Free-tier models can return HTTP 503 at busy times, so keep a fallback model. To list the models your key can use:

```bash
curl -s -H "x-goog-api-key: $GEMINI_API_KEY" https://generativelanguage.googleapis.com/v1beta/models | grep '"name"'
```

## OpenAI

```yaml
  with:
    provider: openai
    model: <an OpenAI model ID that supports structured outputs>
    ai-api-key: ${{ secrets.OPENAI_API_KEY }}
```

## Anthropic

```yaml
  with:
    provider: anthropic
    model: claude-opus-5-5
    ai-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

## OpenRouter

```yaml
  with:
    provider: openrouter
    model: <vendor/model from openrouter.ai/models>
    ai-api-key: ${{ secrets.OPENROUTER_API_KEY }}
```

## Ollama and other self-hosted models

A GitHub-hosted runner cannot reach `localhost` on your machine. Run Ollama on a self-hosted runner, or expose it on a URL that only your runners can reach:

```yaml
  with:
    provider: ollama
    model: <model you pulled>
    base-url: http://ollama.internal:11434/v1
```

## Any OpenAI-compatible API

```yaml
  with:
    provider: custom
    base-url: https://llm.example.com/v1
    model: <model ID>
    ai-api-key: ${{ secrets.LLM_API_KEY }}
```

## Mixing providers

Fallback models can use another provider. Give that provider's key in `fallback-api-key`:

```yaml
  with:
    provider: gemini
    ai-api-key: ${{ secrets.GEMINI_API_KEY }}
    fallback-models: anthropic:claude-opus-5-5
    fallback-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

## Token usage

The review footer and the JSON report show input and output tokens as the provider reports them. Aninipot does not estimate cost, because prices change and differ by account. Use the provider's billing page.

## Models and agent runtimes are different things

A model provider supplies a model through an API, and Aninipot's actions call it. An agent runtime, such as Claude Code, Codex, Gemini CLI or Cursor, is a coding environment with its own tools. Agent runtimes do not use these adapters. They can read the SkillBase `SKILL.md` files directly: see [SkillBase compatibility](../skillbase/#compatibility).

## Deterministic mode

Deterministic mode is off by default: Aninipot sends no temperature, and the model uses its provider's default. Turn it on with `deterministic: true` on any action, or `--deterministic` in the CLI.

When it is on, every request is sent with temperature 0, so the model picks its most likely answer and reviews of the same diff vary less. It does not make them identical: in a live test, two Gemini runs at temperature 0 on the same diff returned one finding and then none. The evidence check, the secret scan, the merge gate and the stored gate counts are deterministic whether this mode is on or off.

Some models accept only their default temperature and answer HTTP 400. Aninipot then retries the same model once without temperature and logs that it did.

```yaml
- uses: aice09/aninipot/actions/review@v1
  with:
    ai-api-key: ${{ secrets.GEMINI_API_KEY }}
    deterministic: true
```
{% endraw %}
