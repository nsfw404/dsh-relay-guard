# dsh-relay-guard

`dsh-relay-guard` is a relay-management plugin for DeepSeek Harness (DSH). It provides provider concurrency controls, failure recovery, step compaction, subagent queues, and model aggregation.

[简体中文](README.md)

> Current version: `0.3.0` · requires DSH `0.3.x` (`engines.dsh` is `^0.3.0-rc.2`)

## Features

### Provider concurrency gates

- Set a maximum number of in-flight LLM streams for each provider route.
- Requests wait before they reach the adapter, so a relay does not receive more concurrent requests than its configured limit.
- The same configured limit is also used for windows in the dsh-relay-guard subagent pool. Model request counts and pooled child-window counts are independent counters; they are not one combined budget.
- `0` or a blank value means unlimited. A provider limit is capped at `64`.
- Changes take effect immediately without a restart.

### Retry and failed-turn continuation

- DSH's existing request recovery policies run first. dsh-relay-guard takes over only when downstream policies do not retry the failure.
- Takeover retries use a transient-code allowlist by default. It covers errors such as rate limits, server failures, timeouts, transport failures, early stream closure, empty or malformed responses, `HTTP_429`, and `HTTP_5xx`. If a relay serializes an object error as `[object Object]`, the plugin also treats it as retryable.
- The default delay is a random `50–80` seconds. Both the delay range and the maximum number of attempts are configurable; `0` means unlimited attempts.
- `retryAllCodes` bypasses the allowlist for relays that report unusual codes. Cancellation and abort operations are never retried automatically.
- A turn that still ends in an error can use DSH's native Continue flow. The plugin sends the same empty `retry` message as the native button; it does not insert a prose instruction such as “continue”.
- Automatic continuation attempts are tracked in in-memory session state, with a default maximum of `6` and a reset after a successful turn. Continuation remains subject to DSH's session state and Continue eligibility. The error-code allowlist only filters takeover retries, not continuation; disable `continueEnabled` to prevent automatic continuation after permanent errors.

Retries and continuations make additional model requests and may increase usage costs.

### Provider-aware subagent pool

The bundle exposes these tools for reading real provider catalogs and queueing subagents:

| Tool | Purpose |
| --- | --- |
| `relay_guard_models` | Lists the providers and models advertised by the live adapters, together with limits, step rules, and current usage. It uses a five-minute cache; pass `refresh: true` to refresh it. |
| `relay_guard_status` | Shows per-provider request and child usage, queued work, and the current recovery policy. |
| `relay_guard_run` | Queues self-contained tasks. A task starts when its target provider has a free child window and the Host subagent tree has capacity. Omitting `provider` can spread a model across several relays that advertise it. The call returns immediately and completion notices come from the child agents. |
| `relay_guard_task` | Lists queued or running tasks, or cancels a task by id. |
| `relay_guard_steps` | Reads or changes the current conversation's step-compaction override. |

`relay_guard_run` always dispatches in the background; its `wait` parameter is reserved. Queue contents, running tasks, and task state are in memory and are lost when the bundle reloads.

### Step compaction

For relays with a hard model-step budget, configure “compact every N steps” per provider. During a turn, the bundle calls native `compactRegion` before the next model step, keeping the latest complete reply and its tool results. When a task finishes normally and becomes idle, it calls the same `compactNow` capability as `/compact`.

- Compaction is enabled by default, but `stepLimitsJson` defaults to `{}`, so no provider has a threshold by default.
- Only closed steps with a complete assistant reply count. Failed attempts, unfinished replies, and inherited parent history do not count separately. The counters replay from the session log after reload. The interval starts at the last native summary checkpoint that actually replaced history, or at the session's own beginning if it has never compacted.
- Native checkpoints from manual, system, and other plugin compactions all reset the interval. An active compaction lock prevents duplicate calls. The engine is resolved from the conversation's Agent preset first; an inactive root configuration row alone does not establish support for a conversation.
- `relay_guard_steps` reports `engineAvailable`, `activeCompaction`, `lastCompactionSeq`, `lastOutcome`, and `lastError` to distinguish a missing engine, insufficient history, failure, and a landed replacement. Missing engines and failed calls are logged too.
- The composer footer shows “Relay compaction”, a ring, and the percentage of completed steps since the last compaction divided by the threshold, rounded to an integer and capped at 100%. Click to open a floating panel above the entry with current/total steps, turns, engine availability, own attempts/successes, and checkpoint source. Click outside or press Escape to close; opening it does not increase the footer height. Disabled or unavailable progress shows `—`.
- Select an optional backup from the provider catalog in **Settings → Relay guard → Fallback compaction model**. It is disabled by default and only applies to step compaction triggered by this plugin. After a primary failure with unchanged history and a released compaction lock, a separate native DSH engine tries the backup once. No-op, cancellation, busy, changed-history, commit, and persistence failures do not switch models. Backup calls use the normal concurrency gate and model quota; choose a model that can hold the history being summarized. Selection saves immediately without changing the conversation or preset model.
- Status details and `relay_guard_steps` show the backup route and whether the most recent attempt during this plugin run used it; the latter resets after reload. Primary and backup each count as an attempt, while only an actual history replacement counts as success. If both fail, both errors are retained and normal deferred retry applies.
- Turns and native checkpoints replay from the session log. Own-action counters persist separately in DSH storage starting when this tracking is enabled; existing checkpoints remain other/unattributed and do not count as own successes. A storage failure is visible and temporarily falls back to memory.
- The `relay_guard_steps` tool accepts `status`, `set`, and `off`. The chat command accepts `/relayguard 100`, `/relayguard status`, and `/relayguard off`.
- `off` sets the current conversation override to `0`, disabling compaction for that conversation. It does not restore the provider threshold. Conversation overrides are in memory and disappear when the bundle reloads.
- Compaction can be skipped or delayed when the history is too short, the compaction service is unavailable, or another compaction is already running. It cannot guarantee that a relay's hard step limit will never be reached.
- After a reload, an aggregate provider cannot recover the exact upstream route from the assistant message. It conservatively falls back to the smallest positive configured threshold among selected relays; before reload it uses the actual upstream route. A step policy cannot guarantee avoidance of a provider's own session limits.

Step accounting, session-log recovery, and the running/idle entry points were informed by [HolynnChen/dsh-step-compact](https://github.com/HolynnChen/dsh-step-compact) 1.7.1. dsh-relay-guard uses provider-level thresholds and its own status display, without that project's four scheduling modes.

### Model aggregation

When enabled, the bundle registers a virtual provider named `relay` by default. It merges models with the **same exact model id** from the selected relays into one selectable model.

- Choose participating relays and models in **Settings → Relay guard → Model aggregation**.
- An empty string means all entries; an explicit JSON `[]` means no entries.
- The aggregate reports the smallest known context window among its routes and the union of their reasoning efforts.
- Requests rank candidate routes by live load and prefer routes that have not failed within the last `60` seconds. If every route is cooling down, they are still eligible. Each request tries at most the first four candidates, and it does not switch routes automatically after content has been emitted.
- Selected routes still pass through the provider concurrency gate and may wait for a free slot.
- The aggregate adapter implements DSH's image-pricing interface so native token measurement and compaction can process aggregate history without throwing. The virtual provider leaves image pricing unspecified because routes may have different prices.

## Installation

### Install from a directory

1. Clone this repository, or download and extract the source through GitHub's **Code → Download ZIP**.
2. Open **Plugins → Add plugin** in DSH and select the source root: the directory that directly contains `package.json`, usually named `dsh-relay-guard` or `dsh-relay-guard-main`. No build step is required.
3. Enable the bundle and open **Settings → Relay guard**.

Keep a directory installation at a stable path. DSH links the directory, so moving or deleting it makes the bundle unavailable.

### Install an archive

Run this in the repository directory:

```bash
npm pack
```

Select the generated `.tgz` file in **Plugins → Add plugin**. The archive includes the source files, locales, icon, vendored dependencies, and license notices needed at runtime. It does not require an install script or an npm publish.

## Settings

Open **Settings → Relay guard** to configure:

- request concurrency per provider route;
- step-compaction thresholds per provider route;
- the compaction switch;
- a fallback compaction model;
- model aggregation and the selected relays and models;
- takeover retry, retry delays, maximum attempts, and the retry-all-codes switch;
- failed-turn continuation and the maximum recovery-chain attempts.

Numeric fields save on blur or Enter. Switches and selections save immediately. Settings are written to dsh-relay-guard's own profile configuration and do not modify provider profiles.

The settings page follows the host's single-column section layout. Provider limits align in columns on wide screens and use labeled fields on narrow screens. Aggregation has separate relay and model selection lists with selection counts; “Select filtered / Clear filtered” only affect matching models. Catalog loading, partial failures, no matches, and save status have explicit feedback, while saved selections that are temporarily unavailable remain intact. The compact composer monitor groups progress, activity, and compaction history, with engine and attribution information under “More details”.

See the table below for advanced fields such as the virtual provider id, custom retry-code allowlist, and pool defaults; not all of them have dedicated UI controls. `poolProvider`, `poolDefaultProvider`, `poolDefaultModel`, and `aggregateProvider` are read when the plugin loads, so changes to them require a plugin reload.

On the **Models** page, configured provider cards from the `llm-pi-ai`, `pi-ai`, and `llm-pi-ai-local` adapters also show shortcut fields for concurrency and step compaction. An add-provider draft asks you to save the provider first and cannot write a limit override. Other adapters use the dedicated settings page.

## Configuration defaults

The settings page writes the bundle's own configuration namespace. These are the bundle defaults; JSON fields are stored as strings.

| Field | Default | Meaning |
| --- | --- | --- |
| `limitsJson` | `{}` | `{ providerId: limit }`; `0` or a missing entry means unlimited, maximum `64`. |
| `defaultLimit` | `0` | Fallback limit for providers missing from `limitsJson`. |
| `retryEnabled` | `true` | Take over after other recovery policies decline. |
| `retryMinDelayMs` / `retryMaxDelayMs` | `50000` / `80000` | Random delay range for takeover retries and failed-turn continuation. |
| `retryMaxAttempts` | `0` | Maximum takeover attempts; `0` means unlimited. |
| `retryCodesJson` | transient-code list | JSON array of codes accepted by takeover retry. |
| `retryAllCodes` | `false` | Ignore the code allowlist; cancellation and abort are still not retried. |
| `continueEnabled` | `true` | Try native Continue after an error turn. |
| `continueMaxAttempts` | `6` | Maximum automatic continuations during consecutive failed recovery; resets after a successful turn. `0` means unlimited. |
| `poolProvider` | `spawn` | Host provider used by the subagent pool. |
| `poolDefaultProvider` / `poolDefaultModel` | `''` | Optional fallback when a task does not specify a route. |
| `stepLimitsJson` | `{}` | `{ providerId: steps }`; `0` or a missing entry means off, maximum `100000`. |
| `compactionEnabled` | `true` | Global step-compaction switch. |
| `compactionFallbackProvider` / `compactionFallbackModel` | `''` | Backup summary provider/model; both must be nonempty. At most one switch after primary failure. |
| `aggregateEnabled` | `true` | Register the virtual aggregate provider. |
| `aggregateProvider` | `relay` | Virtual provider id. |
| `aggregateProvidersJson` / `aggregateModelsJson` | `''` | JSON string arrays of selected entries; an empty string means all. |

## Runtime compatibility

The project name is `dsh-relay-guard`. To keep existing profiles, model selections, and tool prompts working, DSH runtime identifiers remain:

- bundle/config id: `relay-guard`;
- settings namespace and `/relayguard` command;
- all `relay_guard_*` tool names;
- package identity: `@local/dsh-relay-guard`.

Do not replace these runtime identifiers with the repository name manually. Existing configuration and tool calls may stop resolving.

## Limitations

- The request gate covers every provider-backed `llm/stream` request, including title generation and compaction requests.
- Retries, continuations, and compaction make additional model calls and consume quota.
- Provider request counts and pooled child-window counts are independent. The same configured number is not a combined total-slot limit.
- Subagent queues, task state, recovery counters, and conversation overrides are in memory. Step counts and the last summary position replay through a DSH session-log projection.
- Aggregation matches exact model ids, not display names. Its minimum-context policy can make the aggregate more conservative than one of its routes.
- Route switching only happens before output is emitted; after output starts, the current request's recovery path handles the failure.
- Step compaction runs at step boundaries and may be skipped or delayed when history is short or the service fails.

## Development and verification

This is an ES module bundle with no build step. To inspect the archive file list, run:

```bash
npm pack --dry-run
```

After changing the plugin, check the Host and Client entry points, then pack and verify installation, settings persistence, and the model catalog in DSH:

```bash
npm install
node --check index.js
node --check client.js
DSH_INSTALL_DIR=/path/to/installed/dsh node --test test/*.test.js
```

The React development dependencies are only for rendering tests; the plugin uses DSH's React at runtime.

Changes to retry behavior, concurrency scheduling, or aggregate routing should also be exercised against an actual provider or a controlled mock adapter.

## Third-party notices

`vendor/schemastery.mjs` and `vendor/cosmokit.mjs` are MIT-licensed dependencies distributed with the bundle. Their license texts are:

- `vendor/LICENSE-schemastery`
- `vendor/LICENSE-cosmokit`

## Project

- GitHub: [nsfw404/dsh-relay-guard](https://github.com/nsfw404/dsh-relay-guard)
- Chinese documentation: [README.md](README.md)
