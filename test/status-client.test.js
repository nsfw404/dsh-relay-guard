import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

function renderMonitor(status, error = null) {
  let declaration
  const components = new Map()
  const dictionaries = new Map()
  const hooks = { ...React,
    useEffect() {},
    useState: initial => [initial?.value === null && 'error' in initial ? { value: status, error } : initial, () => {}],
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
    useProjection: () => status ? { completedSteps: 180, stepsSinceCompaction: 0, turns: 10,
      endedTurns: 9, turnSteps: 49, checkpoints: 2, lastCompactionSeq: 1200, activeCompaction: false } : undefined })
  return renderToStaticMarkup(element)
}

const status = { compactionEnabled: true, effectiveThreshold: 80, engineAvailable: true,
  activeCompaction: false, lastOutcome: 'compacted', lastError: null,
  metrics: { attempts: 1, succeeded: 1, lastOwnCheckpoint: 1200, trackingSince: 1, storageError: null } }

test('composer status renders live progress, turns, and independently attributed successful compaction', () => {
  const markup = renderMonitor(status)
  for (const text of ['监测中', '0/80 步', '第 10 轮', '本插件成功 1 次', '本插件触发次数', '中转站守护', '1200']) {
    assert.ok(markup.includes(text), text)
  }
  assert.match(markup, /<progress[^>]+max="80"[^>]+value="0"/)
})

test('disconnection and unavailable engine are visible instead of implying healthy monitoring', () => {
  assert.ok(renderMonitor(status, 'read-error').includes('连接中断'))
  assert.ok(renderMonitor({ ...status, engineAvailable: false }).includes('后端不可用'))
  assert.ok(renderMonitor({ ...status, metrics: { ...status.metrics, lastOwnCheckpoint: 99 } }).includes('其他来源 / 未归因'))
})
