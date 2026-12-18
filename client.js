/**
 * Browser half of relay guard: a native-looking Settings page for provider
 * concurrency limits, step compaction, retry/continue policy and — most
 * importantly — a picker for exactly which relays and models are aggregated,
 * plus a compact limit/compaction block injected under each relay's card on
 * the Models page.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-relay-guard',
  factory(require) { // dsh-skip-func-length
    const React = require('react')
    const h = React.createElement

    const NS = 'relay-guard'
    const ENTRY_ID = 'relay-guard'
    const LIMITS_FIELD = 'limitsJson'
    let resolvedEntryId
    const writers = new WeakMap()

    const EN = {
      nav: 'Relay guard',
      title: 'Relay guard',
      intro:
        'Concurrency limits, retry/continue recovery, step compaction and model aggregation for relay providers. '
        + 'Settings live in this plugin’s own config and apply immediately — no restart needed.',
      limitsTitle: 'Provider limits',
      limitsHint:
        'Concurrency cap and step-compaction interval per relay. Leave blank for unlimited / off. The concurrency cap '
        + 'covers both model requests and subagent windows.',
      provider: 'Provider',
      limit: 'Concurrency',
      limitValue: 'Max {n}',
      unlimited: 'Unlimited',
      stepLimit: 'Compact every N steps',
      stepValue: 'Every {n} steps',
      off: 'Off',
      compactionEnabled: 'Enable step compaction',
      fallbackTitle: 'Fallback compaction model',
      fallbackHint: 'If the current model cannot compact the conversation, retry with this model. Leave disabled to use only the current model.',
      fallbackModel: 'Fallback model',
      fallbackDisabled: 'Not enabled',
      fallbackLoading: 'Loading models…',
      fallbackUnavailable: 'The saved provider/model is not currently listed. Your selection is preserved.',
      noProviders: 'No providers found yet. Add a relay on the Models page, then come back here.',
      loadFailed: 'Could not read provider catalogs',
      retryLoad: 'Retry',
      aggregateTitle: 'Model aggregation',
      aggregateHint:
        'Merge same-named models from the relays you pick into one virtual provider. Choose which relays and which '
        + 'models take part; a request is sent to a selected relay that has free capacity.',
      aggregateEnabled: 'Enable aggregated provider',
      aggregateProviders: 'Relays in the aggregate',
      aggregateModels: 'Models in the aggregate',
      selectAll: 'Select all',
      clearAll: 'Clear',
      resetAll: 'Reset to all',
      aggregateTarget: 'Virtual provider id: {id}',
      aggregatePreview: '{providers} relays · {models} models will be aggregated',
      aggregateDisabledHint: 'Aggregation is off. Enable it to choose relays and models.',
      searchModels: 'Filter models…',
      noModels: 'No models found. Configure relay providers on the Models page first.',
      modelsUnavailable: 'Not currently listed',
      retryTitle: 'Retry and continuation',
      retryHint:
        'DSH retries first. Only after it stops does relay guard take over, with the gap below. A turn that still '
        + 'ends in error is continued through DSH’s native Continue action, never a prose message.',
      retryEnabled: 'Take over retries after DSH gives up',
      retryAllCodes: 'Retry every error code',
      retryAllHint:
        'Off by default. The whitelist covers rate limit, server, timeout, transport, stream closed, empty/malformed '
        + 'response, invalid tool arguments, PI_AI_ERROR, UNKNOWN, HTTP 5xx and HTTP 429. Permanent failures (auth, '
        + 'quota, invalid request, context overflow) stay terminal.',
      minGap: 'Minimum gap',
      maxGap: 'Maximum gap',
      maxRetries: 'Max retries',
      continueEnabled: 'Auto-press native Continue on a failed turn',
      continueMax: 'Continuations per failed turn',
      zeroUnlimited: '0 = unlimited',
      poolTitle: 'Subagent pool',
      poolHint:
        'The pool tools dispatch subagents only while the target relay has a free slot and spread tasks across relays '
        + 'that offer the same model.',
      injectedTitle: 'Relay guard',
      saved: 'Saved',
      saveFailed: 'Could not save',
      seconds: 's',
      monitor: 'Relay compaction', monitorLoading: 'Connecting', monitorDisconnected: 'Disconnected',
      monitorActive: 'Monitoring', monitorOff: 'Off', monitorMissing: 'Engine unavailable',
      monitorBusy: 'Compacting', monitorDue: 'Due', monitorFailed: 'Deferred after failure',
      monitorTurns: '{n} turns', monitorOwn: '{n} own successes', monitorSteps: '{n}/{limit} steps',
      monitorTotal: 'Completed steps', monitorTurn: 'Current turn steps', monitorEnded: 'Ended turns',
      monitorAttempts: 'Our attempts', monitorSuccess: 'Our successful compactions',
      monitorCheckpoints: 'All native checkpoints', monitorCheckpoint: 'Latest checkpoint',
      monitorSource: 'Latest checkpoint source', monitorOurs: 'Relay guard', monitorUnknown: 'Other / unattributed',
      monitorOutcome: 'Latest result', monitorError: 'Latest error', monitorTracking: 'Attribution since',
      monitorStorage: 'Counters not persisted', monitorBackend: 'Compaction engine', monitorAvailable: 'Available',
      monitorRemaining: '{n} steps remaining', monitorWaiting: 'Waiting for a safe boundary',
      monitorInterval: 'Interval progress', monitorNext: 'Next compaction',
      outcomeCompacted: 'History replaced', outcomeFailed: 'Failed', outcomeRange: 'No safe history range',
      outcomeUnchanged: 'No history replacement', outcomeRunning: 'Another compaction is running',
      outcomeWaiting: 'Waiting for threshold', monitorUnavailable: 'Session not active',
      monitorProgress: 'Step interval used', monitorState: 'Status', monitorClose: 'Close',
      monitorFallback: 'Fallback model', monitorUsedFallback: 'Latest attempt used fallback',
      yes: 'Yes', no: 'No',
      settingsNav: 'Configuration sections', instantSave: 'Changes save automatically',
      loadingCatalog: 'Loading provider catalog…', refreshingCatalog: 'Refreshing provider catalog…',
      catalogPartial: 'Some provider catalogs are unavailable. Existing selections are preserved.',
      noSearchResults: 'No models match “{query}”.', clearSearch: 'Clear filter',
      selectionCount: '{selected} of {total} selected', availableRelays: '{n} relays',
      selectVisible: 'Select filtered', clearVisible: 'Clear filtered',
      limitsNote: 'Blank or 0: unlimited concurrency / compaction off. Numbers save on blur or Enter.',
      compactionPaused: 'Step compaction is paused. Saved thresholds are kept.',
      retryPolicy: 'Request recovery', continuePolicy: 'Turn recovery',
      sharedDelay: 'This delay range applies to retries and automatic continuation.',
      recoveryFlow: 'DSH recovery → Relay retries → Native Continue',
      monitorStats: 'Conversation activity', monitorAttribution: 'Compaction history',
      monitorDiagnostics: 'Engine & diagnostics', monitorDetails: 'More details',
      saving: 'Saving…', modelsCount: '{n} models',
    }

    const ZH = {
      nav: '中转站守护',
      title: '中转站守护',
      intro:
        '为你的中转站供应商提供并发上限、自动重试与继续、按步压缩和模型聚合。设置保存在本插件自己的配置里，'
        + '保存后立即生效，无需重启。',
      limitsTitle: '供应商限额',
      limitsHint:
        '为每个中转站设置并发上限和按步压缩阈值。留空表示不限 / 关闭。并发上限同时约束模型请求数和子智能体窗口数。',
      provider: '供应商',
      limit: '并发上限',
      limitValue: '上限 {n}',
      unlimited: '不限',
      stepLimit: '每 N 步压缩',
      stepValue: '每 {n} 步',
      off: '关闭',
      compactionEnabled: '启用按步压缩',
      fallbackTitle: '备用压缩模型',
      fallbackHint: '当前模型无法压缩对话时，使用此模型重试。未启用时仅使用当前模型。',
      fallbackModel: '备用模型',
      fallbackDisabled: '未启用',
      fallbackLoading: '正在加载模型…',
      fallbackUnavailable: '已保存的供应商 / 模型当前未列出，原选择已保留。',
      noProviders: '还没有发现供应商。请先在“模型”页添加中转站，然后回到这里。',
      loadFailed: '读取供应商模型列表失败',
      retryLoad: '重试',
      aggregateTitle: '模型聚合',
      aggregateHint:
        '把选中的中转站里同名模型合并成一个虚拟供应商。你可以自己决定哪些中转站、哪些模型参与聚合；'
        + '请求会自动转到有空闲容量的已选中转站。',
      aggregateEnabled: '启用聚合供应商',
      aggregateProviders: '参与聚合的中转站',
      aggregateModels: '参与聚合的模型',
      selectAll: '全选',
      clearAll: '清空',
      resetAll: '恢复为全部',
      aggregateTarget: '虚拟供应商 id：{id}',
      aggregatePreview: '将聚合 {providers} 个中转站 · {models} 个模型',
      aggregateDisabledHint: '聚合已关闭。启用后即可选择参与聚合的中转站和模型。',
      searchModels: '筛选模型…',
      noModels: '没有可用的模型。请先在“模型”页配置供应商。',
      modelsUnavailable: '当前未列出',
      retryTitle: '重试与继续',
      retryHint:
        'DSH 自带的 llm-retry 会先尝试；它放弃后由本插件接手，并按下面的间隔重试。'
        + '仍然以错误结束的回合会复用 DSH 自带的“继续生成”动作，不再插入一句“继续”文本。',
      retryEnabled: 'DSH 放弃后由本插件接手重试',
      retryAllCodes: '全量重试：忽略白名单',
      retryAllHint:
        '默认关闭。白名单包括：限流、服务端错误、超时、传输中断、流提前关闭、空/畸形响应、工具参数无效、'
        + 'PI_AI_ERROR、UNKNOWN、HTTP 5xx 和 HTTP 429。鉴权、额度、请求非法、上下文超限等永久错误不重试。',
      minGap: '最小间隔',
      maxGap: '最大间隔',
      maxRetries: '最多重试次数',
      continueEnabled: '回合以错误结束时自动按原生“继续”',
      continueMax: '每个失败回合最多继续次数',
      zeroUnlimited: '0 = 不限制',
      poolTitle: '子智能体池',
      poolHint:
        '工具 relay_guard_run、relay_guard_status、relay_guard_models、relay_guard_task 只在目标中转站有空闲槽位时启动子智能体，'
        + '并把任务分散到提供同一模型的多个中转站。',
      injectedTitle: '中转站守护',
      saved: '已保存',
      saveFailed: '保存失败',
      seconds: '秒',
      monitor: '守护压缩', monitorLoading: '连接中', monitorDisconnected: '连接中断',
      monitorActive: '监测中', monitorOff: '未开启', monitorMissing: '后端不可用',
      monitorBusy: '正在压缩', monitorDue: '已达阈值', monitorFailed: '失败后延后',
      monitorTurns: '第 {n} 轮', monitorOwn: '本插件成功 {n} 次', monitorSteps: '{n}/{limit} 步',
      monitorTotal: '累计有效步数', monitorTurn: '本轮有效步数', monitorEnded: '已结束对话轮数',
      monitorAttempts: '本插件触发次数', monitorSuccess: '本插件成功压缩',
      monitorCheckpoints: '全部原生检查点', monitorCheckpoint: '最近检查点',
      monitorSource: '最近检查点来源', monitorOurs: '中转站守护', monitorUnknown: '其他来源 / 未归因',
      monitorOutcome: '最近结果', monitorError: '最近错误', monitorTracking: '归因统计起始',
      monitorStorage: '次数尚未持久化', monitorBackend: '压缩后端', monitorAvailable: '可用',
      monitorRemaining: '还剩 {n} 步', monitorWaiting: '等待安全压缩边界',
      monitorInterval: '间隔进度', monitorNext: '下次压缩',
      outcomeCompacted: '历史已替换', outcomeFailed: '失败', outcomeRange: '没有安全压缩范围',
      outcomeUnchanged: '历史未替换', outcomeRunning: '已有压缩正在进行',
      outcomeWaiting: '等待阈值', monitorUnavailable: '会话尚未激活',
      monitorProgress: '步数间隔已用', monitorState: '当前状态', monitorClose: '关闭',
      monitorFallback: '备用压缩模型', monitorUsedFallback: '最近尝试使用备用模型',
      yes: '是', no: '否',
      settingsNav: '配置分区', instantSave: '更改自动保存',
      loadingCatalog: '正在加载供应商目录…', refreshingCatalog: '正在刷新供应商目录…',
      catalogPartial: '部分供应商目录暂不可用，已有选择已保留。',
      noSearchResults: '没有匹配“{query}”的模型。', clearSearch: '清除筛选',
      selectionCount: '已选 {selected} / {total}', availableRelays: '{n} 个中转站',
      selectVisible: '全选筛选结果', clearVisible: '清空筛选结果',
      limitsNote: '留空或填 0：并发不限 / 按步压缩关闭。数字在失焦或按 Enter 后保存。',
      compactionPaused: '按步压缩已暂停，已配置的阈值会保留。',
      retryPolicy: '请求恢复', continuePolicy: '回合恢复',
      sharedDelay: '此等待区间同时用于接管重试和自动继续。',
      recoveryFlow: 'DSH 原生恢复 → 守护重试 → 原生继续',
      monitorStats: '对话活动', monitorAttribution: '压缩记录',
      monitorDiagnostics: '后端与诊断', monitorDetails: '更多详情',
      saving: '正在保存…', modelsCount: '{n} 个模型',
    }

    const styles = {
      page: { display: 'grid', gap: 20, padding: '8px 0 48px', maxWidth: 960, width: '100%', minWidth: 0, color: 'var(--dsw-alias-label-primary)' },
      hero: {
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 16,
        flexWrap: 'wrap',
        padding: '8px 0 4px',
      },
      heroMain: { display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: '1 1 420px' },
      heroIcon: {
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 38,
        height: 38,
        borderRadius: 11,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '0.5px solid var(--dsw-alias-border-l2)',
      },
      heroTitle: { margin: 0, fontSize: 20, fontWeight: 600, lineHeight: '28px', color: 'var(--dsw-alias-label-primary)' },
      heroIntro: { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' },
      card: {
        display: 'grid',
        gap: 20,
        minWidth: 0,
        padding: 24,
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 16,
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      cardHead: { display: 'grid', gap: 6, minWidth: 0 },
      title: { margin: 0, fontSize: 15, fontWeight: 600, lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' },
      hint: { margin: 0, fontSize: 12, lineHeight: '19px', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      strongHint: { margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
      row: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
      between: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
      limitList: { display: 'grid', gap: 0, minWidth: 0 },
      limitRow: {
        display: 'grid',
        gridTemplateColumns: 'minmax(120px, 1.2fr) repeat(2, minmax(0, 1fr))',
        alignItems: 'center',
        gap: 12,
        padding: '16px 0',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      providerCell: { display: 'grid', gap: 3, minWidth: 0, alignContent: 'center' },
      providerName: { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' },
      providerId: {
        fontSize: 11,
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'monospace',
        overflowWrap: 'anywhere',
      },
      fieldCell: { display: 'grid', gap: 4, flex: '1 1 160px', minWidth: 0 },
      fieldLabel: { fontSize: 12, lineHeight: '16px', color: 'var(--dsw-alias-label-secondary)' },
      inlineField: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 },
      input: {
        width: 96,
        height: 36,
        boxSizing: 'border-box',
        padding: '0 10px',
        fontSize: 13,
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l3)',
        borderRadius: 8,
        fontVariantNumeric: 'tabular-nums',
      },
      inputWide: { width: '100%', maxWidth: 320 },
      unit: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      label: { display: 'grid', gap: 4, minWidth: 0 },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: 16 },
      switchRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        padding: '4px 0',
      },
      switchText: { display: 'grid', gap: 3, minWidth: 0 },
      switchLabel: { fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)' },
      chips: { display: 'flex', flexWrap: 'wrap', gap: 8 },
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 7,
        padding: '10px 12px',
        borderRadius: 10,
        minHeight: 44,
        minWidth: 0,
        maxWidth: '100%',
        textAlign: 'start',
        border: '0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l1))',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12,
        lineHeight: '18px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      chipOn: {
        borderColor: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary))',
        background: 'var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2))',
      },
      chipCheck: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 14,
        height: 14,
        borderRadius: 4,
        fontSize: 10,
        lineHeight: '14px',
        border: '0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l1))',
        color: 'var(--dsw-alias-label-primary-foreground)',
        background: 'transparent',
      },
      chipCheckOn: {
        borderColor: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary))',
        background: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary))',
      },
      chipMeta: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginInlineStart: 'auto', overflowWrap: 'anywhere' },
      action: {
        border: '0.5px solid var(--dsw-alias-border-l3)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        minHeight: 36,
        padding: '0 10px',
        fontSize: 12,
        lineHeight: '18px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      linkButton: {
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 12,
        lineHeight: '18px',
        cursor: 'pointer',
        padding: '8px',
        minHeight: 36,
        borderRadius: 6,
        fontFamily: 'inherit',
      },
      modelBox: {
        display: 'grid',
        gap: 6,
        padding: 4,
        alignContent: 'start',
        maxHeight: 360,
        overflow: 'auto',
        minWidth: 0,
      },
      divider: { height: '0.5px', background: 'var(--dsw-alias-border-l2)', border: 0, margin: '2px 0' },
      savedPill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 10px',
        borderRadius: 999,
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-success-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      errorPill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 10px',
        borderRadius: 999,
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-error-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      /* Injected provider-card block on the Models page. */
      injected: {
        display: 'grid',
        gap: 10,
        marginTop: 6,
        padding: '10px 12px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-lg, 12px)',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      injectedHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
      injectedTitle: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 12,
        fontWeight: 500,
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      injectedGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 16 },
      injectedField: { display: 'grid', gap: 5, minWidth: 0 },
      tool: {
        fontFamily: 'monospace',
        fontSize: 11,
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-secondary)',
        padding: '2px 6px',
        borderRadius: 5,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '0.5px solid var(--dsw-alias-border-l2)',
      },
    }

    // Each surface owns its stylesheet, so unloading a slot also removes its rules.
    const uiCSS = `
      .rg-ui,.rg-ui *{box-sizing:border-box}
      .rg-ui button,.rg-ui input,.rg-ui select{font-family:inherit}
      .rg-ui :is(button,input,select,a):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px}
      .rg-ui button:disabled,.rg-ui input:disabled,.rg-ui select:disabled{opacity:.5;cursor:default}
      .rg-config-fields{display:grid;gap:20px;min-width:0;margin:0;padding:0;border:0}
      .rg-card{scroll-margin-top:72px}
      .rg-card:focus{outline:none}
      .rg-card-heading{display:flex;align-items:flex-start;gap:12px;min-width:0}
      .rg-section-icon{display:grid;place-items:center;flex:none;width:32px;height:32px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
      .rg-nav{display:flex;flex-wrap:wrap;gap:6px;padding-bottom:2px}
      .rg-nav a{display:inline-flex;align-items:center;min-height:36px;padding:6px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;color:var(--dsw-alias-label-secondary);font-size:12px;text-decoration:none;background:var(--dsw-alias-bg-layer-1)}
      .rg-summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary)}
      .rg-dot{width:6px;height:6px;flex:none;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
      .rg-switch{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;padding:0;border:0;border-radius:8px;background:transparent;cursor:pointer}
      .rg-switch-track{display:block;width:36px;height:20px;padding:2px;border-radius:999px;background:var(--dsw-alias-border-l3);corner-shape:round}
      .rg-switch-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb,var(--dsw-alias-label-secondary));transition:transform 120ms ease;corner-shape:round}
      .rg-switch[aria-checked=true] .rg-switch-track{background:var(--dsw-alias-brand-primary)}
      .rg-switch[aria-checked=true] .rg-switch-thumb{background:var(--dsw-alias-label-primary-foreground);transform:translateX(16px)}
      .rg-banner{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;padding:12px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;min-width:0}
      .rg-banner[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
      .rg-busy{height:3px;width:100%;overflow:hidden;border-radius:4px;background:var(--dsw-alias-bg-skeleton)}
      .rg-busy:before{content:'';display:block;width:35%;height:100%;border-radius:inherit;background:var(--dsw-alias-brand-primary);animation:rg-loading 1.5s ease-in-out infinite alternate}
      @keyframes rg-loading{to{transform:translateX(185%)}}
      .rg-table-head{display:grid;grid-template-columns:minmax(120px,1.2fr) repeat(2,minmax(0,1fr));gap:12px;padding:10px 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
      .rg-mobile-label{display:none}
      .rg-selector-grid{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:16px;min-width:0}
      .rg-selector{display:flex;flex-direction:column;gap:12px;min-width:0;padding:16px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px}
      .rg-selector-list{display:grid;gap:6px;align-content:start;max-height:360px;overflow:auto;overscroll-behavior:contain;padding:4px;min-width:0}
      .rg-selector .rg-chip{width:100%;border-color:transparent;border-radius:8px}
      .rg-chip[aria-checked=true]{background:var(--dsw-alias-bg-multi-select);border-color:var(--dsw-alias-state-business-primary)}
      .rg-chip-label{min-width:0;overflow-wrap:anywhere;line-height:19px}
      .rg-chip-check{flex:none}
      .rg-empty{display:grid;place-items:center;gap:8px;min-height:108px;padding:20px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px}
      .rg-recovery{display:grid;gap:14px;padding:16px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;min-width:0}
      .rg-recovery h4{margin:0;font-size:13px;line-height:20px;font-weight:600}
      .rg-save-note{min-height:24px;max-width:100%;overflow-wrap:anywhere}
      .rg-savebar{position:sticky;top:8px;z-index:2;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;min-height:40px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-overlay);box-shadow:0 2px 8px var(--dsw-alias-bg-mask-drop)}
      @media(hover:hover){.rg-ui button:not(:disabled):hover,.rg-nav a:hover{background:var(--dsw-alias-interactive-bg-hover)}.rg-ui input:hover,.rg-ui select:hover{border-color:var(--dsw-alias-border-l4)}}
      @container rg-settings (max-width:620px){.rg-selector-grid{grid-template-columns:minmax(0,1fr)}.rg-limit-row{grid-template-columns:repeat(2,minmax(0,1fr))!important}.rg-limit-row> :first-child{grid-column:1/-1}.rg-table-head{display:none}.rg-mobile-label{display:block}.rg-card{padding:16px!important}}
      @media(max-width:640px){.rg-selector-grid{grid-template-columns:minmax(0,1fr)}.rg-limit-row{grid-template-columns:repeat(2,minmax(0,1fr))!important}.rg-limit-row> :first-child{grid-column:1/-1}.rg-table-head{display:none}.rg-mobile-label{display:block}.rg-card{padding:16px!important}}
      @media(pointer:coarse){.rg-ui input,.rg-ui select{font-size:16px!important;min-height:44px}.rg-ui button:not(.rg-switch),.rg-nav a{min-height:44px}}
      @media(prefers-reduced-motion:reduce){.rg-ui *{animation:none!important;transition:none!important}}
    `

    function ShieldIcon(props) {
      const size = props?.size ?? 18
      const stroke = 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary))'
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': 'true',
        style: { flex: 'none', display: 'block' },
      },
        h('path', {
          d: 'M18 3.5 29 7v9.4c0 7.4-4.4 12.6-11 16.1C11.4 29 7 23.8 7 16.4V7z',
          stroke,
          strokeWidth: 2.2,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }),
        h('rect', { x: 12.2, y: 14.6, width: 2.6, height: 8.2, rx: 1.3, fill: stroke }),
        h('rect', { x: 16.7, y: 11.2, width: 2.6, height: 11.6, rx: 1.3, fill: stroke }),
        h('rect', { x: 21.2, y: 16.2, width: 2.6, height: 6.6, rx: 1.3, fill: stroke }),
      )
    }

    function parseNumbers(text, max) {
      try {
        const value = JSON.parse(text === undefined || text === '' ? '{}' : text)
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
        const limits = {}
        for (const [key, raw] of Object.entries(value)) {
          const number = Number(raw)
          if (!Number.isFinite(number)) continue
          limits[key] = Math.max(0, Math.min(max, Math.trunc(number)))
        }
        return limits
      } catch {
        return {}
      }
    }

    function parseLimits(text) {
      return parseNumbers(text, 64)
    }

    function serializeNumbers(limits, max) {
      const clean = {}
      for (const [key, value] of Object.entries(limits)) {
        const number = Number(value)
        if (!Number.isFinite(number) || number <= 0) continue
        clean[key] = Math.max(1, Math.min(max, Math.trunc(number)))
      }
      return JSON.stringify(clean)
    }

    function serializeLimits(limits) {
      return serializeNumbers(limits, 64)
    }

    /** `null` = not configured (all entries); `[]` = explicitly none. */
    function parseOptionalList(text) {
      const raw = typeof text === 'string' ? text.trim() : ''
      if (raw === '') return null
      try {
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return null
        return [...new Set(parsed.filter(value => typeof value === 'string' && value.trim() !== '').map(value => value.trim()))]
      } catch {
        return null
      }
    }

    function serializeSelection(selected, universe) {
      if (selected.size === 0) return '[]'
      if (universe.every(id => selected.has(id))) return ''
      return JSON.stringify([...selected].sort())
    }

    function useField(config, field) {
      const source = config?.[field]
      const subscribe = React.useCallback((listener) => (
        source && typeof source.subscribe === 'function' ? source.subscribe(listener) : () => {}
      ), [source])
      const getSnapshot = React.useCallback(() => {
        if (source === undefined) return undefined
        return typeof source.getSnapshot === 'function' ? source.getSnapshot() : source.get()
      }, [source])
      return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    }

    function useCatalog(ctx) {
      const [state, setState] = React.useState({ status: 'loading', groups: [], failures: [], error: undefined })
      const [nonce, setNonce] = React.useState(0)
      React.useEffect(() => {
        let live = true
        setState(prev => ({ ...prev, status: prev.groups.length > 0 ? 'refreshing' : 'loading' }))
        const load = async () => {
          try {
            const response = await ctx.remote.models.catalog()
            if (!live) return
            if (response && response.ok === false) {
              setState({ status: 'error', groups: [], failures: [], error: response.error?.message ?? 'unknown error' })
            } else {
              const value = response?.value ?? response ?? {}
              setState({
                status: 'ready',
                groups: Array.isArray(value.groups) ? value.groups : [],
                failures: Array.isArray(value.failures) ? value.failures : [],
                error: undefined,
              })
            }
          } catch (error) {
            if (live) {
              setState({
                status: 'error',
                groups: [],
                failures: [],
                error: error instanceof Error ? error.message : String(error),
              })
            }
          }
        }
        void load()
        return () => { live = false }
      }, [ctx, nonce])
      return { ...state, reload: () => setNonce(value => value + 1) }
    }

    function useWriter(ctx, config) {
      let store = writers.get(config)
      if (!store) {
        const listeners = new Set()
        store = {
          snapshot: { pending: false, note: undefined, revision: 0 },
          subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
          getSnapshot() { return store.snapshot },
          publish(pending, note) {
            store.snapshot = { pending, note, revision: store.snapshot.revision + 1 }
            for (const listener of listeners) listener()
          },
        }
        writers.set(config, store)
      }
      const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      const write = React.useCallback(async (ops, context) => {
        // The lock is synchronous, including before describe() resolves. A handler
        // from an earlier render is rejected even after the pending write settles.
        if (store.snapshot.pending || snapshot.revision !== store.snapshot.revision) return false
        store.publish(true, { kind: 'saving', at: Date.now() })
        try {
          if (resolvedEntryId === undefined) {
            try {
              const described = await ctx.remote.settings.describe()
              const namespaces = described?.value?.namespaces ?? described?.namespaces ?? []
              const hit = namespaces.find(entry => JSON.stringify(entry.schema ?? {}).includes(LIMITS_FIELD))
                ?? namespaces.find(entry => entry.ns === ENTRY_ID || entry.ns === `include:${ENTRY_ID}`)
              if (hit !== undefined) resolvedEntryId = hit.ns
            } catch {
              // Fall back to the patch id below.
            }
          }
          const response = await ctx.remote.settings.mutate(resolvedEntryId ?? ENTRY_ID, ops, undefined)
          if (response && response.ok === false) {
            store.publish(false, { kind: 'error', text: `${context ? `${context}: ` : ''}${response.error?.message ?? 'unknown error'}`, at: Date.now() })
            return false
          }
          store.publish(false, { kind: 'saved', at: Date.now() })
          return true
        } catch (error) {
          store.publish(false, { kind: 'error', text: `${context ? `${context}: ` : ''}${error instanceof Error ? error.message : String(error)}`, at: Date.now() })
          return false
        }
      }, [ctx, store, snapshot.revision])
      return { write, pending: snapshot.pending, note: snapshot.note }
    }

    function Note(props) {
      const { note, t } = props
      const [visible, setVisible] = React.useState(false)
      React.useEffect(() => {
        if (!note) return undefined
        setVisible(true)
        if (note.kind !== 'saved') return undefined
        const timer = setTimeout(() => setVisible(false), 3000)
        return () => clearTimeout(timer)
      }, [note])
      if (!note || !visible) return null
      if (note.kind === 'saving') return h('span', { className: 'rg-save-note', style: styles.hint, role: 'status' }, t('saving'))
      if (note.kind === 'saved') return h('span', { style: styles.savedPill, role: 'status' }, t('saved'))
      return h('span', { style: styles.errorPill, role: 'alert' }, `${t('saveFailed')}: ${note.text}`)
    }

    function NumberField(props) {
      const { value, onCommit, max, placeholder, style, ariaLabel, suffix, disabled } = props
      const [draft, setDraft] = React.useState(value === undefined ? '' : String(value))
      const cancelBlur = React.useRef(false)
      React.useEffect(() => { setDraft(value === undefined ? '' : String(value)) }, [value])
      const commit = async () => {
        if (cancelBlur.current) { cancelBlur.current = false; return }
        const text = draft.trim()
        if (text === '') {
          if (value !== undefined && await onCommit(undefined) === false) setDraft(String(value))
          return
        }
        const number = Number(text)
        if (!Number.isFinite(number)) {
          setDraft(value === undefined ? '' : String(value))
          return
        }
        const next = Math.max(0, Math.min(max ?? 64, Math.trunc(number)))
        setDraft(String(next))
        if (next === value) return
        if (await onCommit(next) === false) setDraft(value === undefined ? '' : String(value))
      }
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 } },
        h('input', {
          type: 'text',
          inputMode: 'numeric',
          value: draft,
          placeholder: placeholder ?? '',
          'aria-label': ariaLabel,
          disabled: disabled === true,
          style: {
            ...styles.input,
            ...(style ?? {}),
            ...(disabled === true ? { opacity: 0.5 } : null),
          },
          onChange: event => setDraft(event.target.value),
          onFocus: event => {
            if (typeof event.target.select === 'function') event.target.select()
          },
          onBlur: commit,
          onKeyDown: event => {
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
            if (event.key === 'Escape') {
              event.preventDefault()
              cancelBlur.current = true
              setDraft(value === undefined ? '' : String(value))
              event.currentTarget.blur()
            }
          },
        }),
        suffix ? h('span', { style: styles.unit }, suffix) : null,
      )
    }

    function Switch(props) {
      const { checked, onChange, label, disabled, describedBy } = props
      const on = checked === true
      return h('button', {
        type: 'button',
        className: 'rg-switch',
        role: 'switch',
        'aria-checked': on,
        'aria-label': label,
        'aria-describedby': describedBy,
        disabled: disabled === true,
        onClick: () => onChange(!on),
      }, h('span', { className: 'rg-switch-track', 'aria-hidden': true }, h('span', { className: 'rg-switch-thumb' })))
    }

    function SwitchRow(props) {
      const { label, hint, checked, onChange, disabled } = props
      const descriptionId = React.useId()
      return h('div', { style: styles.switchRow },
        h('div', { style: styles.switchText },
          h('span', { style: styles.switchLabel }, label),
          hint ? h('span', { id: descriptionId, style: styles.hint }, hint) : null,
        ),
        h(Switch, { checked, onChange, label: typeof label === 'string' ? label : undefined, disabled, describedBy: hint ? descriptionId : undefined }),
      )
    }

    function Card(props) {
      const { title, hint, children, right, id, icon = 'settings' } = props
      const headingId = React.useId()
      return h('section', { id, tabIndex: -1, className: 'rg-card', style: styles.card, 'aria-labelledby': headingId },
        h('div', { style: styles.between },
          h('div', { className: 'rg-card-heading', style: { flex: '1 1 280px' } },
            h('span', { className: 'rg-section-icon' }, h(SectionIcon, { kind: icon })),
            h('div', { style: styles.cardHead },
              h('h3', { id: headingId, style: styles.title }, title),
              hint ? h('p', { style: styles.hint }, hint) : null,
            ),
          ),
          right ? h('div', { style: styles.row }, right) : null,
        ),
        children,
      )
    }

    function SectionIcon({ kind }) {
      const paths = {
        limits: 'M4 7h12M4 13h12M8 4v6M12 10v6',
        fallback: 'M6 7h6a4 4 0 0 1 0 8h-2M6 7l3-3M6 7l3 3',
        aggregate: 'M5 5h4v4H5zM11 11h4v4h-4zM11 5h4v4h-4zM5 11h4v4H5z',
        retry: 'M15 7a6 6 0 1 0 1 5M15 3v4h-4',
        pool: 'M7 4h6v4H7zM2 12h6v4H2zM12 12h6v4h-6zM10 8v2M5 12v-2h10v2',
      }
      return h('svg', { width: 20, height: 20, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: paths[kind] ?? paths.limits }))
    }

    function CatalogFeedback({ state, t }) {
      const loading = state.status === 'loading' || state.status === 'refreshing'
      if (!loading && state.status !== 'error' && !state.failures.length) return null
      return h('div', { className: 'rg-banner', 'data-tone': state.status === 'error' ? 'error' : undefined,
        role: state.status === 'error' ? 'alert' : 'status' },
      h('span', null, loading ? t(state.status === 'refreshing' ? 'refreshingCatalog' : 'loadingCatalog')
        : state.status === 'error' ? `${t('loadFailed')}: ${state.error ?? ''}` : t('catalogPartial')),
      loading ? h('div', { className: 'rg-busy', 'aria-hidden': true })
        : h('button', { type: 'button', style: styles.action, onClick: state.reload }, t('retryLoad')))
    }

    function Chip(props) {
      const { checked, label, detail, meta, onClick, title } = props
      return h('button', {
        type: 'button',
        className: 'rg-chip',
        role: 'checkbox',
        'aria-checked': checked === true,
        title,
        onClick,
        style: { ...styles.chip, ...(checked === true ? styles.chipOn : null) },
      },
        h('span', { className: 'rg-chip-check', 'aria-hidden': true, style: { ...styles.chipCheck, ...(checked === true ? styles.chipCheckOn : null) } }, checked === true ? '✓' : ''),
        h('span', { className: 'rg-chip-label' }, label,
          detail ? h('code', { style: { ...styles.providerId, display: 'block' } }, detail) : null),
        meta ? h('span', { style: styles.chipMeta }, meta) : null,
      )
    }

    function CompactionFallbackCard({ config, ctx, t, catalogState }) {
      const provider = useField(config, 'compactionFallbackProvider') ?? ''
      const model = useField(config, 'compactionFallbackModel') ?? ''
      const { write, pending, note } = useWriter(ctx, config)
      const selected = provider !== '' || model !== ''
      const value = selected ? JSON.stringify([provider, model]) : ''
      const groups = catalogState.groups
      const listed = groups.some(group => group.id === provider && Array.isArray(group.models)
        && group.models.some(item => item.id === model))
      const loading = catalogState.status === 'loading' || catalogState.status === 'refreshing'
      const commit = async event => {
        const pair = event.target.value === '' ? ['', ''] : JSON.parse(event.target.value)
        await write([
            { op: 'set', path: ['compactionFallbackProvider'], value: pair[0] },
            { op: 'set', path: ['compactionFallbackModel'], value: pair[1] },
        ])
      }
      return h(Card, { id: 'rg-fallback', title: t('fallbackTitle'), hint: t('fallbackHint'), icon: 'fallback', right: h(Note, { note, t }) },
        h('label', { style: styles.label },
          h('span', { style: styles.fieldLabel }, t('fallbackModel')),
          h('select', { value, disabled: pending, onChange: commit, 'aria-label': t('fallbackModel'),
            style: { ...styles.input, width: '100%', maxWidth: 560, paddingInlineEnd: 32 } },
          h('option', { value: '' }, t('fallbackDisabled')),
          selected && !listed ? h('option', { value }, `${provider} / ${model} · ${t('modelsUnavailable')}`) : null,
          groups.map(group => h('optgroup', { key: group.id, label: group.name || group.id },
            (Array.isArray(group.models) ? group.models : []).map(item => h('option', {
              key: item.id, value: JSON.stringify([group.id, item.id]),
            }, item.name && item.name !== item.id ? `${item.name} (${item.id})` : item.id)))),
          ),
        ),
        selected && listed ? h('div', { className: 'rg-banner' },
          h('span', null, groups.find(group => group.id === provider)?.name || provider),
          h('code', { style: styles.providerId }, model)) : null,
        loading ? h('p', { style: styles.hint, role: 'status' }, t('fallbackLoading')) : null,
        catalogState.status === 'error' ? h('div', { style: styles.row },
          h('p', { style: styles.hint, role: 'alert' }, `${t('loadFailed')}: ${catalogState.error ?? ''}`),
          h('button', { type: 'button', style: styles.action, onClick: catalogState.reload }, t('retryLoad')),
        ) : null,
        selected && !listed && !loading ? h('p', { style: styles.hint }, t('fallbackUnavailable')) : null,
        !selected && !loading && catalogState.status === 'ready'
          && !groups.some(group => Array.isArray(group.models) && group.models.length > 0)
          ? h('p', { style: styles.hint }, t('noModels')) : null,
      )
    }

    /** Main Settings → Relay guard section. */
    function RelayGuardSection(props) { // dsh-skip-func-length
      const { config, ctx, t } = props
      const limitsText = useField(config, LIMITS_FIELD)
      const stepLimitsText = useField(config, 'stepLimitsJson')
      const compactionEnabled = useField(config, 'compactionEnabled')
      const aggregateEnabled = useField(config, 'aggregateEnabled')
      const aggregateProvidersText = useField(config, 'aggregateProvidersJson')
      const aggregateModelsText = useField(config, 'aggregateModelsJson')
      const aggregateProvider = useField(config, 'aggregateProvider')
      const retryEnabled = useField(config, 'retryEnabled')
      const retryAllCodes = useField(config, 'retryAllCodes')
      const retryMin = useField(config, 'retryMinDelayMs')
      const retryMax = useField(config, 'retryMaxDelayMs')
      const retryAttempts = useField(config, 'retryMaxAttempts')
      const continueEnabled = useField(config, 'continueEnabled')
      const continueAttempts = useField(config, 'continueMaxAttempts')
      const [modelQuery, setModelQuery] = React.useState('')
      const catalogState = useCatalog(ctx)
      const { write, pending, note } = useWriter(ctx, config)

      const limits = parseLimits(limitsText)
      const stepLimits = parseNumbers(stepLimitsText, 100000)
      const catalog = catalogState.groups.filter(group => group.id !== (aggregateProvider || 'relay'))
      const providerIds = [...new Set([
        ...catalog.map(group => group.id),
        ...Object.keys(limits),
        ...Object.keys(stepLimits),
      ])].sort()
      const nameOf = id => catalog.find(group => group.id === id)?.name ?? id

      const writeLimits = async (provider, value) => {
        const next = { ...limits }
        if (value === undefined || value <= 0) delete next[provider]
        else next[provider] = value
        return write([{ op: 'set', path: [LIMITS_FIELD], value: serializeLimits(next) }], `${t('limit')} ${provider}`)
      }
      const writeStepLimit = async (provider, value) => {
        const next = { ...stepLimits }
        if (value === undefined || value <= 0) delete next[provider]
        else next[provider] = value
        return write([{ op: 'set', path: ['stepLimitsJson'], value: serializeNumbers(next, 100000) }], `${t('stepLimit')} ${provider}`)
      }

      /* ---- aggregation selection ---- */
      const storedProviders = parseOptionalList(aggregateProvidersText)
      const storedModels = parseOptionalList(aggregateModelsText)
      const virtualProvider = aggregateProvider || 'relay'
      const providerChoices = [...new Set([
        ...catalog.map(group => group.id),
        ...(storedProviders ?? []),
      ])].filter(id => id !== virtualProvider).sort()
      const selectedProviders = storedProviders === null
        ? new Set(providerChoices)
        : new Set(storedProviders.filter(id => id !== virtualProvider))

      const modelsByGroup = new Map(catalog.map(group => [
        group.id,
        (Array.isArray(group.models) ? group.models : []).map(model => model.id),
      ]))
      const offeredIds = new Set()
      for (const provider of selectedProviders) {
        for (const modelId of modelsByGroup.get(provider) ?? []) offeredIds.add(modelId)
      }
      const modelChoices = [...new Set([
        ...offeredIds,
        ...(storedModels ?? []),
      ])].sort()
      const selectedModels = storedModels === null
        ? new Set(modelChoices)
        : new Set(storedModels)
      const query = modelQuery.trim().toLowerCase()
      const visibleModels = modelChoices.filter(modelId => query === '' || modelId.toLowerCase().includes(query))

      const previewModelIds = new Set()
      for (const provider of selectedProviders) {
        for (const modelId of modelsByGroup.get(provider) ?? []) {
          if (selectedModels.has(modelId)) previewModelIds.add(modelId)
        }
      }

      const writeProviders = async (nextSet) => {
        const value = serializeSelection(nextSet, providerChoices)
        await write([{ op: 'set', path: ['aggregateProvidersJson'], value }])
      }
      const writeModels = async (nextSet) => {
        const value = serializeSelection(nextSet, modelChoices)
        await write([{ op: 'set', path: ['aggregateModelsJson'], value }])
      }
      const toggleProvider = (id) => {
        const next = new Set(selectedProviders)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        void writeProviders(next)
      }
      const toggleModel = (id) => {
        const next = new Set(selectedModels)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        void writeModels(next)
      }
      const selectAllModels = () => {
        if (visibleModels.length === 0) return
        const next = new Set(selectedModels)
        for (const id of visibleModels) next.add(id)
        void writeModels(next)
      }
      const clearVisibleModels = () => {
        if (visibleModels.length === 0) return
        const next = new Set(selectedModels)
        for (const id of visibleModels) next.delete(id)
        void writeModels(next)
      }
      const resetSelection = async () => {
        await write([
          { op: 'set', path: ['aggregateProvidersJson'], value: '' },
          { op: 'set', path: ['aggregateModelsJson'], value: '' },
        ])
      }

      const secondsOf = ms => (Number.isFinite(Number(ms)) ? Math.max(1, Math.round(Number(ms) / 1000)) : '')
      const msOf = seconds => (seconds === undefined ? undefined : seconds * 1000)

      const countSelection = (selected, total) => t('selectionCount').replace('{selected}', String(selected)).replace('{total}', String(total))
      return h('div', { className: 'rg-ui', style: { ...styles.page, containerType: 'inline-size', containerName: 'rg-settings' } },
        h('style', null, uiCSS),
        h('div', { style: styles.hero },
          h('div', { style: styles.heroMain },
            h('span', { style: styles.heroIcon }, h(ShieldIcon, { size: 22 })),
            h('div', { style: styles.cardHead },
              h('h2', { style: styles.heroTitle }, t('title')),
              h('p', { style: styles.heroIntro }, t('intro')),
            ),
          ),
        ),
        h('nav', { className: 'rg-nav', 'aria-label': t('settingsNav') },
          [['limits', 'limitsTitle'], ['fallback', 'fallbackTitle'], ['aggregate', 'aggregateTitle'], ['retry', 'retryTitle']]
            .map(([id, key]) => h('a', { key: id, href: `#rg-${id}`, onClick: event => {
              const section = event.currentTarget.ownerDocument.getElementById(`rg-${id}`)
              if (!section) return
              event.preventDefault()
              section.scrollIntoView({ block: 'start' })
              section.focus({ preventScroll: true })
            } }, t(key)))),
        h('div', { className: 'rg-savebar' },
          h('span', { className: 'rg-summary' }, h('span', { className: 'rg-dot', 'aria-hidden': true }), t('instantSave')),
          h(Note, { note, t })),
        h(CatalogFeedback, { state: catalogState, t }),
        h('fieldset', { disabled: pending, 'aria-busy': pending, className: 'rg-config-fields' },

        h(Card, {
          id: 'rg-limits', icon: 'limits',
          title: t('limitsTitle'),
          hint: t('limitsHint'),
          right: h('span', { style: styles.hint }, t('availableRelays').replace('{n}', String(providerIds.length))),
        },
          h('div', { style: styles.switchRow },
            h('div', { style: styles.switchText },
              h('span', { style: styles.switchLabel }, t('compactionEnabled')),
            ),
            h(Switch, {
              checked: compactionEnabled === true,
              label: t('compactionEnabled'),
              onChange: value => { void write([{ op: 'set', path: ['compactionEnabled'], value }]) },
            }),
          ),
          compactionEnabled === false ? h('div', { className: 'rg-banner' }, t('compactionPaused')) : null,
          providerIds.length === 0
            ? h('div', { className: 'rg-empty' },
                h('p', { style: styles.strongHint }, catalogState.status === 'error'
                  ? `${t('loadFailed')}: ${catalogState.error ?? ''}`
                  : catalogState.status === 'loading' ? t('loadingCatalog') : t('noProviders')),
                catalogState.status === 'error'
                  ? h('button', { type: 'button', style: styles.action, onClick: catalogState.reload }, t('retryLoad'))
                  : null,
              )
            : h('div', { style: styles.limitList },
                h('div', { className: 'rg-table-head', 'aria-hidden': true },
                  h('span', null, t('provider')), h('span', null, t('limit')), h('span', null, t('stepLimit'))),
                providerIds.map(id => h('div', { key: id, className: 'rg-limit-row', style: styles.limitRow },
                  h('div', { style: styles.providerCell },
                    h('span', { style: styles.providerName }, nameOf(id)),
                    nameOf(id) === id ? null : h('code', { style: styles.providerId }, id),
                  ),
                  h('div', { style: styles.fieldCell },
                    h('span', { className: 'rg-mobile-label', style: styles.fieldLabel }, t('limit')),
                    h('div', { style: styles.inlineField },
                      h(NumberField, {
                        value: limits[id] ?? undefined,
                        max: 64,
                        placeholder: t('unlimited'),
                        ariaLabel: `${t('limit')} ${id}`,
                        onCommit: value => writeLimits(id, value),
                      }),
                      h('span', { style: styles.hint }, limits[id]
                        ? t('limitValue').replace('{n}', String(limits[id]))
                        : t('unlimited')),
                    ),
                  ),
                  h('div', { style: styles.fieldCell },
                    h('span', { className: 'rg-mobile-label', style: styles.fieldLabel }, t('stepLimit')),
                    h('div', { style: styles.inlineField },
                      h(NumberField, {
                        value: stepLimits[id] ?? undefined,
                        max: 100000,
                        placeholder: t('off'),
                        ariaLabel: `${t('stepLimit')} ${id}`,
                        onCommit: value => writeStepLimit(id, value),
                      }),
                      h('span', { style: styles.hint }, stepLimits[id]
                        ? t('stepValue').replace('{n}', String(stepLimits[id]))
                        : t('off')),
                    ),
                  ),
                )),
              ),
          h('p', { style: styles.hint }, t('limitsNote')),
        ),

        h(CompactionFallbackCard, { config, ctx, t, catalogState }),

        h(Card, {
          id: 'rg-aggregate', icon: 'aggregate',
          title: t('aggregateTitle'),
          hint: t('aggregateHint'),
        },
          h(SwitchRow, {
            label: t('aggregateEnabled'),
            checked: aggregateEnabled !== false,
            onChange: value => { void write([{ op: 'set', path: ['aggregateEnabled'], value }]) },
          }),
          h('div', { className: 'rg-banner' },
            h('span', { style: styles.hint }, t('aggregateTarget').replace('{id}', virtualProvider)),
            h('span', { style: styles.strongHint }, t('aggregatePreview')
              .replace('{providers}', String([...selectedProviders].length))
              .replace('{models}', String(previewModelIds.size))),
          ),
          aggregateEnabled === false
            ? h('p', { style: styles.hint }, t('aggregateDisabledHint'))
            : h(React.Fragment, null,
              h('div', { className: 'rg-selector-grid' },
                h('div', { className: 'rg-selector', role: 'group', 'aria-label': t('aggregateProviders') },
                  h('div', { style: styles.between },
                    h('div', { style: styles.cardHead }, h('span', { style: styles.switchLabel }, t('aggregateProviders')),
                      h('span', { style: styles.hint }, countSelection(selectedProviders.size, providerChoices.length))),
                    h('div', { style: styles.row },
                      h('button', {
                        type: 'button',
                        style: styles.linkButton,
                        onClick: () => { void writeProviders(new Set(providerChoices)) },
                      }, t('selectAll')),
                      h('button', {
                        type: 'button',
                        style: styles.linkButton,
                        onClick: () => { void writeProviders(new Set()) },
                      }, t('clearAll')),
                    ),
                  ),
                  providerChoices.length === 0
                    ? h('p', { className: 'rg-empty' }, catalogState.status === 'loading' ? t('loadingCatalog') : t('noProviders'))
                    : h('div', { className: 'rg-selector-list' },
                        providerChoices.map(id => h(Chip, {
                          key: id,
                          checked: selectedProviders.has(id),
                          label: nameOf(id),
                          detail: nameOf(id) === id ? undefined : id,
                          meta: catalog.some(group => group.id === id)
                            ? t('modelsCount').replace('{n}', String(modelsByGroup.get(id)?.length ?? 0)) : t('modelsUnavailable'),
                          title: id,
                          onClick: () => toggleProvider(id),
                        })),
                      ),
                ),
                h('div', { className: 'rg-selector', role: 'group', 'aria-label': t('aggregateModels') },
                  h('div', { style: styles.between },
                    h('div', { style: styles.cardHead }, h('span', { style: styles.switchLabel }, t('aggregateModels')),
                      h('span', { style: styles.hint }, countSelection(selectedModels.size, modelChoices.length))),
                    h('div', { style: styles.row },
                      h('button', {
                        type: 'button',
                        style: styles.linkButton,
                        onClick: selectAllModels,
                        disabled: visibleModels.length === 0,
                      }, t(query ? 'selectVisible' : 'selectAll')),
                      h('button', {
                        type: 'button',
                        style: styles.linkButton,
                        onClick: clearVisibleModels,
                        disabled: visibleModels.length === 0,
                      }, t(query ? 'clearVisible' : 'clearAll')),
                    ),
                  ),
                  h('input', {
                    type: 'search',
                    value: modelQuery,
                    placeholder: t('searchModels'),
                    'aria-label': t('searchModels'),
                    onChange: event => setModelQuery(event.target.value),
                    style: { ...styles.input, width: '100%' },
                  }),
                  visibleModels.length === 0
                    ? h('div', { className: 'rg-empty', role: 'status' },
                        h('span', null, query ? t('noSearchResults').replace('{query}', modelQuery) : t('noModels')),
                        query ? h('button', { type: 'button', style: styles.action, onClick: () => setModelQuery('') }, t('clearSearch')) : null)
                    : h('div', { style: styles.modelBox },
                        visibleModels.map(modelId => {
                          const offeredBy = [...selectedProviders]
                            .filter(provider => (modelsByGroup.get(provider) ?? []).includes(modelId)).length
                          return h(Chip, {
                            key: modelId,
                            checked: selectedModels.has(modelId),
                            label: modelId,
                            meta: offeredBy > 0 ? t('availableRelays').replace('{n}', String(offeredBy)) : t('modelsUnavailable'),
                            title: modelId,
                            onClick: () => toggleModel(modelId),
                          })
                        }),
                      ),
                ),
              ),
                h('div', { style: styles.row },
                  h('button', {
                    type: 'button',
                    style: styles.action,
                    onClick: () => { void resetSelection() },
                  }, t('resetAll')),
                ),
              ),
        ),

        h(Card, {
          id: 'rg-retry', icon: 'retry',
          title: t('retryTitle'),
          hint: t('retryHint'),
        },
          h('div', { className: 'rg-banner' }, t('recoveryFlow')),
          h('div', { className: 'rg-recovery' },
          h('h4', null, t('retryPolicy')),
          h(SwitchRow, {
            label: t('retryEnabled'),
            checked: retryEnabled === true,
            onChange: value => { void write([{ op: 'set', path: ['retryEnabled'], value }]) },
          }),
          h('div', { style: styles.grid },
            h('label', { style: styles.label },
              h('span', { style: styles.fieldLabel }, t('minGap')),
              h(NumberField, {
                value: secondsOf(retryMin),
                max: 1800,
                suffix: t('seconds'),
                ariaLabel: t('minGap'),
                onCommit: value => write([{ op: 'set', path: ['retryMinDelayMs'], value: value === undefined ? 50000 : msOf(value) }], t('minGap')),
              }),
            ),
            h('label', { style: styles.label },
              h('span', { style: styles.fieldLabel }, t('maxGap')),
              h(NumberField, {
                value: secondsOf(retryMax),
                max: 1800,
                suffix: t('seconds'),
                ariaLabel: t('maxGap'),
                onCommit: value => write([{ op: 'set', path: ['retryMaxDelayMs'], value: value === undefined ? 80000 : msOf(value) }], t('maxGap')),
              }),
            ),
            h('label', { style: styles.label },
              h('span', { style: styles.fieldLabel }, t('maxRetries')),
              h(NumberField, {
                value: retryAttempts,
                max: 10000,
                ariaLabel: t('maxRetries'),
                onCommit: value => write([{ op: 'set', path: ['retryMaxAttempts'], value: value ?? 0 }], t('maxRetries')),
              }),
              h('span', { style: styles.hint }, t('zeroUnlimited')),
            ),
          ),
          h('hr', { style: styles.divider }),
          h(SwitchRow, {
            label: t('retryAllCodes'),
            hint: t('retryAllHint'),
            checked: retryAllCodes === true,
            onChange: value => { void write([{ op: 'set', path: ['retryAllCodes'], value }]) },
          }),
          h('p', { style: styles.hint }, t('sharedDelay')),
          ),
          h('div', { className: 'rg-recovery' },
          h('h4', null, t('continuePolicy')),
          h(SwitchRow, {
            label: t('continueEnabled'),
            checked: continueEnabled === true,
            onChange: value => { void write([{ op: 'set', path: ['continueEnabled'], value }]) },
          }),
          h('label', { style: { ...styles.label, maxWidth: 220 } },
            h('span', { style: styles.fieldLabel }, t('continueMax')),
            h(NumberField, {
              value: continueAttempts,
              max: 10000,
              ariaLabel: t('continueMax'),
              onCommit: value => write([{ op: 'set', path: ['continueMaxAttempts'], value: value ?? 0 }], t('continueMax')),
            }),
            h('span', { style: styles.hint }, t('zeroUnlimited')),
          ),
          ),
        ),

        h(Card, { icon: 'pool', title: t('poolTitle'), hint: t('poolHint') },
          h('div', { style: styles.chips },
            ['relay_guard_run', 'relay_guard_status', 'relay_guard_models', 'relay_guard_task'].map(name => (
              h('code', { key: name, style: styles.tool }, name)
            )),
          ),
        ),
        ),
      )
    }

    /** Compact block injected under each relay provider card on Models. */
    function ProviderLimit(props) {
      const { provider, config, ctx, t } = props
      const limitsText = useField(config, LIMITS_FIELD)
      const stepLimitsText = useField(config, 'stepLimitsJson')
      const { write, pending, note } = useWriter(ctx, config)
      const providerId = provider?.provider
      if (typeof providerId !== 'string' || providerId === '') return null
      const limits = parseLimits(limitsText)
      const stepLimits = parseNumbers(stepLimitsText, 100000)
      const commitLimit = async (value) => {
        const next = { ...limits }
        if (value === undefined || value <= 0) delete next[providerId]
        else next[providerId] = value
        return write([{ op: 'set', path: [LIMITS_FIELD], value: serializeLimits(next) }], `${t('limit')} ${providerId}`)
      }
      const commitSteps = async (value) => {
        const next = { ...stepLimits }
        if (value === undefined || value <= 0) delete next[providerId]
        else next[providerId] = value
        return write([{ op: 'set', path: ['stepLimitsJson'], value: serializeNumbers(next, 100000) }], `${t('stepLimit')} ${providerId}`)
      }
      return h('div', { className: 'rg-ui', style: styles.injected },
        h('style', null, uiCSS),
        h('div', { style: styles.injectedHead },
          h('span', { style: styles.injectedTitle },
            h(ShieldIcon, { size: 14 }),
            h('span', {}, t('injectedTitle')),
          ),
          h(Note, { note, t }),
        ),
        h('fieldset', { disabled: pending, 'aria-busy': pending, className: 'rg-config-fields', style: styles.injectedGrid },
          h('div', { style: styles.injectedField },
            h('span', { style: styles.fieldLabel }, t('limit')),
            h('div', { style: styles.inlineField },
              h(NumberField, {
                value: limits[providerId] ?? undefined,
                max: 64,
                placeholder: t('unlimited'),
                ariaLabel: `${t('limit')} ${providerId}`,
                onCommit: value => commitLimit(value),
              }),
              h('span', { style: styles.hint }, limits[providerId]
                ? t('limitValue').replace('{n}', String(limits[providerId]))
                : t('unlimited')),
            ),
          ),
          h('div', { style: styles.injectedField },
            h('span', { style: styles.fieldLabel }, t('stepLimit')),
            h('div', { style: styles.inlineField },
              h(NumberField, {
                value: stepLimits[providerId] ?? undefined,
                max: 100000,
                placeholder: t('off'),
                ariaLabel: `${t('stepLimit')} ${providerId}`,
                onCommit: value => commitSteps(value),
              }),
              h('span', { style: styles.hint }, stepLimits[providerId]
                ? t('stepValue').replace('{n}', String(stepLimits[providerId]))
                : t('off')),
            ),
          ),
        ),
      )
    }

    function useCompactionStatus(ctx, sessionId) {
      const [result, setResult] = React.useState({ value: null, error: null })
      React.useEffect(() => {
        const controller = new AbortController()
        let retryTimer
        let cursor = {}
        let failures = 0
        setResult({ value: null, error: null })
        async function follow() {
          while (!controller.signal.aborted) {
            try {
              const response = await ctx.connection.rpc.call('/api', 'relay-guard-compaction',
                { sessionId, ...cursor }, AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]))
              if (controller.signal.aborted) return
              if (!response.ok) throw response.error
              if (response.value !== null) {
                const next = response.value
                if (next.sessionId !== sessionId || !Number.isSafeInteger(next.revision)) throw new Error('Invalid status')
                cursor = { after: next.revision, createdAt: next.createdAt }
                setResult({ value: next, error: null })
              } else setResult(previous => ({ ...previous, error: null }))
              failures = 0
            } catch (error) {
              if (controller.signal.aborted) return
              if (error?.code === 'session') cursor = {}
              setResult(previous => ({ ...previous, error: error?.code ?? 'read-error' }))
              retryTimer = setTimeout(follow, Math.min(15000, 1000 * 2 ** failures++))
              return
            }
          }
          return
        }
        void follow()
        return () => { controller.abort(); clearTimeout(retryTimer) }
      }, [ctx, sessionId])
      return result
    }

    const monitorCSS = `
      .rg-monitor{display:inline-flex;flex:none}
      .rg-monitor-trigger{display:inline-flex;align-items:center;gap:6px;flex:none;padding:1px 8px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;font-weight:400;line-height:20px;white-space:nowrap;cursor:pointer}
      .rg-monitor-trigger:hover,.rg-monitor-trigger[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
      .rg-monitor-trigger:focus-visible,.rg-monitor-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
      .rg-monitor-ring{display:block;flex:none;fill:none;stroke-width:2}
      .rg-monitor-percent{font-variant-numeric:tabular-nums}
      .rg-monitor-track{stroke:var(--dsw-alias-border-l3)}
      .rg-monitor-fill{stroke:currentColor;stroke-linecap:round}
      .rg-monitor-trigger[data-tone=error] .rg-monitor-fill{stroke:var(--dsw-alias-state-error-primary)}
      .rg-monitor-trigger[data-tone=busy] .rg-monitor-fill{stroke:var(--dsw-alias-brand-primary)}
      .rg-monitor-panel{position:fixed;z-index:1100;box-sizing:border-box;bottom:40px;right:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);box-shadow:0 8px 28px var(--dsw-alias-bg-mask-drop);font-size:12px;color:var(--dsw-alias-label-secondary);max-height:min(560px,calc(100dvh - 24px));overflow:auto;overscroll-behavior:contain;height:fit-content;min-height:0;margin:0}
      .rg-monitor-panel:focus{outline:none}
      .rg-monitor-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;color:var(--dsw-alias-label-primary)}
      .rg-monitor-head strong{font-size:13px;font-weight:500}
      .rg-monitor-close{border:0;background:transparent;color:var(--dsw-alias-label-tertiary);padding:0 4px;font:inherit;font-size:18px;line-height:20px;cursor:pointer;border-radius:4px}
      .rg-monitor-reading{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;font-variant-numeric:tabular-nums}
      .rg-monitor-reading strong{font-size:20px;font-weight:500;color:var(--dsw-alias-label-primary)}
      .rg-monitor-panel dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:4px 12px;margin:0;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}
      .rg-monitor-panel dt,.rg-monitor-panel dd{margin:0;overflow-wrap:anywhere;min-width:0}
      .rg-monitor-panel dd{text-align:right;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
      .rg-monitor-panel .rg-warning{color:var(--dsw-alias-state-error-primary)}
      .rg-monitor-trigger[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
      .rg-monitor-trigger[data-tone=busy]{color:var(--dsw-alias-brand-primary)}
      .rg-monitor-trigger[data-tone=due]{color:var(--dsw-alias-state-business-primary)}
      .rg-monitor-panel{width:min(344px,calc(100vw - 24px));padding:16px;border-radius:14px;line-height:20px;scrollbar-gutter:stable}
      .rg-monitor-head{margin-bottom:16px}.rg-monitor-head strong{font-weight:600}
      .rg-monitor-close{display:grid;place-items:center;min-width:28px;min-height:28px}
      .rg-monitor-reading{margin-bottom:6px}.rg-monitor-reading strong{font-size:28px;line-height:34px;font-weight:600}
      .rg-monitor-bar{height:5px;margin:10px 0 12px;overflow:hidden;border-radius:999px;background:var(--dsw-alias-bg-layer-3)}
      .rg-monitor-bar span{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-brand-primary);transition:width 160ms ease}
      .rg-monitor-state{display:flex;gap:6px;align-items:center;margin-bottom:14px;color:var(--dsw-alias-label-primary)}
      .rg-monitor-state:before{content:'';width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary);flex:none}
      .rg-monitor-state[data-tone=error]:before{background:var(--dsw-alias-state-error-primary)}
      .rg-monitor-state[data-tone=busy]:before,.rg-monitor-state[data-tone=due]:before{background:var(--dsw-alias-brand-primary)}
      .rg-monitor-state[data-tone=idle]:before{background:var(--dsw-alias-state-idle-primary)}
      .rg-monitor-panel h4{margin:16px 0 8px;color:var(--dsw-alias-label-primary);font-size:12px;font-weight:600}
      .rg-monitor-panel dl{gap:8px 12px;padding-top:0;border:0}
      .rg-monitor-details{margin-top:16px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}
      .rg-monitor-details summary{cursor:pointer;color:var(--dsw-alias-label-primary);border-radius:4px}
      .rg-monitor-details summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px}
      .rg-monitor-message{padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);overflow-wrap:anywhere}
      @media(pointer:coarse){.rg-monitor-close{min-width:44px;min-height:44px}.rg-monitor-details summary{min-height:44px;align-content:center}}
      @media(prefers-reduced-motion:reduce){.rg-monitor-bar span{transition:none}}
    `

    function useMonitorWindow(sessionId) {
      const [open, setOpen] = React.useState(false)
      const triggerRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const [panelStyle, setPanelStyle] = React.useState({})
      const anchorName = `--rg-monitor-${React.useId().replace(/[^\w-]/g, '')}`
      const close = (restoreFocus = false) => {
        setOpen(false)
        if (restoreFocus) triggerRef.current?.focus()
      }
      React.useEffect(() => { setOpen(false) }, [sessionId])
      React.useLayoutEffect(() => {
        if (!open) return
        const doc = triggerRef.current?.ownerDocument
        if (!doc) return
        const view = doc.defaultView
        const position = () => {
          const rect = triggerRef.current?.getBoundingClientRect()
          if (!rect || !view) return
          const width = Math.min(344, view.innerWidth - 24)
          setPanelStyle({ left: Math.max(12, Math.min(rect.left, view.innerWidth - width - 12)), right: 'auto', top: 'auto',
            bottom: Math.max(12, view.innerHeight - rect.top + 8), maxHeight: Math.min(560, Math.max(0, rect.top - 20)), width })
        }
        const dismiss = event => {
          if (!triggerRef.current?.contains(event.target) && !panelRef.current?.contains(event.target)) close()
        }
        const loseWindowFocus = () => close()
        doc.addEventListener('pointerdown', dismiss, true)
        doc.addEventListener('focusin', dismiss, true)
        view?.addEventListener('blur', loseWindowFocus)
        position()
        view?.addEventListener('resize', position)
        doc.addEventListener('scroll', position, true)
        panelRef.current?.focus({ preventScroll: true })
        return () => {
          doc.removeEventListener('pointerdown', dismiss, true)
          doc.removeEventListener('focusin', dismiss, true)
          view?.removeEventListener('blur', loseWindowFocus)
          doc.removeEventListener('scroll', position, true)
          view?.removeEventListener('resize', position)
        }
      }, [open])
      return { open, setOpen, triggerRef, panelRef, anchorName, panelStyle, close }
    }

    function CompactionMonitor(props) {
      const { ctx, t, sessionId } = props
      const Portal = props.useDocumentPortal()
      const popup = useMonitorWindow(sessionId)
      // The projection is pushed by DSH; the status feed adds live configuration
      // and plugin-attributed outcomes that are not part of the session log.
      const projection = props.useProjection('dshRelayGuardSteps')
      const feed = useCompactionStatus(ctx, sessionId)
      const status = feed.value
      const data = status ? { ...status, ...projection } : null
      const error = feed.error
      const enabled = status?.compactionEnabled && status.effectiveThreshold > 0
      const limit = status?.effectiveThreshold ?? 0
      const since = data?.stepsSinceCompaction ?? 0
      const busy = data?.activeCompaction || status?.activeCompaction
      let label = !status ? t('monitorLoading') : !enabled ? t('monitorOff')
        : !status.engineAvailable ? t('monitorMissing') : busy ? t('monitorBusy')
          : status.lastOutcome === 'failed' ? t('monitorFailed')
            : since >= limit ? t('monitorDue') : t('monitorActive')
      if (error) label = t(error === 'session' ? 'monitorUnavailable' : 'monitorDisconnected')
      const text = (key, n) => t(key).replace('{n}', String(n))
      const outcome = { compacted: 'outcomeCompacted', failed: 'outcomeFailed',
        'no-safe-range': 'outcomeRange', 'no-replacement': 'outcomeUnchanged',
        'already-running': 'outcomeRunning', 'engine-unavailable': 'monitorMissing' }
      const row = (key, value) => h(React.Fragment, { key }, h('dt', null, t(key)), h('dd', null, value))
      const own = status?.metrics ?? {}
      const attributed = data?.lastCompactionSeq !== null && data?.lastCompactionSeq === own.lastOwnCheckpoint
      const percent = enabled && data ? Math.min(100, Math.max(0, Math.round(since / limit * 100))) : null
      const reading = percent === null ? '—' : `${percent}%`
      const tone = error || status?.lastError || (enabled && !status?.engineAvailable) ? 'error'
        : busy ? 'busy' : !enabled ? 'idle' : since >= limit ? 'due' : 'normal'
      const accessible = `${t('monitor')} · ${label} · ${t('monitorProgress')} ${reading}`
      const circumference = 2 * Math.PI * 5.5
      return h('span', { className: 'rg-monitor', 'data-testid': 'relay-compaction-monitor' },
        h('style', null, monitorCSS),
        h('button', { type: 'button', ref: popup.triggerRef, className: 'rg-monitor-trigger',
          'data-tone': tone,
          'aria-label': accessible, title: accessible, 'aria-haspopup': 'dialog', 'aria-expanded': popup.open,
          'aria-controls': popup.open ? popup.anchorName.slice(2) : undefined,
          onClick: () => popup.setOpen(!popup.open) },
          h('span', null, t('monitor')),
          h('svg', { className: 'rg-monitor-ring', viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': true },
            h('circle', { className: 'rg-monitor-track', cx: 7, cy: 7, r: 5.5 }),
            h('circle', { className: 'rg-monitor-fill', cx: 7, cy: 7, r: 5.5, transform: 'rotate(-90 7 7)',
              strokeDasharray: `${circumference * (percent ?? 0) / 100} ${circumference}` })),
          h('span', { className: 'rg-monitor-percent', 'aria-hidden': true }, reading)),
        popup.open ? h(Portal, { onKeyDown: event => { if (event.key === 'Escape') popup.close(true) } },
          h('section', { ref: popup.panelRef, id: popup.anchorName.slice(2), className: 'rg-monitor-panel', tabIndex: -1,
            role: 'dialog', 'aria-label': t('monitor'), style: popup.panelStyle,
            onBlur: event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)
              && !popup.triggerRef.current?.contains(event.relatedTarget)) popup.close() } },
          h('div', { className: 'rg-monitor-head' }, h('strong', null, t('monitor')),
            h('button', { type: 'button', className: 'rg-monitor-close', 'aria-label': t('monitorClose'),
              onClick: () => popup.close(true) }, '×')),
          h('div', { className: 'rg-monitor-reading' }, h('span', null, t('monitorProgress')), h('strong', null, reading)),
          h('div', { className: 'rg-monitor-bar', role: percent === null ? undefined : 'progressbar',
            'aria-label': t('monitorProgress'), 'aria-valuemin': percent === null ? undefined : 0,
            'aria-valuemax': percent === null ? undefined : 100, 'aria-valuenow': percent ?? undefined },
            h('span', { style: { width: `${percent ?? 0}%` } })),
          h('div', { className: 'rg-monitor-state', 'data-tone': tone, role: 'status' }, label),
          data ? h(React.Fragment, null, h('dl', null,
          row('monitorState', label),
          row('monitorInterval', enabled ? `${since} / ${limit}` : t('monitorOff')),
          row('monitorNext', enabled ? since >= limit ? t('monitorWaiting') : text('monitorRemaining', limit - since) : t('monitorOff'))),
          h('h4', null, t('monitorStats')),
          h('dl', null, row('monitorTotal', data.completedSteps), row('monitorTurn', data.turnSteps), row('monitorEnded', data.endedTurns)),
          h('h4', null, t('monitorAttribution')),
          h('dl', null, row('monitorAttempts', own.attempts ?? 0), row('monitorSuccess', own.succeeded ?? 0),
          row('monitorOutcome', t(outcome[status.lastOutcome] ?? 'outcomeWaiting'))),
          h('details', { className: 'rg-monitor-details' }, h('summary', null, t('monitorDetails')),
          h('h4', null, t('monitorDiagnostics')),
          h('dl', null,
          row('monitorBackend', status.engineAvailable ? t('monitorAvailable') : t('monitorMissing')),
          status.fallbackModel?.provider && status.fallbackModel?.model
            ? row('monitorFallback', `${status.fallbackModel.provider} / ${status.fallbackModel.model}`) : null,
          typeof status.lastCompactionUsedFallback === 'boolean'
            ? row('monitorUsedFallback', t(status.lastCompactionUsedFallback ? 'yes' : 'no')) : null,
          row('monitorCheckpoints', data.checkpoints), row('monitorCheckpoint', data.lastCompactionSeq ?? '—'),
          row('monitorSource', data.lastCompactionSeq === null ? '—' : t(attributed ? 'monitorOurs' : 'monitorUnknown')),
          own.trackingSince ? row('monitorTracking', new Date(own.trackingSince).toLocaleString()) : null,
          status.lastError ? row('monitorError', status.lastError) : null,
          own.storageError ? row('monitorStorage', '⚠') : null)),
          status.lastError ? h('p', { className: 'rg-monitor-message rg-warning', role: 'alert' }, status.lastError) : null,
          ) : h('p', { className: 'rg-monitor-message' }, label))) : null)
    }

    return {
      inject: ['slots', 'locale', 'connection', 'remote', 'remote.settings', 'remote.models'],
      apply(ctx, config) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'relay-guard: dictionaries')

        const injected = () => ({
          config,
          ctx,
          t: ctx.locale.bind(NS),
        })

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'relay-guard',
          order: 15,
          locale: NS,
          label: () => ctx.locale.bind(NS)('nav'),
          inject: injected,
        }, RelayGuardSection))

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'relay-guard-compaction', order: 3,
          inject: injected,
        }, CompactionMonitor))

        for (const key of ['llm-pi-ai', 'pi-ai', 'llm-pi-ai-local']) {
          ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
            name: 'settings.models.provider-card',
            key,
            order: 20,
            inject: injected,
          }, ProviderLimit))
        }
      },
    }
  },
})
