# Contributing

Thank you for helping. Small, focused pull requests are reviewed fastest.

## Setup

You need Node.js 22 or later and Git. There are no dependencies to install.

```bash
git clone https://github.com/aice09/aninipot && cd aninipot
npm test
node src/cli.js skills validate
```

## Rules

- Keep zero runtime dependencies. Use `fetch` and the Node.js standard library.
- Every change to behavior comes with a test. Tests must not use the network: use the `mock` provider or replace `fetch`.
- Never commit an API key, even a revoked one. CI rejects common key patterns.
- Do not edit files in `skillbase/upstream/`. Change the adapted skill instead, or update the pin with `scripts/sync-pstack.mjs`.
- Run `node scripts/gen-docs.mjs` after changing `PROVENANCE.json`.
- Run `node scripts/build-brand.mjs` after changing brand assets. Edit the generator, not the SVG files.
- Add a line under `## [Unreleased]` in `CHANGELOG.md` for any user-visible change.
- Docs follow the technical-writing skill in `skillbase/upstream/pstack/technical-writing/SKILL.md`.

## Add a provider

1. Add an adapter to `src/lib/providers.js` that returns `{ text, usage }` and throws `ProviderError` with `retryable` set correctly.
2. Add contract tests to `tests/providers.test.js` for the request shape and the error cases.
3. Document it in `docs/providers.md`. Mark it "Contract tests only" until someone runs it live.

## Release

Maintainers release by updating `package.json` and `CHANGELOG.md`, merging, then pushing a `vX.Y.Z` tag. The release workflow publishes the release and moves the `vX` tag.
