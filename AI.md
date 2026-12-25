# AI Handoff Guide

This file is the first stop for AI agents. Read this before scanning the repo.

## Repository purpose

`omniroute-agent-extension` is an OmniRoute extension for Pi Coding Agent, Oh My Pi, and Prime Agent.

It does four jobs:

1. `/omni setup` saves OmniRoute URL/API key into the selected agent home and tests protected endpoints with the entered key.
2. `/omni sync` fetches OmniRoute `/v1/models` and syncs models into the host `/model` picker. Configured sessions also perform one quiet sync on startup; repeating autosync is off unless the user enables it.
3. The extension registers one `omni` provider with a host-native `openai-completions` default and model-level opt-in to `openai-responses`.
4. Gateway telemetry reports OmniRoute tok/s, cost, token counts, cache state, and routed model/provider when the gateway emits them.

## Files

| Path | Purpose |
|---|---|
| `shared.ts` | Shared implementation: commands, sync, pricing map, provider registration, health checks, connection log. |
| `omp.ts` | Oh My Pi entrypoint. Uses `OMP_HOME` / `~/.omp/agent`. |
| `compat.ts` | Pi-compatible entrypoint. Uses Prime's home when `PRIME_AGENT_CODING_AGENT_DIR` is set, otherwise Pi's home. |
| `telemetry.ts` | Gateway telemetry parsing for headers, JSON bodies, and final streaming SSE usage. Never invents tok/s from latency. |
| `test/shared.test.ts` | Shared extension tests. |
| `test/telemetry.test.ts` | Telemetry parser and streaming capture tests. |
| `test/native-route.test.ts` | Native-only route exclusions, stale cache cleanup and atomic catalog persistence safeguards. |
| `test/responses-routing.test.ts` | Loopback endpoint routing and Pi/Prime/OMP extension entrypoint compatibility. |
| `test/responses-selection.test.ts` | Explicit Responses opt-in, cache re-derivation and default Chat Completions regression coverage. |
| `test/omp-responses.integration.ts` | Opt-in real OMP SDK loopback streaming, tool calls/results, usage and error qualification (Bun). |
| `README.md` | User-facing install/setup/usage docs. |
| `ARCHITECTURE.md` | Data flow and routing docs. |
| `AGENTS.md` | Mandatory instructions for AI agents editing this repo. |
| `CONTRIBUTING.md` | Dev workflow and contribution rules. |
| `package.json` | Package metadata, host manifests, scripts. |

## Key concepts

### Provider name

The host provider is always:

```text
omni
```

Users switch models normally:

```text
/model cx/gpt-5.5
/model auto/coding
```

Do not create duplicate providers unless explicitly asked.

### Provider API

The provider default remains:

```ts
const PROVIDER_API = "openai-completions";
const RESPONSES_API = "openai-responses";
```

The `responsesModels` config (env override `OMNIROUTE_RESPONSES_MODELS`) and `usesResponses()` / `modelApi()` select the model API. Keep that opt-in explicit, including when reloading the cache; do not infer generic support from provider metadata or manufacture verified Codex client identity. `isNativeCodexWebModel()` keeps known native-only routes out of the generic model catalog independently of opt-in; `isExplicitNativeCodexWebModel()` diagnoses known direct tests, searches and stale selections. Keep ordinary ChatGPT Web and Codex (`chatgpt-web`, `codex`, `cx`) available. The extension does not proxy inference requests. The host sends requests directly to OmniRoute, preserving native SSE streaming and native `tool_calls`.

### Prime Agent manifest behavior

Prime Agent reads the Pi-compatible manifest path. The package therefore exposes only `compat.ts` under `pi.extensions`. It uses `PRIME_AGENT_CODING_AGENT_DIR` when Prime starts it, otherwise it uses Pi's `PI_CODING_AGENT_DIR`. Do not add a separate top-level `prime` manifest key unless real Prime runtime behavior or docs require it.

## Important functions in `shared.ts`

Read in this order:

1. `createOmniExtension()` — shared factory used by `compat.ts` and `omp.ts`.
2. `compat.ts` — selects Prime's home when `PRIME_AGENT_CODING_AGENT_DIR` is set, otherwise Pi's home.
3. `runSetup()` — setup flow, health probe, provider registration, config save.
4. `fetchSyncedModels()` — fetches `/v1/models`, filters chat-capable models, rejects known native-only routes, maps metadata and pricing.
5. `normalizeCost()` — maps OmniRoute `pricing` into host model `cost`.
6. `discoverModels()` — combines auto models with synced models.
7. `buildProviderModelConfig()` — converts a synced model into host provider config.
8. `persistModelsJson()` — updates only `providers[providerName]` in `models.json`. Uses `writeModelsJsonAtomic()` for both sync and cached startup; never truncate the original on failure or overwrite malformed catalog content.
9. `reloadProviderFromModelsJson()` — reloads persisted catalog, derives transport from current config, normalizes legacy API identifiers and saves changed opt-ins.
   The real SDK fixture is `test/omp-responses.integration.ts`; run it separately with Bun. Gateway telemetry reads terminal Responses nested usage without changing the stream.
10. `checkHealth()` / `isOmniRouteReachableHttpStatus()` — treat HTTP `< 500` as reachable.

## Catalog autosync

Autosync behavior lives in `createOmniExtension()`:

- On `session_start`, after a successful health probe, run one quiet sync for configured agents.
- Repeating autosync is controlled by `autoSyncIntervalMinutes` and defaults to `0` (off).
- `/omni autosync on` sets `60` minutes.
- `/omni autosync <number>` treats the number as minutes; `<Nm>` and `<Nh>` are accepted.
- Minimum repeat interval is 5 minutes; lower non-zero values clamp to 5.
- `OMNIROUTE_AUTO_SYNC_INTERVAL_MINUTES` overrides config.
- Always clear interval timers on `session_shutdown`; do not leak duplicate timers across sessions.

## Pricing mapping

OmniRoute `/v1/models` pricing uses USD per million tokens. The host cost object uses the same units.

| OmniRoute field | Host cost field |
|---|---|
| `pricing.input` | `cost.input` |
| `pricing.output` | `cost.output` |
| `pricing.cached` | `cost.cacheRead` |
| `pricing.cache_creation` | `cost.cacheWrite` |

Missing fields become `0`; missing `pricing` keeps the zero-cost fallback.

## Gateway telemetry

`telemetry.ts` wraps host `fetch` only for configured OmniRoute inference URLs:

- `/v1/chat/completions`
- `/v1/responses`
- `/v1/messages`

It reads telemetry from:

- `X-OmniRoute-*` response headers
- JSON `usage.tokens_per_second`
- final streaming SSE `usage.tokens_per_second`, captured incrementally before consumers can cancel after `data: [DONE]`

Never calculate tok/s from latency. OmniRoute owns that measurement.

## Common change requests

### Change OmniRoute sync metadata

Update together:

```ts
OmniApiModel
SyncedModel
fetchSyncedModels()
buildProviderModelConfig()
```

Add or update `test/shared.test.ts`.

### Change pricing behavior

Update `normalizeCost()` and the sync test. Keep negative, missing, and non-finite values from leaking into model config.

### Change setup behavior

Update `runSetup()`. Preserve the current order: verify/register first, then save config. Protected OmniRoute servers may require Authorization for `/v1/models`.

### Change telemetry behavior

Update `telemetry.ts` and `test/telemetry.test.ts`. For streaming, prove the response body still reaches the caller unchanged.

## Test commands

```bash
npm test
npm run typecheck
npm run smoke
npm pack --dry-run
```

Expected smoke output:

```text
omp ok
compat ok
```

## Pitfalls

- Do not reintroduce the old `index.ts` single-entry architecture.
- Do not revive prompt-emulated tool routing unless explicitly asked; current routing uses host-native Chat Completions or explicitly selected standard Responses.
- Do not put `omp.ts` under `pi.extensions`; OMP belongs under `omp.extensions`.
- Do not remove Prime support when porting old PRs.
- Do not derive tok/s locally from latency.
- Do not overwrite the whole docs from stale PR branches; preserve current Pi/OMP/Prime and telemetry docs.
