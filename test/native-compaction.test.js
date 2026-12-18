import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import * as plugin from '../index.js'

// Uses the installed DSH services in an isolated context. No provider adapter,
// persistence backend, live session, network request, or profile mutation.
for (const fallback of [false, true]) {
test(`native DSH ${fallback ? 'fallback' : 'primary'} commits a smaller checkpoint, preserves tools and replays counters`, async () => {
  assert.ok(process.env.DSH_INSTALL_DIR, 'DSH_INSTALL_DIR must identify the installed runtime')
  const host = createRequire(resolve(process.env.DSH_INSTALL_DIR, 'package.json'))
  const pkg = name => host(`@deepseek-ai/${name}`)
  const { Context } = pkg('cordis')
  const { SessionStore } = pkg('dsh-session-store')
  const { SessionProjectionRegistry } = pkg('dsh-session-projection')
  const { TokenMeter } = pkg('dsh-token-meter')
  const { BasicCompactionEngine } = pkg('dsh-compaction-basic')
  const llm = pkg('dsh-llm')
  const { SessionId } = pkg('dsh-session')
  const route = { provider: 'fixture', model: 'offline' }
  const text = value => ({ type: 'text', text: value })
  class OfflineEngine extends BasicCompactionEngine {
    async summarize() {
      if (fallback) throw new Error('Simulated primary summary failure')
      return { ...route, summary: [text('Verified offline checkpoint.')] }
    }
  }
  const root = new Context()
  const tools = new Map()
  try {
    await root.plugin(pkg('dsh-session-data-persisted').default)
    for (const service of [SessionStore, SessionProjectionRegistry, llm.default, TokenMeter]) await root.plugin(service)
    root.provide('agents', { list: () => [] })
    root.provide('tools', { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } })
    const backupRequests = []
    root.on('llm/stream', options => {
      backupRequests.push(options)
      return (async function* () {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: text('Verified fallback checkpoint.') }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })
    await root.plugin(OfflineEngine, { auto: false })
    const fiber = root.plugin(plugin, { aggregateEnabled: true, stepLimitsJson: '{"fixture":2}',
      ...(fallback ? { compactionFallbackProvider: 'backup', compactionFallbackModel: 'summary' } : {}) })
    await fiber
    assert.equal(root.get('llm').imageRequestPricing('relay', 'offline'), undefined)
    const id = SessionId('relay-guard-native-fixture')
    const data = await root.get('sessionData').create(id)
    const session = root.get('sessions').prepare(data, { mode: 'create' })
    const leave = root.get('sessions').enter(session)
    root.get('sessions').announce(session)
    const agent = { id, session, ctx: root, options: route, model: { current: () => route } }
    const append = { surfaceOp: 'append' }
    session.append('turn/start', { turn: 1 })
    const history = 'Deterministic synthetic history for an offline compaction check. '.repeat(150)
    const seqs = []
    for (let step = 1; step <= 2; step += 1) {
      const position = { turn: 1, step }
      session.append('step/start', position)
      if (step === 1) {
        session.append('system/message', { ...position, message: llm.createSystemMessage('Synthetic test') }, append)
        session.append('user/message', llm.createUserMessage({ source: { kind: 'user' }, content: [text(history)] }), append)
      }
      const callId = llm.ToolCallId(`fixture-${step}`)
      seqs.push(session.append('assistant/message', { ...position,
        message: llm.createAssistantMessage({ source: route, content: [text(history),
          { type: 'tool-call', id: callId, name: 'offline', arguments: '{}' }] }), stream: [] }, append).seq)
      session.append('tool/call', { ...position, callId, name: 'offline', arguments: '{}' })
      session.append('tool/result', { ...position,
        message: llm.createToolResultMessage({ callId, content: [text(history)], isError: false }) }, append)
      session.append('step/end', position)
    }
    const before = session.surface.nodes.length
    const tokensBefore = root.get('tokenMeter').measure(session).surfaceTokens
    const status = () => tools.get('relay_guard_steps').execute({}, { agent })
    assert.equal((await status()).completedSteps, 2)
    const decision = { kind: 'enter', messages: [], startsRequestSeries: true }
    const result = await root.waterfall('agent/pre-step', {
      agent, signal: new AbortController().signal, modelSelection: route,
    }, async () => decision)
    assert.equal(result, decision)
    assert.ok(session.surface.nodes.length < before)
    assert.ok(root.get('tokenMeter').measure(session).surfaceTokens < tokensBefore)
    assert.ok(session.surface.nodes.includes(seqs[1]), 'latest assistant reply is preserved')
    assert.equal(session.deriveMessages().at(-1).role, 'tool')
    assert.equal((await status()).stepsSinceCompaction, 0)
    assert.equal((await status()).engineAvailable, true)
    assert.equal((await status()).lastOutcome, 'compacted')
    assert.equal((await status()).metrics.attempts, fallback ? 2 : 1)
    assert.equal((await status()).metrics.succeeded, 1)
    assert.equal((await status()).lastCompactionUsedFallback, fallback)
    assert.equal(backupRequests.length, fallback ? 1 : 0)
    if (fallback) assert.deepEqual([backupRequests[0].provider, backupRequests[0].model], ['backup', 'summary'])
    const log = await session.readEvents()
    assert.equal(log.filter(event => event.type === 'compaction/summary').length, 1)
    await fiber.dispose()
    await root.plugin(plugin, { aggregateEnabled: true, stepLimitsJson: '{"fixture":2}' })
    assert.equal((await status()).completedSteps, 2)
    assert.equal((await status()).stepsSinceCompaction, 0)
    leave()
    await data.close()
  } finally {
    await root.fiber.dispose()
  }
})
}
