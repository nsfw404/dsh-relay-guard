import test from 'node:test'
import assert from 'node:assert/strict'
import { compactWithFallback, fallbackRoute } from '../compaction-fallback.js'

function fixture() {
  const controller = new AbortController()
  const session = { surface: { replaceGeneration: 0, contentGeneration: 0 } }
  const calls = []
  return { controller, calls, args: { session, signal: controller.signal,
    route: { provider: 'backup', model: 'small' }, isLocked: () => false,
    primary: async () => { calls.push('primary'); throw Error('primary failed') },
    fallback: async () => { calls.push('fallback'); return { summarySeq: 12 } },
    onFallback: async () => { calls.push('attempt') } } }
}

test('fallback is opt-in, runs once after primary failure and never after primary success', async () => {
  assert.equal(fallbackRoute('', 'model'), null)
  assert.deepEqual(fallbackRoute(' relay ', ' model '), {provider: 'relay', model: 'model'})
  const f = fixture()
  assert.deepEqual(await compactWithFallback(f.args), {result: {summarySeq: 12}, usedFallback: true})
  assert.deepEqual(f.calls, ['primary', 'attempt', 'fallback'])
  f.calls.length = 0
  f.args.primary = async () => null
  assert.deepEqual(await compactWithFallback(f.args), {result: null, usedFallback: false})
  assert.deepEqual(f.calls, [])
})

test('cancellation, committed progress, existing lock and absent route prevent fallback', async () => {
  for (const reason of ['abort', 'committed', 'changed', 'locked', 'disabled']) {
    const f = fixture()
    const original = Error(reason)
    f.args.primary = async () => {
      if (reason === 'abort') f.controller.abort(original)
      if (reason === 'committed') f.args.session.surface.replaceGeneration++
      if (reason === 'changed') f.args.session.surface.contentGeneration++
      throw original
    }
    if (reason === 'locked') f.args.isLocked = () => true
    if (reason === 'disabled') f.args.route = null
    await assert.rejects(compactWithFallback(f.args), error => error === original)
    assert.deepEqual(f.calls, [])
  }
})

test('two failures remain visible and fallback cancellation preserves exact abort reason', async () => {
  const f = fixture()
  f.args.fallback = async () => { throw Error('backup failed') }
  await assert.rejects(compactWithFallback(f.args), /primary failed.*backup failed/)
  const abort = Error('stop backup')
  f.args.fallback = async () => { f.controller.abort(abort); throw abort }
  await assert.rejects(compactWithFallback(f.args), error => error === abort)
})

test('manual busy, cancellation, changed-span, commit and persistence errors are not retried', async () => {
  for (const code of ['busy', 'cancelled', 'changed', 'commit', 'persistence']) {
    const f = fixture()
    const error = Object.assign(Error(code), { name: 'ManualCompactionError', code })
    f.args.primary = async () => { throw error }
    await assert.rejects(compactWithFallback(f.args), thrown => thrown === error)
    assert.deepEqual(f.calls, [])
  }
})
