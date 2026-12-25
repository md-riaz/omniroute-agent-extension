# Architecture

## Overview

This package provides OmniRoute extensions for Pi Coding Agent, Oh My Pi, and Prime Agent. `compat.ts` is the only Pi-compatible manifest entrypoint: it selects Prime when `PRIME_AGENT_CODING_AGENT_DIR` is set, otherwise Pi. OMP has its own manifest entrypoint:

```text
compat.ts -> PRIME_AGENT_CODING_AGENT_DIR / ~/.prime/agent, otherwise PI_CODING_AGENT_DIR / ~/.pi/agent
omp.ts    -> OMP_HOME / ~/.omp/agent
```

The extension registers `/omni` commands, an `omni` provider, two model-management tools, health monitoring, and gateway telemetry.

## Data flow: setup

```text
/omni setup
  -> ask user for OmniRoute URL
  -> ask user for API key
  -> verify URL with authenticated GET /v1/models when key is present
  -> save <agent-home>/omniroute-agent-extension/config.json
  -> discover models
  -> write <agent-home>/models.json
  -> register/refresh omni provider
```

Saved provider shape:

```json
{
  "providers": {
    "omni": {
      "baseUrl": "https://example.com/v1",
      "api": "openai-completions",
      "apiKey": "...",
      "authHeader": true,
      "models": []
    }
  }
}
```

## Data flow: sync

```text
/omni sync
  -> GET {OMNI_URL}/v1/models
  -> filter non-chat/image-only models
  -> normalize input modalities
  -> copy context/max token/reasoning metadata
  -> map OmniRoute pricing into host model cost
  -> apply explicit per-model Responses opt-in; skip known native-only bridge models
  -> write config.providers.omni.models
  -> refresh host model registry
  -> re-register omni provider
```

Pricing map:

| OmniRoute `/v1/models` field | Host model `cost` field |
|---|---|
| `pricing.input` | `cost.input` |
| `pricing.output` | `cost.output` |
| `pricing.cached` | `cost.cacheRead` |
| `pricing.cache_creation` | `cost.cacheWrite` |

Missing pricing fields become `0`; models without a `pricing` object keep zero cost.

## Catalog autosync

Configured sessions perform one quiet catalog sync on `session_start` after the `/v1/models` health probe succeeds. This keeps the picker fresh once per session without requiring a manual `/omni sync` every time.

Repeating background autosync is off by default:

```json
{
  "autoSyncIntervalMinutes": 0
}
```

Users can enable or tune it with `/omni autosync`:

- `/omni autosync status` shows the current setting and whether the interval timer is active.
- `/omni autosync on` enables a 60-minute interval.
- `/omni autosync off` disables the repeating timer. Manual `/omni sync` still works.
- `/omni autosync 30` or `/omni autosync 2h` sets the interval in minutes or hours.

Intervals below 5 minutes clamp to 5 minutes. The implementation stores minutes in config and converts to milliseconds only for `setInterval()`. `session_shutdown` clears the timer so repeated sessions do not leak duplicate intervals. A new `session_start` stops any previous autosync timer before creating a new one.

The quiet startup sync does not depend on the repeating timer setting; `autoSyncIntervalMinutes: 0` means “do the startup sync, but do not keep syncing in the background.”

## Request routing

All synced models use the host's built-in OpenAI-compatible provider, with a Chat Completions default and per-model override:

```ts
const PROVIDER_API = "openai-completions";
const RESPONSES_API = "openai-responses";
```

`responsesModels` comes from saved config or the `OMNIROUTE_RESPONSES_MODELS` environment override. `modelApi()` derives the model API using the same glob semantics as include/exclude filters. Unmatched models still use Chat Completions; cached startup derives transport again so removing an opt-in also reverts the cached registration. Only changed managed catalog entries are rewritten; unrelated providers are preserved.

The extension does not proxy or rewrite inference requests. The host sends requests directly to OmniRoute and handles SSE, tool calls/results, usage, and errors. `/omni test` selects the configured endpoint; its Responses smoke request validates the standard completed response and extracts output text from message content. Errors are not retried through the other transport.

The catalog excludes known native-only `chatgpt-web-codex` / `cgpt-codex` IDs and catalog metadata. Those routes require verified Codex client identity and thread/turn context. Generic Responses does not fulfill that contract. Unknown server-side combo/alias composition cannot be inferred from model ID alone. The `/omni test` and targeted `/omni models` commands refuse known explicit native-only IDs before dispatch, and model selection warns on a stale known route.

## Gateway telemetry

After inference, the extension wraps host `fetch` for OmniRoute `/v1/chat/completions`, `/v1/responses`, and `/v1/messages` calls. Standard Responses terminal SSE events carry model and usage under `response`; the telemetry reader extracts that payload while preserving explicit gateway top-level metrics and header precedence. It never sums usage across events or estimates tok/s.

It captures:

- `X-OmniRoute-*` headers from non-streaming responses
- `usage.tokens_per_second` from JSON bodies
- final SSE `usage.tokens_per_second` from streaming responses
- routed model/provider, cost, token counts, cache state, and fallback count when OmniRoute emits them

The stream wrapper passes chunks through unchanged. It never derives tok/s from tokens divided by latency; missing gateway tok/s stays unavailable.

## Model persistence

`persistModelsJson()` preserves existing `models.json` content and replaces only `providers[providerName]`. Manual sync and cached startup use `writeModelsJsonAtomic()`: validate regular targets before reading, create an exclusive restrictive temporary file beside the target, write and sync it, preserve an existing mode, then rename. Failures before replacement preserve the original; temporary files are cleaned up. Existing valid symlinks resolve to their regular target without replacing the link. Dangling/nonregular targets, hard-linked replacements and POSIX replacements with a different owner/group are refused. Existing permission bits are preserved; filesystem ACL/extended-attribute preservation and Windows ACL inheritance have not been qualified. Malformed existing JSON is not replaced. This is atomic replacement, not cross-process locking or a power-loss guarantee. As before, a manual sync can update the in-memory registration even if persisting it subsequently fails. Legacy catalog entries from earlier Pi-only releases are normalized to `openai-completions` on load unless their model ID is explicitly opted into standard Responses.

## Health checks

`checkHealth()` probes `/v1/models` with the configured API key. HTTP responses below 500 count as reachable because 401/403 are auth/setup problems, not network downtime. Transport errors and 5xx responses are logged to `<agent-home>/omniroute-agent-extension/connection.log`.

## Auto models

The extension prepends OmniRoute virtual model IDs unless `/v1/models` already returns them:

```text
auto
auto/coding
auto/fast
auto/cheap
auto/offline
auto/smart
auto/lkgp
```

OmniRoute resolves these server-side.
