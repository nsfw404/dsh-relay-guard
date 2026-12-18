import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { withFallbackEngine } from '../compaction-fallback.js'

// Exercise shipped Cordis, session transactions and summarization with an
// offline llm/stream answer. No adapter, profile, network or disk persistence.
for (const idle of [false, true]) {
  test(`native fallback keeps primary isolated and commits backup route (${idle ? 'idle' : 'turn'})`, async () => {
    assert.ok(process.env.DSH_INSTALL_DIR, 'DSH_INSTALL_DIR must identify the installed runtime')
    const host = createRequire(resolve(process.env.DSH_INSTALL_DIR, 'package.json'))
    const pkg = name => host(`@deepseek-ai/${name}`)
    const { Context } = pkg('cordis')
    const { SessionId } = pkg('dsh-session')
    const { BasicCompactionEngine } = pkg('dsh-compaction-basic')
    const llm = pkg('dsh-llm')
    const root = new Context()
    let data
    let leave
    try {
      await root.plugin(pkg('dsh-session-data-persisted').default)
      for (const service of [pkg('dsh-session-store').SessionStore,
        pkg('dsh-session-projection').SessionProjectionRegistry, llm.default,
        pkg('dsh-token-meter').TokenMeter]) await root.plugin(service)
      const route = Object.freeze({ provider: 'primary', model: 'primary-model' })
      const backup = { provider: 'backup', model: 'backup-model' }
      await root.plugin(BasicCompactionEngine, { auto: false,
        summarizationProvider: 'configured-primary', summarizationModel: 'configured-primary-model',
        maxTokens: 1024, modelPolicies: [{ ...route,
          summarizationProvider: 'policy-primary', summarizationModel: 'policy-primary-model' }] })
      const primary = root.get('compaction')
      const primaryConfig = primary.config
      const calls = []
      root.on('llm/stream', options => {
        calls.push(options)
        return (async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: 'Offline backup checkpoint.' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Offline backup checkpoint.' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      })
      const id = SessionId(`native-fallback-${idle ? 'idle' : 'turn'}`)
      data = await root.get('sessionData').create(id)
      const session = root.get('sessions').prepare(data, { mode: 'create' })
      leave = root.get('sessions').enter(session)
      root.get('sessions').announce(session)
      const append = { surfaceOp: 'append' }
      const history = 'Preserve the user requirements and completed implementation decisions. '.repeat(250)
      session.append('turn/start', { turn: 1 })
      const start = session.append('user/message', llm.createUserMessage({ source: { kind: 'user' },
        content: [{ type: 'text', text: history }] }), append).seq
      const position = { turn: 1, step: 1 }
      session.append('step/start', position)
      const end = session.append('assistant/message', { ...position,
        message: llm.createAssistantMessage({ source: route, content: [{ type: 'text', text: history }] }),
        stream: [] }, append).seq
      session.append('step/end', position)
      session.append('user/message', llm.createUserMessage({ source: { kind: 'user' },
        content: [{ type: 'text', text: 'Keep this newest message verbatim.' }] }), append)
      if (idle) session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const signal = new AbortController().signal
      let maintenanceCalls = 0
      const agent = { id, session, options: route, ctx: root,
        runMaintenance(operation) {
          assert.equal(this, agent, 'maintenance retains the original Agent receiver')
          maintenanceCalls += 1
          return operation(signal)
        } }
      const generation = session.surface.replaceGeneration
      const result = await withFallbackEngine(root, backup, primaryConfig, async engine => {
        assert.notEqual(engine.config, primaryConfig)
        assert.equal(root.get('compaction').config, primaryConfig, 'parent scope still resolves primary')
        assert.equal(engine.config.auto, false)
        assert.equal(engine.config.summarizationProvider, backup.provider)
        return idle ? engine.compactNow(agent, signal) : engine.compactRegion(start, end, agent, signal)
      })
      assert.ok(result)
      assert.ok(session.surface.replaceGeneration > generation)
      assert.equal(root.get('compaction').config, primaryConfig, 'fallback disposal leaves primary available')
      assert.equal(agent.options, route)
      assert.equal(maintenanceCalls, idle ? 1 : 0)
      assert.equal(calls.length, 1)
      assert.equal(calls[0].provider, backup.provider)
      assert.equal(calls[0].model, backup.model)
      assert.equal(calls[0].purpose, 'compaction')
      assert.equal(calls[0].maxTokens, 1024)
      const events = await session.readEvents()
      const summary = events.find(event => event.type === 'compaction/summary')
      assert.equal(summary.data.provider, backup.provider)
      assert.equal(summary.data.model, backup.model)
      assert.equal(events.filter(event => event.type === 'compaction/start').length, 1)
      assert.equal(events.filter(event => event.type === 'compaction/end').length, 1)
      assert.ok(session.deriveMessages().some(message => message.content.some(block =>
        block.type === 'text' && block.text.includes('Offline backup checkpoint.'))))
    } finally {
      leave?.()
      await data?.close()
      await root.fiber.dispose()
    }
  })
}
