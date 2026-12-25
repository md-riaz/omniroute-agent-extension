# Contributing

## Quick Start

```bash
npm install
npm run typecheck
npm test
npm run smoke
```

## Development Scripts

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type-check both host entrypoints, shared code, and tests with NodeNext settings. |
| `npm test` | Run the focused Node test suite. |
| `npm run smoke` | Import both Pi and OMP entrypoints and verify they load. |

## Local Testing

Link the checkout into either host:

```bash
pi install /absolute/path/to/omniroute-agent-extension
omp plugin link /absolute/path/to/omniroute-agent-extension
```

Then in Pi or OMP:

```text
/omni setup
/omni sync
/model cgpt-web/gpt-5.4-pro
```

## Before Opening a PR

Run:

```bash
npm run typecheck
npm test
npm run smoke
```

Check working tree:

```bash
git status --short
git diff --stat
```

## Documentation Rules

If changing user-visible behavior, update `README.md`.

If changing architecture or core data flow, update `ARCHITECTURE.md`.

If changing function names or scan paths, update `AI.md` so future AI agents do not waste tokens rediscovering the repo.

## Coding Rules

- Keep extension in `index.ts` unless feature grows enough to justify splitting files.
- Add short comments for non-obvious functions.
- Preserve `/model` UX; do not add duplicate providers for prompt tools.
- Keep `omni` as provider name.
- Keep prompt fallback automatic.
- Avoid destructive behavior in `/omni sync`; it should only replace `config.providers.omni.models`.

## Testing (HARD)

Follow `AGENTS.md` Testing (HARD): prefer E2E with a verifiable artifact; do not write unit tests after the code; keep real integration, telemetry, and routing-correctness tests; delete only low-signal unit tests already covered by E2E.

## Testing Checklist

For model sync changes:

- `/omni setup` saves URL/API key.
- `/omni sync` writes models to `~/.pi/agent/models.json`.
- Web-synced models get `tool_calling:false` even when `-web` only appears in OmniRoute `owned_by`/provider metadata.
- Normal models do not get forced into prompt mode.
- Native-only browser bridge IDs/aliases are absent from fresh and cached catalogs even with Responses disabled; direct tests explain incompatibility without fetching completions. Ordinary ChatGPT Web/Codex and other models stay compatible.
- Test the explicit Responses model opt-in, default Chat Completions, cached transport reversal, known native-only exclusion and no endpoint fallback. For real OMP adapter SSE and tool-result qualification run `bun test/omp-responses.integration.ts` with Bun 1.3.14+ and pinned installed dependencies; do not use live credentials.

For cross-host SDK qualification, the lockfile fixture uses `@oh-my-pi/pi-ai@15.8.3`. To reproduce with the declared OMP peer floor, install `@oh-my-pi/pi-ai@15.9.0` in a separate scratch npm project and copy `test/omp-responses.integration.ts` there, pointing its `../shared.ts` import at the reviewed checkout. For Pi, use an isolated `@earendil-works/pi-ai@0.74.0` install and change the fixture's SDK import from `@oh-my-pi/pi-ai/stream` to `@earendil-works/pi-ai`; use Bun 1.3.14 for the same loopback fixture. The declared Pi 0.60.0 coding-agent package was unavailable from npm, so 0.74.0 is the tested published SDK version. These checks exercise SDK stream dispatch, not full host CLI UI, Prime's runtime, or live providers. Keep the project package and lockfile unchanged.

For prompt tool changes:

- `npm run typecheck` passes.
- `npm run smoke` passes.
- A `tool_calling:false` model can trigger a tool call.
- A native model still uses native tool calls.
- Bad `<tool_call>` JSON surfaces correction text instead of silent failure.

## Commit Style

Use descriptive commit messages. Good examples:

```text
Add prompt-tool fallback for web-synced OmniRoute models
Document OmniRoute prompt tool architecture
Preserve raw tool_calling metadata during model sync
```
