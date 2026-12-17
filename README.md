# Relay guard

A DSH bundle for relay (OpenAI-compatible) providers that disconnect, throttle,
or report their own concurrency limits differently.

## 给群友的安装步骤（中文）

需要 DSH `0.3.0-rc.2` 或更高的 0.3.x。压缩包已经包含运行所需的全部文件，不需要编译、不需要执行脚本、不需要 npm 发布。

1. 打开 DSH 的 **插件 → 添加插件**。
2. 直接选择发布包里的 `dsh-relay-guard-0.3.0.tgz`；或者选择解压出来的 `relay-guard` 文件夹（里面直接有 `package.json`）。
3. 确认插件已启用，打开 **设置 → 中转站守护**，给需要限制的供应商填并发上限和按步压缩阈值；**设置 → 模型** 里每张中转站卡片底部也有新的“中转站守护”小块，可以直接填写这两项。
4. 聚合哪些中转站、哪些模型，由你在 **设置 → 中转站守护 → 模型聚合** 里自己勾选；默认全部参与，取消勾选即可排除。
5. 对话里可用 `/relayguard 100` 给当前会话单独设置压缩步数，`/relayguard status` 查看，`/relayguard off` 关闭。

如果是从文件夹安装，请保留该文件夹路径，不要移动或删除。插件不会修改供应商配置，限额保存在自己的 profile 配置里。

## What it does

### 1. Hard per-provider concurrency limits

- The `llm/stream` waterfall is wrapped with one slot per provider route.
  Requests that cannot get a slot wait **before** reaching the adapter, so a
  relay never sees more concurrent requests than its configured limit.
- The same limit also caps how many relay-pool subagent windows may run on that
  provider at once.
- Edit limits in **Settings → Relay guard**, or in the redesigned “Relay guard”
  block injected at the bottom of every relay provider card on the **Models**
  page (it reads the live model catalog through `remote.models.catalog()`).
  Blank means unlimited. Changes apply immediately; no restart.
- Limits are stored in this plugin's own config (`limitsJson`), not in the
  provider profiles, so they survive provider edits and never conflict with the
  `dsh-llm-pi-ai` schema.

### 2. Retry and continue after DSH gives up

- The shipped `@deepseek-ai/dsh-llm-retry` runs first. Relay guard always calls
  the rest of the `agent/request-error` chain first and returns its decision
  when it retries.
- Only when no other policy retries does relay guard take over. It waits a
  random **50–80 s** (configurable) and retries the failed step.
- The takeover is filtered by a **transient-code whitelist**:
  `EMPTY_RESPONSE`, `INVALID_TOOL_ARGUMENTS`, `RATE_LIMIT`, `SERVER`, `TIMEOUT`,
  `TRANSPORT`, `STREAM_CLOSED`, `MALFORMED_RESPONSE`, `PI_AI_ERROR`, `UNKNOWN`,
  `HTTP_429`, and any `HTTP_5xx`. Permanent codes such as auth failures, quota,
  invalid request, and context overflow stay terminal. `retryAllCodes` restores
  the old retry-everything behavior for relays that report unusual codes.
- A turn that still ends in `error` — which is what a hard relay disconnect
  usually leaves behind — is continued through DSH's own Continue action after
  the same kind of gap, up to six times per failed turn by default. The plugin
  admits the same empty `retry` user message the composer's "Continue" button
  sends, so the chat shows the native continuation row and no prose is invented.
- Both paths work for every live Agent, including subagent sessions, because
  they are ordinary Agents in this process.
- Set retries/continuations to `0` for unlimited, or turn each path off in
  Settings. A user cancellation always wins.

### 3. Provider-aware subagent pool

The default subagent manager enforces one tree-wide `maxActiveSubagents` value
and its model picker may not resolve routes across several relays. Relay guard
adds its own tools on top of `ctx.subagents`:

| Tool | Purpose |
|---|---|
| `relay_guard_models` | List every provider from the real LLM adapters and the models each one advertises (works even when the default picker cannot resolve a model). Pass `refresh: true` to bypass the 5-minute cache. |
| `relay_guard_status` | Per-provider limit, in-flight requests, waiting requests, active children, queued tasks, and the current retry/continue policy. |
| `relay_guard_run` | Queue self-contained subagent tasks. A task starts only when its provider has a free child slot and the calling tree has capacity. Omit `provider` to spread a model across every relay that offers it — stacking the concurrency of several relays. Returns immediately; completion notices arrive as children finish. |
| `relay_guard_task` | List queued/running tasks, or cancel one by id. |

The pool never exceeds the per-provider child limit or the Host's
`subagent.maxActiveSubagents` capacity. The request gate applies on top of the
child limit, so a relay is safe even if children make overlapping requests.

### 4. Step compaction per provider

Some relays impose a hard step budget (for example 100 model steps). The
provider card and the Settings page accept a **compact every N steps** value
per provider. Completed steps are counted from `step/end`; before the next
model step, once the threshold is reached, the plugin calls the preset's native
`compaction` service (`compactRegion`, or `compactNow` when idle) and keeps the
newest reply plus its tool results. A conversation can override the provider
value with the `relay_guard_steps` tool (`status`, `set`, `off`); the shipped
`@local/dsh-step-compact` panel keeps working for per-conversation rules.
Compaction adds a summary model request and may cost tokens; a short history is
skipped.

### 5. Aggregated model provider

With `aggregateEnabled` on, the plugin registers one virtual provider named
`relay`. It merges same-named models from the relays you select into one model
id, so a model chosen in the Models page or by a subagent no longer names a
relay. **You decide what is aggregated:** in **Settings → Relay guard → Model
aggregation** pick the relays (chips) and the models (searchable chips) that
take part, or leave the selection unset to include everything. Every request
picks a selected relay that advertises the model and has free capacity; a
relay that fails takes a 60-second cooldown, and a request that has not
emitted content yet rotates to the next selected relay. Per-provider request
gates still apply to the chosen relay. The aggregate provider advertises the
minimum context window and the union of reasoning efforts across the selected
merged routes. Changing the selection clears the aggregate cache, re-registers
the virtual provider, and refreshes the Models page catalog immediately.

## Configuration

Settings writes the user layer of the profile patch. The defaults live in the
bundle patch row `relay-guard`.

| Field | Default | Meaning |
|---|---|---|
| `limitsJson` | `{}` | JSON object `{ providerId: limit }`; `0`/absent = unlimited, max 64 |
| `defaultLimit` | `0` | Fallback cap for providers not listed in `limitsJson` |
| `retryEnabled` | `true` | Take over retries after every other policy declined |
| `retryMinDelayMs` / `retryMaxDelayMs` | `50000` / `80000` | Random gap before a relay-guard retry |
| `retryMaxAttempts` | `0` | Consecutive relay-guard retries per session; `0` = unlimited |
| `retryCodesJson` | transient list | Exact failure codes the takeover retries (JSON string array) |
| `retryAllCodes` | `false` | Ignore the whitelist and retry every failure code |
| `continueEnabled` | `true` | Continue a turn that ended in `error` |
| `continueMaxAttempts` | `6` | Continuations per failed turn; `0` = unlimited |
| `poolProvider` | `spawn` | `ctx.subagents` provider used by the pool tools |
| `poolDefaultProvider` / `poolDefaultModel` | `''` | Optional route used when a task names none |
| `stepLimitsJson` | `{}` | JSON object `{ providerId: steps }`; `0`/absent = no step rule, max 100000 |
| `compactionEnabled` | `true` | Master switch for provider-level step compaction |
| `aggregateEnabled` | `true` | Register the aggregated `relay` provider |
| `aggregateProvider` | `relay` | Virtual provider id used for aggregation |
| `aggregateProvidersJson` | `''` | JSON array of provider ids allowed in the aggregate; empty = all providers |
| `aggregateModelsJson` | `''` | JSON array of model ids allowed in the aggregate; empty = all models |

## Limitations

- Retries and continuations are additional billed provider requests.
- A continuation is a normal model-visible `user/message`; the agent sees it
  like a short instruction from the user.
- The request gate applies to every `llm.stream()` call, including title
  generation and compaction, because those are real provider requests.
- The pool queue is in-memory. Reloading the plugin drops queued tasks; running
  children are owned by `ctx.subagents` and are handled by the Host teardown.
- The provider-card field only appears for provider cards served by the
  `llm-pi-ai` adapter (registered under the `llm-pi-ai` namespace). The
  Settings page remains the fallback for other adapters.
- Step compaction runs at a step boundary and can be skipped when another
  compaction holds the session; it retries after a few more steps.
- A per-conversation `relay_guard_steps` override lives in plugin memory. A
  Host restart or plugin reload clears it and the provider rule applies again;
  provider rules themselves persist in the profile configuration.
- The aggregated provider reports the minimum context window across relays, so
  a model merged from a small-context relay is treated conservatively.
- Aggregation selection is stored as JSON string arrays in this plugin's config
  (`aggregateProvidersJson`, `aggregateModelsJson`). An empty string means
  "everything"; an explicit `[]` means "nothing". The Settings page writes `''`
  when all entries are selected, so newly added relays or models join by
  default until you make an explicit selection.
- The per-provider block injected into the Models page is keyed by the
  `llm-pi-ai` adapter namespace (`llm-pi-ai`, `pi-ai`, `llm-pi-ai-local`).
  Providers from other adapters are configured in Settings → Relay guard.

## Install

The bundle is a local directory; in the GUI use **Plugins → Add plugin** and
pick this folder, or install it with `plugin_manager` `install_bundle`.

For sharing, build an archive with `npm pack` (or use a release asset) and
install it instead of the source folder:

1. Open **Plugins → Add plugin**.
2. Choose `dsh-relay-guard-0.3.0.tgz` (installable as-is), or unzip a share
   archive and choose the unpacked `relay-guard` folder.
3. Keep the folder/archive at a stable path if the plugin is installed from a
   directory, then enable the bundle and open **Settings → Relay guard**.

No build step, install script, or npm publish is required. The package is
self-contained: `vendor/` carries the two MIT-licensed helpers the Host's
configuration schema needs (`@deepseek-ai/schemastery` and
`@deepseek-ai/cosmokit`), with their license files.

## Verified in this installation

Earlier releases were verified live against DSH `0.3.0-rc.2` (bundle
activation, Settings and provider-card slot registration, pooled subagents,
native Continue, transient whitelist, aggregated provider in the model
catalog). For `0.3.0` the following checks were run:

- Host mock run verified that selected-provider/selected-model filters merge
  only the chosen routes, an explicit empty model list aggregates nothing, and
  invalid/empty selection falls back to all providers and models.
- Client module load and mock render verified the Settings section and the
  three `settings.models.provider-card` registrations, that the catalog call
  uses `remote.models.catalog()`, and that every literal locale key exists in
  both English and Chinese dictionaries.
- Syntax checks pass for both `index.js` and `client.js`.

## Third-party notices

`vendor/schemastery.mjs` and `vendor/cosmokit.mjs` are unmodified copies of the
MIT-licensed `@deepseek-ai/schemastery` 3.20.0 and `@deepseek-ai/cosmokit`
1.10.0 packages, except for one import specifier rewritten to point at the
vendored file. Their license texts are in `vendor/LICENSE-schemastery` and
`vendor/LICENSE-cosmokit`.
