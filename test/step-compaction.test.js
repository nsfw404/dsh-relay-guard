import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'
import { foldStepState, initialStepState, selectStepCompactionRange } from '../step-compaction.js'

const checkpoint = (seq = 10) => ({
  type: 'user/message', seq, data: { source: { kind: 'compact-checkpoint' } },
  surfaceOp: { op: 'replace', startSeq: 1, endSeq: 5 },
})
const settledStep = (step = 1, startSeq = 0) => [
  { type: 'step/start', seq: startSeq, data: { turn: 1, step } },
  { type: 'assistant/message', seq: startSeq + 1,
    data: { turn: 1, step, message: { source: { provider: 'upstream' } } } },
  { type: 'step/end', seq: startSeq + 2, data: { turn: 1, step } },
]

test('replays completed steps and resets only after a landed checkpoint', () => {
  const events = [
    ...settledStep(), ...settledStep(2, 3),
    { type: 'compaction/start' }, { type: 'compaction/summary' },
    { type: 'compaction/end', data: { error: 'failed' } },
  ]
  let state = events.reduce(foldStepState, initialStepState())
  assert.equal(state.completed, 2)
  assert.equal(state.compactedAt, 0)
  state = foldStepState(state, checkpoint())
  state = settledStep(3, 11).reduce(foldStepState, state)
  assert.equal(state.completed - state.compactedAt, 1)
  assert.equal(state.lastCompactionSeq, 10)
  assert.equal(state.activeCompaction, false)
  assert.deepEqual([...events, checkpoint(), ...settledStep(3, 11)].reduce(foldStepState, initialStepState()), state)
})

test('does not count failed, interrupted, duplicate or inherited steps', () => {
  const failed = [{ type: 'step/start', seq: 0, data: { turn: 1, step: 1 } },
    { type: 'step/end', seq: 1, data: { turn: 1, step: 1 } }]
  assert.equal(failed.reduce(foldStepState, initialStepState()).completed, 0)
  const interrupted = settledStep()
  interrupted[1].data.interrupted = true
  assert.equal(interrupted.reduce(foldStepState, initialStepState()).completed, 0)
  const duplicate = [...settledStep(), ...settledStep()]
  assert.equal(duplicate.reduce(foldStepState, initialStepState()).completed, 1)
  assert.equal(settledStep().reduce(foldStepState, initialStepState({}, 3)).completed, 0)
})

function surface(types) {
  const events = types.map((type, seq) => ({
    type, seq, data: { message: { content: [], source: { provider: 'upstream' } } },
  }))
  return { events, surface: { nodes: events.map(event => event.seq), systemNodes: [], replaceGeneration: 0 },
    eventAt: seq => events[seq] }
}

test('selects by surface position and checks the actual initial system node', () => {
  const session = surface(['system/message', 'user/message', 'assistant/message', 'user/message', 'assistant/message'])
  assert.deepEqual(selectStepCompactionRange(session), { start: 1, end: 3 })
  session.surface.nodes = [0, 9, 2, 3, 4]
  session.events[9] = { type: 'user/message', seq: 9, data: {} }
  assert.deepEqual(selectStepCompactionRange(session), { start: 9, end: 3 })
})

test('preserves latest tool group and rejects orphan or unresolved results', () => {
  const session = surface(['user/message', 'assistant/message', 'tool/result', 'assistant/message', 'tool/result'])
  session.events[1].data.message.content = [{ type: 'tool-call', id: 'one' }]
  session.events[2].data.message.toolCallId = 'one'
  session.events[3].data.message.content = [{ type: 'tool-call', id: 'two' }]
  session.events[4].data.message.toolCallId = 'two'
  assert.deepEqual(selectStepCompactionRange(session), { start: 0, end: 2 })
  session.events[2].data.message.toolCallId = 'missing'
  assert.equal(selectStepCompactionRange(session), null)
})

async function harness({ engine, history = [...settledStep(), ...settledStep(2, 3)], config = {} } = {}) {
  const listeners = new Map()
  const tools = new Map()
  const session = surface(['system/message', 'user/message', 'assistant/message', 'user/message', 'assistant/message'])
  session.id = 'fixture'
  session.header = { createdAt: 1 }
  const append = event => { history.push(event) }
  const context = {
    sessionProjections: { async register() { return { stateOf: () => history.reduce(foldStepState, initialStepState()) } } },
    on(name, fn) { listeners.set(name, fn) },
    effect(fn) { return fn() },
    inject() {},
    get(name) { return name === 'agentPresets' ? { serviceFor: () => engine } : undefined },
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    logger: { info() {}, warn() {} },
  }
  const agent = { id: session.id, session, model: { current: () => ({ provider: 'upstream' }) } }
  await apply(context, { stepLimitsJson: '{"upstream":2}', aggregateEnabled: false, ...config })
  return { session, append, agent, tools, async step(signal = new AbortController().signal) {
    const decision = { kind: 'enter', messages: [], startsRequestSeries: true }
    assert.equal(await listeners.get('agent/pre-step')({ agent, signal, modelSelection: agent.model.current() }, async () => decision), decision)
  }, idle() { return listeners.get('agent/status')({ agent, status: 'idle' }) },
  async status() { return tools.get('relay_guard_steps').execute({}, { agent }) } }
}

test('restored threshold triggers preset engine and recognizes external compaction', async () => {
  let calls = 0
  let fixture
  fixture = await harness({ engine: { async compactRegion(start, end) {
    calls += 1
    assert.deepEqual([start, end], [1, 3])
    fixture.append(checkpoint())
    fixture.session.surface.replaceGeneration += 1
    return { summarySeq: 9 }
  } } })
  await fixture.step()
  assert.equal(calls, 1)
  assert.equal((await fixture.status()).stepsSinceCompaction, 0)
  assert.equal((await fixture.status()).metrics.attempts, 1)
  assert.equal((await fixture.status()).metrics.succeeded, 1)
  assert.equal((await fixture.status()).metrics.lastOwnCheckpoint, 10)
  await fixture.step()
  assert.equal(calls, 1)
  for (const event of settledStep(3, 11)) fixture.append(event)
  fixture.append(checkpoint(20))
  assert.equal((await fixture.status()).lastCompactionSeq, 20)
  assert.equal((await fixture.status()).metrics.succeeded, 1)
  assert.equal((await fixture.status()).metrics.lastOwnCheckpoint, 10)
})

test('aggregate provider falls back to the smallest selected relay threshold after reload', async () => {
  const history = [...settledStep(), ...settledStep(2, 3)]
  history[4].data.message.source.provider = 'relay'
  const fixture = await harness({ history, config: {
    stepLimitsJson: '{"upstream":80,"other":40,"excluded":5}',
    aggregateProvidersJson: '["upstream","other"]',
  } })
  fixture.agent.model.current = () => ({ provider: 'relay' })
  assert.equal((await fixture.status()).effectiveThreshold, 40)
  const none = await harness({ history, config: { aggregateProvidersJson: '[]' } })
  none.agent.model.current = () => ({ provider: 'relay' })
  assert.equal((await none.status()).effectiveThreshold, 0)
})

test('missing engine is visible and no actual replacement is not counted as success', async () => {
  const missing = await harness()
  await missing.step()
  assert.equal((await missing.status()).engineAvailable, false)
  assert.equal((await missing.status()).lastOutcome, 'engine-unavailable')
  const unchanged = await harness({ engine: { compactRegion: async () => ({ summarySeq: 9 }) } })
  await unchanged.step()
  assert.equal((await unchanged.status()).stepsSinceCompaction, 2)
  assert.equal((await unchanged.status()).lastOutcome, 'no-replacement')
})

test('does not overlap native compaction and propagates cancellation', async () => {
  let calls = 0
  const locked = await harness({ engine: { compactRegion: () => { calls += 1 } },
    history: [...settledStep(), ...settledStep(2, 3), { type: 'compaction/start' }] })
  await locked.step()
  assert.equal(calls, 0)
  const controller = new AbortController()
  const abort = new Error('cancelled by user')
  const cancelled = await harness({ engine: { async compactRegion() { controller.abort(abort); throw abort } } })
  await assert.rejects(cancelled.step(controller.signal), error => error === abort)
})

test('idle threshold uses compactNow and reentrancy cannot start a second attempt', async () => {
  let calls = 0
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const fixture = await harness({ history: [...settledStep(), ...settledStep(2, 3),
    { type: 'turn/end', data: { reason: { kind: 'completed' } } }],
  engine: { compactRegion() { throw new Error('idle must use compactNow') },
    async compactNow() { calls += 1; await pending; fixture.append(checkpoint());
      fixture.session.surface.replaceGeneration += 1; return {} } } })
  fixture.idle()
  fixture.idle()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
  finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal((await fixture.status()).lastOutcome, 'compacted')
})

test('lifecycle seed clears stale native compaction lock', () => {
  const state = [{ type: 'compaction/start' }, { type: 'session/end-seed' }]
    .reduce(foldStepState, initialStepState())
  assert.equal(state.activeCompaction, false)
})

test('replays turn progress and native checkpoint count without counting a failed attempt', () => {
  const events = [{ type: 'turn/start', seq: 0, data: { turn: 1 } }, ...settledStep(1, 1),
    { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'compaction/start', seq: 5 }, { type: 'compaction/end', seq: 6, data: { error: 'failed' } },
    checkpoint(7), { type: 'turn/start', seq: 8, data: { turn: 2 } }]
  const state = events.reduce(foldStepState, initialStepState())
  assert.equal(state.turns, 2)
  assert.equal(state.endedTurns, 1)
  assert.equal(state.inTurn, true)
  assert.equal(state.turnSteps, 0)
  assert.equal(state.checkpoints, 1)
})
