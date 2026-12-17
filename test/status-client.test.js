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

test('composer entry keeps only the label and native-size ring; details live in a separate dialog', () => {
  const collapsed = renderMonitor(status, null, false, 40)
  assert.match(collapsed, /aria-expanded="false"/)
  assert.match(collapsed, /width="14" height="14"/)
  assert.match(collapsed, /步数间隔已用 50%/)
  assert.ok(!collapsed.includes('role="dialog"'))
  assert.ok(!collapsed.includes('本插件触发次数'))
  assert.ok(!collapsed.includes('<details'))
  const markup = renderMonitor(status, null, true)
  for (const text of ['监测中', '0 / 80', '本插件触发次数', '中转站守护', '1200', 'role="dialog"']) {
    assert.ok(markup.includes(text), text)
  }
  assert.match(renderMonitor(status, null, false, 100), /步数间隔已用 100%/)
})

test('disconnection and unavailable engine are visible instead of implying healthy monitoring', () => {
  assert.ok(renderMonitor(status, 'read-error').includes('连接中断'))
  assert.ok(renderMonitor({ ...status, engineAvailable: false }).includes('后端不可用'))
  assert.ok(renderMonitor({ ...status, metrics: { ...status.metrics, lastOwnCheckpoint: 99 } }, null, true).includes('其他来源 / 未归因'))
})
