import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

function renderMonitor(status, error = null, open = false, steps = 0) {
  let declaration
  const components = new Map()
  const dictionaries = new Map()
  const hooks = { ...React,
    useEffect() {},
    useLayoutEffect() {},
    useRef: () => ({ current: null }),
    useId: () => 'monitor-test',
    useState: initial => [typeof initial === 'boolean' ? open
      : initial?.value === null && 'error' in initial ? { value: status, error } : initial, () => {}],
  }
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { declaration = value } } },
    AbortController, AbortSignal, setTimeout, clearTimeout })
  const plugin = declaration.factory(name => { assert.equal(name, 'react'); return hooks })
  const ctx = {
    effect: fn => fn(),
    locale: { register(_namespace, value) { dictionaries.set('zh', value.zh) },
      bind: () => key => dictionaries.get('zh')[key] },
    slots: { inject(_key, fn) { fn() }, register(spec, component) { components.set(spec.id ?? spec.key, { spec, component }) } },
  }
  plugin.apply(ctx, {})
  const { spec, component } = components.get('relay-guard-compaction')
  const element = React.createElement(component, { ...spec.inject(), sessionId: 'test-session',
    useDocumentPortal: () => ({ children }) => children,
    useProjection: () => status ? { completedSteps: 180, stepsSinceCompaction: steps, turns: 10,
      endedTurns: 9, turnSteps: 49, checkpoints: 2, lastCompactionSeq: 1200, activeCompaction: false } : undefined })
  return renderToStaticMarkup(element)
}

const status = { compactionEnabled: true, effectiveThreshold: 80, engineAvailable: true,
  activeCompaction: false, lastOutcome: 'compacted', lastError: null,
  metrics: { attempts: 1, succeeded: 1, lastOwnCheckpoint: 1200, trackingSince: 1, storageError: null } }

test('composer entry shows visible percentage beside its native-size ring; details live in a separate dialog', () => {
  const collapsed = renderMonitor(status, null, false, 40)
  assert.match(collapsed, /aria-expanded="false"/)
  assert.match(collapsed, /width="14" height="14"/)
  assert.match(collapsed, /步数间隔已用 50%/)
  assert.match(collapsed, /<span class="rg-monitor-percent" aria-hidden="true">50%<\/span>/)
  assert.ok(!collapsed.includes('role="dialog"'))
  assert.ok(!collapsed.includes('本插件触发次数'))
  assert.ok(!collapsed.includes('<details'))
  const markup = renderMonitor(status, null, true)
  for (const text of ['监测中', '0 / 80', '本插件触发次数', '中转站守护', '1200', 'role="dialog"']) {
    assert.ok(markup.includes(text), text)
  }
  assert.match(renderMonitor(status, null, false, 100), /步数间隔已用 100%/)
  assert.match(renderMonitor({ ...status, compactionEnabled: false }), /rg-monitor-percent" aria-hidden="true">—<\/span>/)
})

test('disconnection and unavailable engine are visible instead of implying healthy monitoring', () => {
  assert.ok(renderMonitor(status, 'read-error').includes('连接中断'))
  assert.ok(renderMonitor({ ...status, engineAvailable: false }).includes('后端不可用'))
  assert.ok(renderMonitor({ ...status, metrics: { ...status.metrics, lastOwnCheckpoint: 99 } }, null, true).includes('其他来源 / 未归因'))
})

test('monitor safely displays optional fallback configuration and attribution from newer hosts', () => {
  const markup = renderMonitor({ ...status, fallbackModel: { provider: 'backup-relay', model: 'summary-model' },
    lastCompactionUsedFallback: true }, null, true)
  assert.match(markup, /备用压缩模型<\/dt><dd>backup-relay \/ summary-model<\/dd>/)
  assert.match(markup, /最近尝试使用备用模型<\/dt><dd>是<\/dd>/)
  assert.match(renderMonitor({ ...status, fallbackModel: null, lastCompactionUsedFallback: false }, null, true),
    /最近尝试使用备用模型<\/dt><dd>否<\/dd>/)
  const legacy = renderMonitor(status, null, true)
  assert.ok(!legacy.includes('最近尝试使用备用模型'))
  assert.ok(!legacy.includes('备用压缩模型'))
})

function renderSettings({ fields = {}, catalog, language = 'zh', query = '', mutateResult = { ok: true } } = {}) {
  let declaration
  let selection
  const buttons = []
  const inputs = []
  const fieldsets = []
  const numberFields = []
  const mutations = []
  const updates = []
  const components = new Map()
  const dictionaries = new Map()
  let stateIndex = 0
  const hooks = { ...React,
    createElement(type, props, ...children) {
      if (type === 'select') selection = props
      if (type === 'button') buttons.push({ props, children })
      if (type === 'input') inputs.push(props)
      if (type === 'fieldset') fieldsets.push(props)
      if (type?.name === 'NumberField') numberFields.push(props)
      return React.createElement(type, props, ...children)
    },
    useCallback: callback => callback,
    useEffect() {},
    useSyncExternalStore(subscribe, snapshot) {
      subscribe(() => { if (snapshot()?.note) updates.push(snapshot().note) })
      return snapshot()
    },
    useState: initial => [stateIndex++ === 0 ? query : initial?.status === 'loading' && Array.isArray(initial.groups)
      ? catalog ?? { status: 'ready', groups: [], failures: [] } : initial, value => updates.push(value)],
  }
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { declaration = value } } },
    AbortController, AbortSignal, setTimeout, clearTimeout })
  const plugin = declaration.factory(name => { assert.equal(name, 'react'); return hooks })
  const config = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { getSnapshot: () => value }]))
  const ctx = {
    effect: fn => fn(),
    locale: { register(_namespace, value) { dictionaries.set(language, value[language]) },
      bind: () => key => dictionaries.get(language)[key] },
    slots: { inject(_key, fn) { fn() }, register(spec, component) { components.set(spec.id ?? spec.key, { spec, component }) } },
    remote: { settings: {
      describe: async () => ({ namespaces: [{ ns: 'include:relay-guard', schema: { limitsJson: {} } }] }),
      async mutate(...args) { mutations.push(JSON.parse(JSON.stringify(args))); return typeof mutateResult === 'function' ? mutateResult(...args) : mutateResult },
    } },
  }
  plugin.apply(ctx, config)
  const { spec, component } = components.get('relay-guard')
  let markup
  const rerender = (patch = {}, nextCatalog = catalog) => {
    for (const [key, value] of Object.entries(patch)) config[key] = { getSnapshot: () => value }
    catalog = nextCatalog
    stateIndex = 0
    buttons.length = 0
    inputs.length = 0
    fieldsets.length = 0
    numberFields.length = 0
    markup = renderToStaticMarkup(React.createElement(component, spec.inject()))
    return result
  }
  const result = { get markup() { return markup }, get selection() { return selection }, mutations, updates, buttons, inputs, fieldsets, numberFields, rerender }
  return rerender()
}

const catalog = { status: 'ready', failures: [], groups: [
  { id: 'relay-a', name: 'Relay A', models: [{ id: 'shared', name: 'Shared model' }, { id: 'compact' }] },
  { id: 'relay-b', name: 'Relay B', models: [{ id: 'shared' }] },
] }

function renderProviderLimit({ configured, fields = {}, language = 'zh' }) {
  let declaration
  const components = new Map()
  const dictionaries = new Map()
  const numberFields = []
  const fieldsets = []
  const mutations = []
  const hooks = { ...React,
    createElement(type, props, ...children) {
      if (type?.name === 'NumberField') numberFields.push(props)
      if (type === 'fieldset') fieldsets.push(props)
      return React.createElement(type, props, ...children)
    },
    useCallback: callback => callback,
    useEffect() {},
    useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
  }
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { declaration = value } } },
    AbortController, AbortSignal, setTimeout, clearTimeout })
  const plugin = declaration.factory(name => { assert.equal(name, 'react'); return hooks })
  const config = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { getSnapshot: () => value }]))
  const ctx = {
    effect: fn => fn(),
    locale: { register(_namespace, value) { dictionaries.set(language, value[language]) },
      bind: () => key => dictionaries.get(language)[key] },
    slots: { inject(_key, fn) { fn() }, register(spec, component) { components.set(spec.key ?? spec.id, component) } },
    remote: { settings: {
      describe: async () => ({ namespaces: [{ ns: 'include:relay-guard', schema: { limitsJson: {} } }] }),
      async mutate(...args) { mutations.push(JSON.parse(JSON.stringify(args))); return { ok: true } },
    } },
  }
  plugin.apply(ctx, config)
  const Component = components.get('pi-ai')
  const markup = renderToStaticMarkup(React.createElement(Component, {
    provider: { provider: 'relay-new' }, configured, config, ctx,
    t: key => dictionaries.get(language)[key],
  }))
  return { markup, numberFields, fieldsets, mutations }
}

test('model-card limits stay inert on provider drafts and become editable once configured', async () => {
  const draft = renderProviderLimit({ configured: false })
  assert.equal(draft.fieldsets[0].disabled, true)
  assert.match(draft.markup, /先保存此供应商，再设置中转站限额。/)
  assert.match(draft.markup, />不限</)
  assert.match(draft.markup, />关闭</)
  assert.ok(!draft.markup.includes('placeholder='))
  await draft.numberFields[0].onCommit(4)
  await draft.numberFields[1].onCommit(20)
  assert.deepEqual(draft.mutations, [])

  const saved = renderProviderLimit({ configured: true })
  assert.equal(saved.fieldsets[0].disabled, false)
  await saved.numberFields[0].onCommit(4)
  assert.equal(saved.mutations.length, 1)
  assert.deepEqual(saved.mutations[0][1], [
    { op: 'set', path: ['limitsJson'], value: '{"relay-new":4}' },
  ])

  const savedSteps = renderProviderLimit({ configured: true })
  await savedSteps.numberFields[1].onCommit(20)
  assert.deepEqual(savedSteps.mutations[0][1], [
    { op: 'set', path: ['stepLimitsJson'], value: '{"relay-new":20}' },
  ])
})

test('model-card numeric values do not repeat as placeholders or status captions', () => {
  const { markup } = renderProviderLimit({ configured: true,
    fields: { limitsJson: '{"relay-new":4}', stepLimitsJson: '{"relay-new":20}' } })
  assert.ok(!markup.includes('placeholder='))
  assert.ok(!markup.includes('上限 4'))
  assert.ok(!markup.includes('每 20 步'))
  assert.match(markup, /value="4"/)
  assert.match(markup, /value="20"/)
})

test('settings numeric fields show empty-state guidance once and omit redundant value captions', () => {
  const empty = renderSettings({ catalog })
  const emptyConcurrency = empty.numberFields.find(field => field.ariaLabel === '并发上限 relay-a')
  const emptySteps = empty.numberFields.find(field => field.ariaLabel === '每 N 步压缩 relay-a')
  assert.equal(emptyConcurrency.placeholder, undefined)
  assert.equal(emptySteps.placeholder, undefined)
  assert.match(empty.markup, />不限</)
  assert.match(empty.markup, />关闭</)

  const configured = renderSettings({ catalog, fields: {
    limitsJson: '{"relay-a":4}', stepLimitsJson: '{"relay-a":20}',
  } })
  assert.ok(!configured.markup.includes('上限 4'))
  assert.ok(!configured.markup.includes('每 20 步'))
  assert.ok(!configured.markup.includes('placeholder="不限"'))
  assert.ok(!configured.markup.includes('placeholder="关闭"'))
})

test('fallback settings show provider-grouped model pairs without selecting or saving a default', () => {
  const { markup, selection, mutations } = renderSettings({ catalog })
  assert.match(markup, /备用压缩模型/)
  assert.match(markup, /<option value="" selected="">未启用<\/option>/)
  assert.match(markup, /<optgroup label="Relay A">/)
  assert.match(markup, /<optgroup label="Relay B">/)
  assert.match(markup, /value="\[&quot;relay-a&quot;,&quot;shared&quot;\]"/)
  assert.match(markup, /value="\[&quot;relay-b&quot;,&quot;shared&quot;\]"/)
  assert.equal(selection.value, '')
  assert.deepEqual(mutations, [])
  const configured = renderSettings({ catalog, fields: {
    compactionFallbackProvider: 'relay-a', compactionFallbackModel: 'shared',
  } })
  assert.equal(configured.selection.value, JSON.stringify(['relay-a', 'shared']))
  assert.match(configured.markup, /selected="">Shared model \(shared\)<\/option>/)
  assert.ok(!configured.markup.includes('原选择已保留'))
  assert.deepEqual(configured.mutations, [])
})

test('fallback selection and disabling save both volatile string fields in one mutation', async () => {
  const settings = renderSettings({ catalog })
  const { mutations } = settings
  await settings.selection.onChange({ target: { value: JSON.stringify(['relay-b', 'shared']) } })
  assert.equal(mutations.length, 1)
  assert.equal(mutations[0][0], 'include:relay-guard')
  assert.deepEqual(mutations[0][1], [
    { op: 'set', path: ['compactionFallbackProvider'], value: 'relay-b' },
    { op: 'set', path: ['compactionFallbackModel'], value: 'shared' },
  ])
  settings.rerender({ compactionFallbackProvider: 'relay-b', compactionFallbackModel: 'shared' })
  await settings.selection.onChange({ target: { value: '' } })
  assert.equal(mutations.length, 2)
  assert.deepEqual(mutations[1][1], [
    { op: 'set', path: ['compactionFallbackProvider'], value: '' },
    { op: 'set', path: ['compactionFallbackModel'], value: '' },
  ])
})

test('fallback settings preserve missing and partially configured pairs without changing configuration', () => {
  for (const model of ['removed-model', '']) {
    const { markup, selection, mutations } = renderSettings({ catalog, fields: {
      compactionFallbackProvider: 'removed-relay', compactionFallbackModel: model,
    } })
    assert.equal(selection.value, JSON.stringify(['removed-relay', model]))
    assert.match(markup, /selected="">removed-relay \/ .*当前未列出/)
    assert.match(markup, /原选择已保留/)
    assert.deepEqual(mutations, [])
  }
})

test('fallback settings expose catalog loading and retry errors, and report rejected saves', async () => {
  assert.match(renderSettings({ catalog: { status: 'loading', groups: [], failures: [] } }).markup,
    /role="status">正在加载模型…/)
  const failed = renderSettings({ catalog: { status: 'error', groups: [], failures: [], error: 'offline' } })
  assert.match(failed.markup, /role="alert">读取供应商模型列表失败: offline/)
  failed.buttons.findLast(button => button.children.includes('重试')).props.onClick()
  assert.equal(failed.updates.at(-1)(2), 3)
  assert.deepEqual(failed.mutations, [])
  const rejected = renderSettings({ catalog, mutateResult: { ok: false, error: { message: 'read only' } } })
  await rejected.selection.onChange({ target: { value: JSON.stringify(['relay-a', 'compact']) } })
  assert.ok(rejected.updates.some(value => value?.kind === 'error' && value.text === 'read only'))
  assert.equal(rejected.updates.at(-1).kind, 'error')
  const english = renderSettings({ catalog, language: 'en' }).markup
  assert.match(english, /Fallback compaction model/)
  assert.match(english, /Not enabled/)
})

test('settings expose labeled sections, responsive provider columns and independent recovery groups in both locales', () => {
  for (const language of ['zh', 'en']) {
    const { markup, inputs, buttons } = renderSettings({ catalog, language })
    for (const id of ['limits', 'fallback', 'aggregate', 'retry']) {
      assert.ok(markup.includes(`id="rg-${id}"`))
    }
    assert.ok(!markup.includes('class="rg-nav"'))
    assert.ok(!markup.includes('class="rg-section-icon"'))
    assert.match(markup, /class="rg-limit-row"/)
    assert.match(markup, /@container rg-settings \(max-width:720px\)/)
    assert.match(markup, /@media\(prefers-reduced-motion:reduce\)/)
    assert.equal((markup.match(/class="rg-recovery"/g) ?? []).length, 2)
    assert.ok(inputs.every(input => typeof input['aria-label'] === 'string' && input['aria-label'].length > 0))
    assert.ok(buttons.filter(button => button.props.role === 'switch')
      .every(button => button.props.className === 'rg-switch' && typeof button.props['aria-checked'] === 'boolean'))
    assert.ok(!markup.includes('undefined'))
  }
})

test('aggregation preserves empty and unavailable selections and bulk actions apply only to filtered models', async () => {
  const empty = renderSettings({ catalog, fields: { aggregateProvidersJson: '[]', aggregateModelsJson: '[]' } })
  assert.match(empty.markup, /将聚合 0 个中转站 · 0 个模型/)
  assert.ok(empty.buttons.filter(button => button.props.role === 'checkbox').every(button => !button.props['aria-checked']))
  assert.deepEqual(empty.mutations, [])

  const filtered = renderSettings({ catalog, query: 'shared', fields: { aggregateModelsJson: '["compact"]' } })
  filtered.buttons.find(button => button.children.includes('全选筛选结果')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(filtered.mutations[0][1], [{ op: 'set', path: ['aggregateModelsJson'], value: '' }])
  filtered.rerender({ aggregateModelsJson: '' })
  filtered.buttons.find(button => button.children.includes('清空筛选结果')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(filtered.mutations[1][1], [{ op: 'set', path: ['aggregateModelsJson'], value: '["compact"]' }])
  const missing = renderSettings({ catalog, fields: { aggregateModelsJson: '["removed-model"]' } })
  assert.ok(missing.buttons.some(button => button.props.title === 'removed-model' && button.props['aria-checked']))
  assert.match(missing.markup, /当前未列出/)
})

test('catalog and search feedback distinguish loading, partial failure, empty catalogs and no matches', () => {
  const loading = renderSettings({ catalog: { status: 'loading', groups: [], failures: [] } }).markup
  assert.match(loading, /正在加载供应商目录…/)
  assert.match(loading, /class="rg-busy" aria-hidden="true"/)
  assert.match(renderSettings({ catalog: { ...catalog, failures: [{ provider: 'offline' }] } }).markup, /部分供应商目录暂不可用/)
  assert.match(renderSettings().markup, /还没有发现供应商/)
  const search = renderSettings({ catalog, query: 'missing' })
  assert.match(search.markup, /没有匹配“missing”的模型/)
  assert.ok(search.buttons.some(button => button.children.includes('清除筛选')))
  assert.match(renderSettings({ catalog, language: 'en', query: 'missing' }).markup, /No models match/)
  assert.deepEqual(search.mutations, [])
})

test('monitor details expose measured progress and compact diagnostics without expanding the footer', () => {
  const markup = renderMonitor(status, null, true, 40)
  assert.match(markup, /role="progressbar" aria-label="步数间隔已用" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"/)
  assert.match(markup, /aria-controls="rg-monitor-monitor-test"/)
  assert.match(markup, /<details class="rg-monitor-details"><summary>更多详情<\/summary>/)
  assert.match(markup, /对话活动/)
  assert.match(markup, /压缩记录/)
  assert.match(renderMonitor({ ...status, compactionEnabled: false }, null, true), /data-tone="idle"/)
  assert.match(renderMonitor(status, null, false, 100), /data-tone="due"/)
  assert.ok(!renderMonitor(status).includes('role="progressbar"'))
})

test('empty catalog clearing persists explicit none and no-match bulk actions never write', async () => {
  for (const state of ['loading', 'error', 'ready']) {
    const ui = renderSettings({ catalog: { status: state, groups: [], failures: [] } })
    const clearProviders = ui.buttons.find(button => button.children.includes('清空'))
    clearProviders.props.onClick()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(ui.mutations[0][1], [{ op: 'set', path: ['aggregateProvidersJson'], value: '[]' }])
    ui.rerender({ aggregateProvidersJson: '[]' }, catalog)
    assert.ok(ui.buttons.filter(button => button.props.role === 'checkbox').every(button => !button.props['aria-checked']))
    assert.match(ui.markup, /将聚合 0 个中转站 · 0 个模型/)
  }
  const noMatch = renderSettings({ catalog, query: 'does-not-exist', fields: { aggregateModelsJson: '["compact"]' } })
  for (const text of ['全选筛选结果', '清空筛选结果']) {
    const button = noMatch.buttons.find(button => button.children.includes(text))
    assert.equal(button.props.disabled, true)
    button.props.onClick()
  }
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(noMatch.mutations, [])
})

test('one shared synchronous write lock blocks rapid stale actions, fallback writes and obsolete handlers', async () => {
  let finish
  const delayed = new Promise(resolve => { finish = resolve })
  const ui = renderSettings({ catalog, mutateResult: () => delayed })
  const first = ui.buttons.find(button => button.props.title === 'relay-a')
  const obsolete = ui.buttons.find(button => button.props.title === 'relay-b')
  first.props.onClick()
  obsolete.props.onClick()
  await ui.selection.onChange({ target: { value: JSON.stringify(['relay-b', 'shared']) } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ui.mutations.length, 1)
  assert.deepEqual(ui.mutations[0][1], [{ op: 'set', path: ['aggregateProvidersJson'], value: '["relay-b"]' }])
  ui.rerender()
  assert.equal(ui.fieldsets[0].disabled, true)
  assert.equal(ui.selection.disabled, true)
  finish({ ok: true })
  await new Promise(resolve => setImmediate(resolve))
  const notes = ui.updates.filter(value => value?.kind)
  assert.equal(notes.at(-1).kind, 'saved')
  obsolete.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ui.mutations.length, 1)
  ui.rerender({ aggregateProvidersJson: '["relay-b"]' })
  assert.equal(ui.fieldsets[0].disabled, false)
  ui.buttons.find(button => button.props.title === 'relay-b').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ui.mutations.length, 2)
  assert.deepEqual(ui.mutations[1][1], [{ op: 'set', path: ['aggregateProvidersJson'], value: '[]' }])
})

test('numeric callbacks propagate delayed rejection with field context and cannot be hidden by a concurrent save', async () => {
  let finish
  const ui = renderSettings({ catalog, fields: { limitsJson: '{"relay-a":2,"relay-b":3}' },
    mutateResult: () => new Promise(resolve => { finish = resolve }) })
  const attempt = ui.numberFields.find(field => field.ariaLabel === '并发上限 relay-a').onCommit(9)
  ui.buttons.find(button => button.props.title === 'relay-b').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ui.mutations.length, 1)
  assert.deepEqual(ui.mutations[0][1], [{ op: 'set', path: ['limitsJson'], value: '{"relay-a":9,"relay-b":3}' }])
  finish({ ok: false, error: { message: 'disk unavailable' } })
  assert.equal(await attempt, false)
  assert.equal(ui.updates.at(-1).kind, 'error')
  assert.match(ui.updates.at(-1).text, /并发上限 relay-a: disk unavailable/)
})

function captureClientInternals(hooks) {
  const marker = "    return {\n      inject: ['slots'"
  assert.ok(source.includes(marker))
  const window = { __ModuleLoader__: { load(value) { this.declaration = value } } }
  vm.runInNewContext(source.replace(marker, "    window.__test = { NumberField, useMonitorWindow }\n" + marker),
    { window, AbortController, AbortSignal, setTimeout, clearTimeout })
  window.__ModuleLoader__.declaration.factory(() => hooks)
  return window.__test
}

test('numeric input restores the saved value after delayed failure and Escape skips blur submission', async () => {
  const values = []
  let cursor = 0
  const hooks = { ...React,
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) { const index = cursor++; if (!(index in values)) values[index] = initial
      return [values[index], next => { values[index] = next }] },
    useRef(initial) { const index = cursor++; return values[index] ??= { current: initial } },
    useEffect() {},
  }
  const { NumberField } = captureClientInternals(hooks)
  let finish
  let attempts = 0
  const render = () => { cursor = 0; return NumberField({ value: 2, onCommit: () => {
    attempts++; return new Promise(resolve => { finish = resolve })
  } }).children[0].props }
  render().onChange({ target: { value: '9' } })
  const save = render().onBlur()
  assert.equal(render().value, '9')
  finish(false)
  await save
  assert.equal(render().value, '2')
  render().onChange({ target: { value: '7' } })
  const input = render()
  input.onKeyDown({ key: 'Escape', preventDefault() {}, currentTarget: { blur: () => input.onBlur() } })
  assert.equal(render().value, '2')
  assert.equal(attempts, 1)
})

test('monitor measures in a layout effect and dismisses external focus and window blur with cleanup', () => {
  const docListeners = new Map()
  const windowListeners = new Map()
  const layouts = []
  const changes = []
  const triggerTarget = {}
  const panelTarget = {}
  const view = { innerWidth: 375, innerHeight: 800,
    addEventListener: (name, listener) => windowListeners.set(name, listener),
    removeEventListener: name => windowListeners.delete(name) }
  const doc = { defaultView: view,
    addEventListener: (name, listener) => docListeners.set(name, listener),
    removeEventListener: name => docListeners.delete(name) }
  const refs = [
    { current: { ownerDocument: doc, contains: target => target === triggerTarget,
      getBoundingClientRect: () => ({ left: 250, top: 700 }), focus() {} } },
    { current: { contains: target => target === panelTarget, focus() {} } },
  ]
  let refIndex = 0
  const { useMonitorWindow } = captureClientInternals({ ...React,
    useState: initial => [typeof initial === 'boolean' ? true : initial, value => changes.push(value)],
    useRef: () => refs[refIndex++], useId: () => 'unit-monitor',
    useEffect() {}, useLayoutEffect: effect => layouts.push(effect),
  })
  useMonitorWindow('session')
  assert.equal(layouts.length, 1)
  const cleanup = layouts[0]()
  assert.equal(changes[0].left, 19)
  assert.equal(changes[0].bottom, 108)
  assert.equal(changes[0].width, 344)
  const count = changes.length
  docListeners.get('focusin')({ target: panelTarget })
  docListeners.get('focusin')({ target: triggerTarget })
  assert.equal(changes.length, count)
  docListeners.get('focusin')({ target: {} })
  assert.equal(changes.at(-1), false)
  windowListeners.get('blur')()
  assert.equal(changes.at(-1), false)
  cleanup()
  assert.equal(docListeners.size, 0)
  assert.equal(windowListeners.size, 0)
})
