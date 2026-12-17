# dsh-relay-guard

`dsh-relay-guard` 是 DeepSeek Harness（DSH）的中转站管理插件，提供供应商并发控制、失败恢复、按步压缩、子智能体排队和模型聚合。

[English](README.en.md)

> 当前版本：`0.3.0` · 需要 DSH `0.3.x`（`engines.dsh` 为 `^0.3.0-rc.2`）

## 功能概览

### 供应商并发门禁

- 为每个 provider route 设置 LLM 流请求上限。
- 请求会在进入适配器前等待空闲位置，因此中转站不会收到超过配置上限的并发请求。
- 同一上限也用于 dsh-relay-guard 子智能体池的窗口数；模型请求计数和子智能体窗口计数彼此独立，不会合并成一个共享预算。
- `0` 或留空表示不限，单个 provider 的上限最高为 `64`。
- 修改设置后立即生效，无需重启。

### 重试与失败回合继续

- DSH 已有的请求恢复策略会先运行；只有下游策略没有接手重试时，dsh-relay-guard 才会接管。
- 接管重试默认只匹配瞬时错误码，例如限流、服务端错误、超时、传输中断、流提前关闭、空响应、畸形响应、`HTTP_429` 和 `HTTP_5xx`。如果中转站把对象错误序列化成 `[object Object]`，插件也会将它视为可重试错误。
- 默认等待随机 `50–80` 秒后重试。可以修改等待区间和最大尝试次数；最大尝试次数为 `0` 时不设上限。
- `retryAllCodes` 可以绕过白名单，适合错误码不规范的中转站；取消操作和中止操作始终不会被自动重试。
- 仍以错误结束的回合可以使用 DSH 原生的 Continue 流程继续。插件发送的是与原生按钮相同的空 `retry` 消息，不会额外插入“继续”之类的自然语言。
- 自动继续次数按会话内存状态累计，默认最多 `6` 次，成功回合结束后重置；最终是否继续仍受 DSH 自身的会话状态和 Continue 资格限制。错误码白名单只过滤接管重试，不过滤自动继续；如需禁止永久错误后的自动继续，请关闭 `continueEnabled`。

重试和继续都会产生额外的模型请求，也可能增加费用。

### 供应商感知的子智能体池

插件提供以下工具，用于读取真实供应商目录和排队启动子智能体：

| 工具 | 用途 |
| --- | --- |
| `relay_guard_models` | 列出适配器实际提供的供应商、模型、并发/按步限制和实时占用。默认使用 5 分钟缓存，传 `refresh: true` 强制刷新。 |
| `relay_guard_status` | 查看每个供应商的请求和子智能体占用、等待队列以及当前恢复策略。 |
| `relay_guard_run` | 把自包含任务加入队列。目标供应商有空闲子智能体窗口且 Host 子智能体树未达到上限时才启动；省略 `provider` 时，可以在提供同一模型的多个中转站之间分配任务。调用立即返回，完成通知由子智能体返回。 |
| `relay_guard_task` | 列出排队/运行中的任务，或按任务 id 取消任务。 |
| `relay_guard_steps` | 查看或设置当前会话的按步压缩覆盖值。 |

`relay_guard_run` 始终在后台派发，参数中的 `wait` 目前仅为预留字段。队列、运行任务和任务状态保存在内存中，插件重载后不会保留排队任务。

### 按步压缩

对于有硬性模型步数预算的中转站，可以按 provider 设置“每 N 步压缩”。任务运行时，插件在下一次模型步骤开始前调用 DSH 原生 `compactRegion`，保留最近完整回复及其工具结果；任务正常结束并空闲时调用与 `/compact` 相同的 `compactNow`。

- 默认开启按步压缩，但 `stepLimitsJson` 默认为 `{}`，因此默认不会为任何供应商设置阈值。
- 只统计收到完整助手回复并结束的步骤；失败重试、未完成回复、继承自父会话的历史不单独计步。计数从会话日志恢复，插件重载不会把累计步数清零。间隔从上一次实际替换历史的原生摘要检查点开始；从未压缩过时按会话创建以来已完成的步数计算。
- 手动、系统和其他插件生成的原生摘要检查点都会重置间隔。已有压缩锁时不重复调用。压缩后端优先从所属智能体预设获取，根配置里的 `inactive` 不能单独说明预设是否支持压缩。
- `relay_guard_steps` 的状态包含 `engineAvailable`、`activeCompaction`、`lastCompactionSeq`、`lastOutcome` 和 `lastError`，可以区分后端不可用、历史范围不足、失败和实际替换成功。缺少后端或调用失败也会记录日志。
- 聊天输入框下方仅显示“守护压缩”和圆环；圆环按“上次压缩后的有效步数 ÷ 压缩阈值”显示进度，最多填满 100%。点击在入口上方弹出详情，可查看百分比、本轮/累计步数、对话轮数、后端状态、本插件触发/成功次数及检查点来源；点击外部或按 Esc 关闭，不占用底部栏高度。读取中断会明确显示连接异常。
- 对话轮数和全部检查点由会话日志恢复。本插件归因次数独立保存在 DSH 存储中，从启用此统计后开始记录；既有检查点标为“其他来源 / 未归因”，不会补算成本插件成功。存储失败时显示提示并暂用内存计数。
- `relay_guard_steps` 工具支持 `status`、`set` 和 `off`；聊天命令支持 `/relayguard 100`、`/relayguard status` 和 `/relayguard off`。
- `off` 会把当前会话的覆盖值设为 `0`，也就是关闭该会话的按步压缩；它不会恢复供应商默认阈值。会话覆盖值保存在内存中，插件重载后清除。
- 历史过短、压缩服务不可用或已有压缩任务占用时，压缩可能跳过并延后，因此它不能保证永远不触及中转站的硬步数上限。
- 聚合供应商在插件重载后无法从助手消息还原本次实际选中的上游路由；这时会在已选中转站的正数步数阈值中采用最小值，作为保守回退。当前会话未重载时仍使用实际路由阈值；步数策略不保证绕过供应商自己的会话限制。

计步、会话日志恢复和运行中/空闲双入口的设计参考了 [HolynnChen/dsh-step-compact](https://github.com/HolynnChen/dsh-step-compact) 1.7.1。dsh-relay-guard 使用按供应商阈值的配置方式和独立状态区，不包含其四种调度模式或备用摘要模型。

### 模型聚合

启用后，插件注册默认名为 `relay` 的虚拟供应商，把选定中转站中 **model id 完全相同** 的模型合并为一个可选模型。

- 在 **设置 → 中转站守护 → 模型聚合** 中选择参与的中转站和模型。
- 选择为空字符串时表示全部参与；显式的 JSON `[]` 表示不选择任何条目。
- 聚合模型的上下文窗口取已知路由中的最小值，推理 effort 取并集。
- 请求按照实时负载选择候选路由；优先避开最近 `60` 秒内失败的路由，所有路由都在冷却时仍会尝试它们。每次请求最多尝试前四条候选路由；已经输出内容后不会自动切换到另一条路由。
- 选中的路由仍受 provider 并发门禁约束，必要时会在门禁前等待空闲位置。
- 聚合适配器实现 DSH 的图像请求计价接口，避免包含聚合路由历史时令原生 token 计量和压缩抛错。由于各路由价格可能不同，虚拟供应商不提供统一的图像价格。

## 安装

### 从本地目录安装

1. 克隆本仓库，或通过 GitHub 的 **Code → Download ZIP** 下载并解压源码。
2. 在 DSH 中打开 **插件 → 添加插件**，选择源码根目录（直接包含 `package.json` 的那一层，通常名为 `dsh-relay-guard` 或 `dsh-relay-guard-main`），不需要构建。
3. 启用 bundle，然后打开 **设置 → 中转站守护**。

从目录安装时，请保留目录位置。DSH 会链接该目录，移动或删除它会使插件无法加载。

### 从归档安装

在仓库目录运行：

```bash
npm pack
```

在 DSH 的 **插件 → 添加插件** 中选择生成的 `.tgz` 文件即可。归档已经包含运行所需的源码、locale、图标、vendored 依赖和许可证文件，不需要运行安装脚本，也不需要发布到 npm。

## 使用设置页

在 **设置 → 中转站守护** 中可以配置：

- 每个 provider route 的请求并发上限；
- 每个 provider route 的按步压缩阈值；
- 按步压缩总开关；
- 模型聚合开关，以及参与聚合的中转站和模型；
- 接管重试、重试等待区间、最大重试次数和全量重试开关；
- 失败回合自动继续和恢复链最大尝试次数。

数字字段在失焦或按 Enter 后保存，开关和选择项即时保存。配置写入 dsh-relay-guard 自己的 profile 配置，不会修改供应商 profile。

虚拟 provider id、自定义错误码白名单和子智能体池默认路由等高级字段见下表；它们不都提供专用界面控件。`poolProvider`、`poolDefaultProvider`、`poolDefaultModel` 和 `aggregateProvider` 在插件加载时读取，修改后需要重新加载插件。

在 **设置 → 模型** 页面，使用 `llm-pi-ai`、`pi-ai` 或 `llm-pi-ai-local` 适配器的供应商卡片还会显示并发和按步压缩快捷输入框。其他适配器请使用独立设置页。

## 配置默认值

设置页会写入插件自己的配置 namespace。下面是 bundle 的默认值；其中 JSON 字段以字符串形式保存。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `limitsJson` | `{}` | `{ providerId: limit }`；`0` 或缺少条目表示不限，最大 `64`。 |
| `defaultLimit` | `0` | 未在 `limitsJson` 中列出的供应商的默认上限。 |
| `retryEnabled` | `true` | 在其他恢复策略放弃后接管重试。 |
| `retryMinDelayMs` / `retryMaxDelayMs` | `50000` / `80000` | 接管重试和失败回合继续使用的随机等待区间。 |
| `retryMaxAttempts` | `0` | 接管重试的最大尝试次数；`0` 表示不限。 |
| `retryCodesJson` | 瞬时错误码列表 | 接管重试匹配的错误码 JSON 数组。 |
| `retryAllCodes` | `false` | 忽略错误码白名单；取消和中止仍不会自动重试。 |
| `continueEnabled` | `true` | 错误回合结束后尝试原生 Continue。 |
| `continueMaxAttempts` | `6` | 连续失败恢复期间的自动继续次数上限；成功回合结束后重置，`0` 表示不限。 |
| `poolProvider` | `spawn` | 子智能体池使用的 Host provider。 |
| `poolDefaultProvider` / `poolDefaultModel` | `''` | 任务未指定路由时使用的可选兜底值。 |
| `stepLimitsJson` | `{}` | `{ providerId: steps }`；`0` 或缺少条目表示关闭，最大 `100000`。 |
| `compactionEnabled` | `true` | 按步压缩总开关。 |
| `aggregateEnabled` | `true` | 是否注册虚拟聚合供应商。 |
| `aggregateProvider` | `relay` | 虚拟供应商 id。 |
| `aggregateProvidersJson` / `aggregateModelsJson` | `''` | 参与聚合的 JSON 字符串数组；空字符串表示全部。 |

## 运行时兼容说明

项目名称是 `dsh-relay-guard`。为了兼容已经安装的 profile 配置和模型选择，DSH 内部仍保留以下标识：

- bundle/config id：`relay-guard`；
- 设置页命名空间和 `/relayguard` 命令；
- `relay_guard_*` 工具名；
- 包身份：`@local/dsh-relay-guard`。

不要手动把这些运行时标识替换成仓库名，否则已有配置和提示词中的工具调用可能失效。

## 限制

- 请求门禁作用于所有带 provider 的 `llm/stream` 请求，包括标题生成和压缩请求。
- 重试、继续和压缩会额外调用模型并消耗额度。
- provider 并发请求计数与子智能体池窗口计数独立；同一个数字不会表示两者合计的总槽位。
- 子智能体队列、任务状态、失败恢复计数和会话覆盖值保存在内存中；按步计数和最近摘要位置由 DSH 会话日志投影恢复。
- 模型聚合按精确 model id 合并，不按显示名称合并；最小上下文窗口策略可能让聚合模型的可用上下文小于某一条路由的上下文窗口。
- 聚合路由切换只发生在尚未输出内容时；输出开始后，失败会交给当前请求的恢复流程。
- 按步压缩会在步骤边界执行，历史过短或服务失败时可能跳过或延后。

## 开发与验证

项目是无构建步骤的 ES module bundle。可以用以下命令检查归档内容：

```bash
npm pack --dry-run
```

修改插件后，可先检查 Host 和 Client 入口的语法，再打包并在 DSH 中验证安装、设置保存和模型目录：

```bash
npm install
node --check index.js
node --check client.js
DSH_INSTALL_DIR=/path/to/installed/dsh node --test test/*.test.js
```

React 开发依赖仅用于界面渲染测试；插件运行时使用 DSH 提供的 React。

涉及请求重试、并发调度或聚合路由的修改，还应使用实际供应商或可控的模拟适配器验证对应行为。

## 第三方许可

`vendor/schemastery.mjs` 和 `vendor/cosmokit.mjs` 是随项目分发的 MIT 许可依赖，许可证文本位于：

- `vendor/LICENSE-schemastery`
- `vendor/LICENSE-cosmokit`

## 项目地址

- GitHub：[nsfw404/dsh-relay-guard](https://github.com/nsfw404/dsh-relay-guard)
- 英文文档：[README.en.md](README.en.md)
