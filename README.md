# omniroute-agent-extension

[![npm version](https://img.shields.io/npm/v/omniroute-agent-extension.svg?style=flat-square)](https://www.npmjs.com/package/omniroute-agent-extension)
[![npm downloads](https://img.shields.io/npm/dm/omniroute-agent-extension.svg?style=flat-square)](https://www.npmjs.com/package/omniroute-agent-extension)

OmniRoute extension for [Pi Coding Agent](https://pi.dev) (`pi`), [Oh My Pi](https://omp.sh) (`omp`), and [Prime Agent](https://github.com/PrimeIntellect-ai/prime-agent).

Connect to your local or remote OmniRoute server and route queries across 44+ LLM providers directly from your agent CLI.

## Features

- **Wizard-based setup** — `/omni setup` inside `pi`, `omp`, or Prime Agent. No manual JSON editing.
- **Multi-CLI support** — one package, identical feature set for `pi`, `omp`, and Prime Agent.
- **Model sync** — push OmniRoute models into the `Ctrl+P` / `/model` picker with full metadata: context windows, max tokens, reasoning, vision capabilities, and per-model cost. Use include/exclude filters when OmniRoute advertises more models than you want in the picker.
- **Catalog autosync** — one quiet sync runs when a configured session starts. Repeating background sync is off by default and can be enabled with `/omni autosync on` for a 60-minute interval, with a 5-minute minimum.
- **Cost tracking** — OmniRoute `pricing` values from `/v1/models` are written into host model `cost`, so priced models no longer show as `$0`.
- **Native tool calls** — the host's built-in handlers provide SSE streaming and native tools with compatible models. Chat Completions is the default; standard Responses API is an explicit per-model opt-in.
- **Smart sorting** — models grouped by provider prefix, auto-routing models (`auto`, `auto/coding`, etc.) always first.
- **Gateway telemetry** — after each turn, surface OmniRoute-resolved tok/s, cost, and routed model/provider when the gateway sends them. tok/s is never computed as tokens/latency. Missing values stay unavailable until OmniRoute emits them.
- **Health monitoring** — periodic reachability checks with status bar indicators. The extension tries `/api/health/ping` first and falls back to `/v1/models`, so older OmniRoute servers still work.
- **Connection log** — every failed or abnormally slow connection attempt is appended as a JSON line to `<agent-home>/<state>/connection.log` for infra debugging; `ms` timings expose server cold starts, error fields include the fetch `cause` (e.g. `ECONNRESET`, `ETIMEDOUT`, TLS errors).
- **Env overrides** — `OMNIROUTE_URL`, `OMNIROUTE_API_KEY`, `OMNIROUTE_PROVIDER_NAME`, `OMNIROUTE_INCLUDE_MODELS`, `OMNIROUTE_EXCLUDE_MODELS`, and `OMNIROUTE_RESPONSES_MODELS` skip the setup wizard entirely.

## Installation

**Oh My Pi:**

```bash
omp install omniroute-agent-extension
```

```bash
omp install git:github.com/md-riaz/omniroute-agent-extension
```

**Pi Coding Agent:**

```bash
pi install omniroute-agent-extension
```

```bash
pi install git:github.com/md-riaz/omniroute-agent-extension
```

**Prime Agent (legacy TypeScript runtime):**

```bash
prime-agent package install git:github.com/md-riaz/omniroute-agent-extension
```

Prime's legacy TypeScript runtime uses the same Pi-compatible entrypoint. It exports `PRIME_AGENT_CODING_AGENT_DIR`, so the extension uses Prime's home even if `PI_CODING_AGENT_DIR` is also present.

Prime Agent v0.10+ has a Rust runtime that accepts packages but currently loads only skills, prompts, and themes, not TypeScript extensions. This package cannot register `/omni` there until Prime restores an extension API.

When replacing the earlier Pi-only `omniroute-pi-ext-integration`, existing `omni` catalog entries are normalized automatically on first load. Run `/omni sync` afterward to refresh the catalog from the server.

## Getting Started

1. Start your CLI (`pi`, `omp`, or Prime Agent)
2. Run `/omni setup` — enter your OmniRoute server URL and API key
3. Run `/omni sync` — populates the `Ctrl+P` / `/model` picker
4. Optional: run `/omni autosync on` to refresh the catalog every 60 minutes while the agent is running
5. Select any model with `/model` and start chatting

Config is saved to:

| CLI | Config path |
|---|---|
| `omp` | `~/.omp/agent/omniroute-agent-extension/config.json` |
| `pi` | `~/.pi/agent/omniroute-agent-extension/config.json` |
| Prime Agent | `~/.prime/agent/omniroute-agent-extension/config.json` |

Synced models are written to `~/.omp/agent/models.json`, `~/.pi/agent/models.json`, or `~/.prime/agent/models.json` and reloaded on startup without a network call. Catalog updates use atomic file replacement, preserving unrelated providers and existing valid symbolic links. Malformed existing files, dangling links and nonregular or hard-linked replacement targets are refused rather than overwritten. POSIX replacements also require matching owner/group; file mode is retained, not a guarantee of ACL inheritance.

## Commands

| Command | Description |
|---|---|
| `/omni` | Server health and provider status |
| `/omni setup` | Configure server URL and API key interactively |
| `/omni sync` | Fetch `/v1/models` and register models in the picker |
| `/omni models [search]` | Browse synced models with optional keyword filter |
| `/omni log [lines]` | Show recent connection log entries from `connection.log` |
| `/omni test <model>` | Smoke-test the configured `/v1/chat/completions` or `/v1/responses` endpoint with a specific model |
| `/omni dashboard` | Show the OmniRoute dashboard URL |
| `/omni config` | Show config, models.json, and connection log paths with current settings |
| `/omni autosync [status\|on\|off\|<minutes>]` | View or change background catalog autosync. `on` means every 60 minutes; minimum accepted interval is 5 minutes. |
| `/omni help` | Show command list |

## Catalog autosync

After setup, every configured session does one quiet startup sync after OmniRoute health passes. This refreshes the model picker once without showing a success toast.

Repeating background autosync is off by default because OmniRoute catalogs do not change often. Use these commands when you want it:

```text
/omni autosync status   # show current setting and whether the timer is active
/omni autosync on       # enable every 60 minutes
/omni autosync off      # disable repeating autosync
/omni autosync 30       # set every 30 minutes
/omni autosync 2h       # set every 120 minutes
```

Rules:

- Values are minutes unless suffixed with `h`.
- Minimum repeating interval is 5 minutes; lower non-zero values clamp to 5.
- `0` or `off` disables the repeating timer.
- Manual `/omni sync` always works, even when repeating autosync is off.
- `OMNIROUTE_AUTO_SYNC_INTERVAL_MINUTES` overrides the saved setting.

## API key resolution

The safest option is `OMNIROUTE_API_KEY`, because the key stays out of the extension config file.

The config also supports env indirection:

```json
{
  "apiKeyEnv": "OMNIROUTE_API_KEY"
}
```

or:

```json
{
  "apiKey": "$OMNIROUTE_API_KEY"
}
```

Command-backed keys are supported only when explicitly enabled:

```json
{
  "apiKey": "!op read op://vault/omniroute/api-key",
  "allowApiKeyCommand": true
}
```

You can also enable command-backed keys with:

```bash
OMNIROUTE_ALLOW_API_KEY_COMMAND=true
```

By default, an `apiKey` starting with `!` is not executed and is not sent literally as a bearer token. This avoids leaking command strings and prevents silent shell execution from config files. Command output is trimmed, capped, never logged, and the command has a short timeout.

## Model filters

OmniRoute can advertise hundreds of models, including models for providers you have not connected. You can keep the model picker usable with include and exclude globs. Filters apply during `/omni sync` and startup sync. They use only `/v1/models`, so a normal OmniRoute inference API key is enough. No management or admin token is required.

Config example:

```json
{
  "includeModels": ["openai/*", "anthropic/*", "auto/*"],
  "excludeModels": ["*/deprecated*", "*/free-trial*"]
}
```

Environment overrides:

```bash
OMNIROUTE_INCLUDE_MODELS="openai/*,anthropic/*"
OMNIROUTE_EXCLUDE_MODELS="*/deprecated*,*/free-trial*"
```

Built-in `auto` routing models stay visible by default unless an exclude pattern matches them.

## Standard Responses API

Chat Completions remains the default for existing installations. If a model advertised by your OmniRoute gateway accepts the **standard OpenAI Responses API** through `/v1/responses`, opt it in with an exact model ID (recommended) or model glob in the extension's config file:

```json
{
  "responsesModels": ["my-provider/my-responses-model"]
}
```

Or set a comma-separated environment override:

```bash
OMNIROUTE_RESPONSES_MODELS="my-provider/my-responses-model"
```

Run `/omni sync`, then select the model normally in the existing `omni` provider. `/omni test my-provider/my-responses-model` uses the same selected endpoint, with a standard non-streaming Responses request. `/omni config` shows the active Responses patterns. All unmatched models (including built-in auto routes) continue to use Chat Completions. Include/exclude filters still control which models are visible. The environment variable wins over saved configuration, even when empty. To revert, clear the list (and any environment override), then run `/omni sync` or restart; cached transport selections are refreshed without requiring a live gateway.

The extension uses the agent host's existing `openai-responses` adapter for streaming text, function calls, tool results, usage and errors. It does not emulate clients, convert streams, change API credentials, or retry a failed Responses request through Chat Completions. This is an explicit opt-in, not auto-discovery of provider protocol support. Use only model IDs known to support the standard endpoint, not a blanket `*` or opaque server-side combo unless its transport is verified.

### ChatGPT Web (Codex) compatibility

OmniRoute's browser-backed `chatgpt-web-codex/*` (alias `cgpt-codex/*`) is a distinct bridge, not the standard ChatGPT Web or Codex provider. Its [native request gate](https://github.com/cheaper-inference/OmniRoute/blob/1644dcc888f310047d4938f003ea535579475485/open-sse/executors/chatgpt-web-codex.ts#L364-L386) requires a verified native Codex client using `/v1/responses`, matching thread/turn metadata and native tool flow; changing the API path to generic Responses is not sufficient. Known native-only IDs or catalog provider metadata are excluded from the generic model catalog even with Responses disabled; `/omni test` and `/omni models` reject those known direct IDs before making a request. Model selection warns if a stale native-only route is selected. This addresses the incompatible route behind the `totalTokens` error reported in [#38](https://github.com/md-riaz/omniroute-agent-extension/issues/38).

Use a model your gateway actually advertises for standard Chat Completions or generic Responses as appropriate, such as `chatgpt-web/gpt-5.6-luna-free` from the standard ChatGPT Web provider (if available) or a regular `codex/*` / `cx/*` model. Use the official Codex CLI with OmniRoute for the native-only browser bridge. Run `/omni sync` to refresh the catalog. This does not claim additional quota or account support. Opaque aliases cannot always be identified from the catalog; the extension does not fabricate or bypass native client verification.

## Agent Tools

Two tools the LLM can call directly:

- **`omniroute_status`** — returns server reachability, config path, and provider name
- **`omniroute_sync`** — fetches `/v1/models` and re-registers the provider (same as `/omni sync`)

## How It Works

The extension registers one OmniRoute provider with `openai-completions` as the default API. Models explicitly opted into Responses use the host's built-in `openai-responses` handler. Both transports use the same gateway URL and normal model picker; there is no middleware or protocol fallback.

```text
agent
  -> /model codex/gpt-5.2
  -> OmniRoute /v1/chat/completions (SSE stream)
  -> token-by-token output, native tool_calls
  -> agent executes tools
```

## Auto Models

These virtual model IDs are always prepended to the synced list. OmniRoute resolves them server-side to the best available model for each intent:

```
auto         auto/coding    auto/fast
auto/cheap   auto/offline   auto/smart   auto/lkgp
```

## Environment Variables

| Variable | Description |
|---|---|
| `OMNIROUTE_URL` | OmniRoute server base URL |
| `OMNIROUTE_API_KEY` | API key. This wins over saved config and is the safest way to provide secrets. |
| `OMNIROUTE_PROVIDER_NAME` | Provider name shown in the picker (default: `omni`) |
| `OMNIROUTE_AUTO_SYNC_INTERVAL_MINUTES` | Optional background catalog sync interval in minutes. `0` disables repeating autosync; values from `1` to `4` clamp to `5`. |
| `OMNIROUTE_INCLUDE_MODELS` | Optional comma-separated model globs to keep, for example `openai/*,anthropic/*`. |
| `OMNIROUTE_EXCLUDE_MODELS` | Optional comma-separated model globs to hide, for example `*/deprecated*`. |
| `OMNIROUTE_RESPONSES_MODELS` | Optional comma-separated model IDs/globs to opt into standard Responses; empty means Chat Completions only. |
| `OMNIROUTE_ALLOW_API_KEY_COMMAND` | Set to `true` or `1` to allow `apiKey` values beginning with `!` to run as commands. Disabled by default. |

When any of these are set, `/omni setup` is not required.

## Development

```bash
npm run typecheck   # tsc — zero errors expected
npm run smoke       # import check for omp.ts and compat.ts
```

To exercise the actual pinned Oh My Pi SDK adapter with a synthetic local gateway, install dependencies and use Bun 1.3.14 or a compatible version:

```bash
bun test/omp-responses.integration.ts
```

This isolated fixture uses no real provider credentials and is separate from the portable Node test suite.

## Release checklist

Before publishing a release, run:

```bash
npm test
npm run typecheck
npm run smoke
npm pack --dry-run
```

When an OmniRoute API key is available in the environment, also test a real catalog sync against a scratch agent home:

```bash
PI_CODING_AGENT_DIR=/path/to/scratch-agent-home \
  node --experimental-strip-types scripts/sync-once.ts PI_CODING_AGENT_DIR /path/to/scratch-agent-home
```

Check `CHANGELOG.md` before tagging or publishing.

| File | Purpose |
|---|---|
| `shared.ts` | All business logic — no host package imports; works in `pi`, `omp`, and Prime Agent |
| `omp.ts` | Oh My Pi entry point — `OMP_HOME` / `~/.omp/agent` |
| `compat.ts` | Pi-compatible entry point — Prime home when `PRIME_AGENT_CODING_AGENT_DIR` is set, otherwise Pi home |

## Requirements

- `omp` ([`@oh-my-pi/pi-coding-agent`](https://www.npmjs.com/package/@oh-my-pi/pi-coding-agent)) v15.9.0+, `pi` ([`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)) v0.60.0+, or Prime Agent
- [OmniRoute](https://github.com/diegosouzapw/OmniRoute) — any version exposing `/v1/models` and `/v1/chat/completions`

## License

MIT

## Health probe

`/omni` and the status bar treat the gateway as reachable when `/v1/models` returns any HTTP status below 500, including 401/403. Missing or unresolved API keys are auth problems, not downtime. A 5xx or a failed TCP/TLS/timeout after retry still reports unreachable.
