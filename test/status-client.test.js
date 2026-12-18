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

function renderSettings({ fields = {}, catalog, language = 'zh', mutateResult = { ok: true } } = {}) {
  let declaration
  let selection
  const buttons = []
  const mutations = []
  const updates = []
  const components = new Map()
  const dictionaries = new Map()
  const hooks = { ...React,
    createElement(type, props, ...children) {
      if (type === 'select') selection = props
      if (type === 'button') buttons.push({ props, children })
      return React.createElement(type, props, ...children)
    },
    useCallback: callback => callback,
    useEffect() {},
    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    useState: initial => [initial?.status === 'loading' && Array.isArray(initial.groups)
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
      async mutate(...args) { mutations.push(JSON.parse(JSON.stringify(args))); return mutateResult },
    } },
  }
  plugin.apply(ctx, config)
  const { spec, component } = components.get('relay-guard')
  const markup = renderToStaticMarkup(React.createElement(component, spec.inject()))
  return { markup, selection, mutations, updates, buttons }
}

const catalog = { status: 'ready', failures: [], groups: [
  { id: 'relay-a', name: 'Relay A', models: [{ id: 'shared', name: 'Shared model' }, { id: 'compact' }] },
  { id: 'relay-b', name: 'Relay B', models: [{ id: 'shared' }] },
] }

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
  const { selection, mutations } = renderSettings({ catalog })
  await selection.onChange({ target: { value: JSON.stringify(['relay-b', 'shared']) } })
  assert.equal(mutations.length, 1)
  assert.equal(mutations[0][0], 'include:relay-guard')
  assert.deepEqual(mutations[0][1], [
    { op: 'set', path: ['compactionFallbackProvider'], value: 'relay-b' },
    { op: 'set', path: ['compactionFallbackModel'], value: 'shared' },
  ])
  await selection.onChange({ target: { value: '' } })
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
  assert.equal(rejected.updates.at(-1), false)
  const english = renderSettings({ catalog, language: 'en' }).markup
  assert.match(english, /Fallback compaction model/)
  assert.match(english, /Not enabled/)
})
