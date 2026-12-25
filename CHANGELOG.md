# Changelog

## Unreleased

### Added

- Add explicit per-model standard OpenAI Responses API support via `responsesModels` / `OMNIROUTE_RESPONSES_MODELS`, using the host-native adapter and keeping Chat Completions as the default. Smoke tests follow the selected endpoint; known native-only Codex browser routes are excluded from the generic model catalog.

### Fixed

- Atomically replace the shared model catalog; failed writes and malformed existing catalogs no longer overwrite unrelated provider settings.
- Exclude the native-only ChatGPT Web (Codex) bridge from agent catalogs and give a clear compatibility diagnostic for known direct model IDs (#38); preserve regular ChatGPT Web and Codex routes.
- Capture nested usage in standard Responses terminal SSE events without changing the stream or overriding gateway metrics.
- Capture streaming `usage.tokens_per_second` as each SSE chunk arrives, so a client that stops at `data: [DONE]` still reports OmniRoute tok/s.
- Use one Pi-compatible entrypoint that selects Prime's agent home through `PRIME_AGENT_CODING_AGENT_DIR`, otherwise Pi's. This prevents duplicate OmniRoute tools and commands while preserving direct GitHub installation for Pi, OMP, and Prime Agent.

## 3.2.3

### Added

- Add safe API key resolution for extension-owned OmniRoute requests.
- Support `apiKeyEnv` and `$ENV_VAR` references so users can keep keys outside config files.
- Support command-backed `!command` API keys only when explicitly enabled with `allowApiKeyCommand: true` or `OMNIROUTE_ALLOW_API_KEY_COMMAND=true`.

### Fixed

- Do not send literal `!command` values as bearer tokens when command-backed key resolution is disabled.

## 3.2.2

### Added

- Add include and exclude model glob filters with `OMNIROUTE_INCLUDE_MODELS` and `OMNIROUTE_EXCLUDE_MODELS` env overrides to reduce model picker clutter without requiring OmniRoute management tokens.
- Add OmniRoute provider compatibility defaults for session affinity and prompt cache reuse.
- Add current `auto/best-*` routing model IDs to the built-in auto model list.

### Changed

- Health checks now try the lightweight `/api/health/ping` endpoint first and fall back to `/v1/models` when that endpoint is unavailable.

## 3.2.1

### Fixed

- Link Prime Agent in the README intro so npm users can reach the Prime Agent project directly.

## 3.2.0

### Added

- Prime Agent support through `prime.ts`, registered under the Pi-compatible manifest that Prime Agent reads today.
- Gateway telemetry for OmniRoute inference calls. The extension reports routed model, provider, cost, token counts, cache state, fallback count, and tok/s when OmniRoute emits them.
- Streaming telemetry capture for final SSE `usage.tokens_per_second`, while passing the response stream through unchanged.
- OmniRoute pricing sync from `/v1/models` into host model `cost` fields.
- Catalog autosync. Configured sessions run one quiet startup sync after health passes. Repeating background sync is off by default and can be enabled with `/omni autosync on`.
- `/omni autosync status/on/off/<minutes>` controls. `on` uses 60 minutes, non-zero values below 5 minutes clamp to 5, and `OMNIROUTE_AUTO_SYNC_INTERVAL_MINUTES` can override saved config.
- `scripts/sync-once.ts` for one-off catalog syncs outside the agent UI.
- E2E-first contributor docs for safer future PRs.

### Changed

- `/v1/models` health checks now treat HTTP 401, 403, and other client responses below 500 as reachable. Auth failures are setup problems, not gateway downtime.
- Synced model metadata now includes per-model pricing when OmniRoute provides it.
- Documentation now covers Pi Coding Agent, Oh My Pi, and Prime Agent together.
- Architecture docs now describe pricing, telemetry, autosync, and current package manifests.

### Fixed

- Legacy Pi catalog entries are normalized to the current `openai-completions` provider API on load.
- Telemetry no longer misses tok/s that OmniRoute sends only in the final streaming SSE usage block.
- Telemetry never derives tok/s from latency. Missing gateway values stay unavailable.

### Verification before release

Run these before publishing:

```bash
npm test
npm run typecheck
npm run smoke
npm pack --dry-run
```

Optional production-style checks when an OmniRoute API key is available:

```bash
# One-off catalog sync against a scratch agent home.
PI_CODING_AGENT_DIR=/path/to/scratch-agent-home \
  node --experimental-strip-types scripts/sync-once.ts PI_CODING_AGENT_DIR /path/to/scratch-agent-home

# Then inspect /path/to/scratch-agent-home/models.json for synced models and pricing.
```

Do not paste API keys into issue comments, PR bodies, shell history, logs, or docs.

The repository includes a manual npm maintenance workflow for package deprecation tasks. It uses the `NPM_TOKEN` repository secret and does not print token values.
