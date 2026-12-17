/** Durable step accounting shared by replay, status, and automatic compaction. */
export function initialStepState(_header, inherited = 0) {
  return { inherited, completed: 0, compactedAt: 0, lastCompactionSeq: null,
    activeCompaction: false, upstream: null, open: null, last: null, ready: false,
    turns: 0, endedTurns: 0, turn: null, inTurn: false, turnSteps: 0, checkpoints: 0 }
}

export function foldStepState(state, event) {
  if (event.seq < state.inherited) return state
  const same = item => item && item.turn === event.data.turn && item.step === event.data.step
  if (event.type === 'turn/start') {
    if (state.inTurn && state.turn === event.data.turn) return state
    return { ...state, turns: state.turns + 1, turn: event.data.turn, inTurn: true, turnSteps: 0 }
  }
  if (event.type === 'step/start') return { ...state, open: { ...event.data, reply: null }, ready: false }
  if (event.type === 'step/end') {
    if (!same(state.open)) return state
    if (state.open.reply === null || same(state.last)) return { ...state, open: null, ready: false }
    return { ...state, completed: state.completed + 1, turnSteps: state.turnSteps + 1,
      last: state.open, open: null, ready: true }
  }
  if (event.type === 'turn/end') {
    return { ...state, endedTurns: state.endedTurns + Number(state.inTurn), inTurn: false,
      open: null, ready: state.ready && ['completed', 'max-tokens'].includes(event.data.reason.kind) }
  }
  if (event.type === 'session/end-seed') return { ...state, activeCompaction: false }
  if (event.type === 'compaction/start') return { ...state, activeCompaction: true }
  if (event.type === 'compaction/end') return { ...state, activeCompaction: false }
  // Only a landed replacement resets the interval. A summary or failed attempt
  // alone does not prove that the model-visible history changed.
  if (event.type === 'user/message' && event.data?.source?.kind === 'compact-checkpoint'
    && event.surfaceOp?.op === 'replace') {
    return { ...state, compactedAt: state.completed, lastCompactionSeq: event.seq,
      checkpoints: state.checkpoints + 1 }
  }
  if (event.type === 'assistant/message') {
    const upstream = event.data.message.source?.provider
    const next = typeof upstream === 'string' ? { ...state, upstream } : state
    return same(state.open) && !event.data.interrupted
      ? { ...next, open: { ...state.open, reply: event.seq } } : next
  }
  return state
}

export function stepProjection() {
  return {
    key: 'dshRelayGuardSteps',
    stateVersion: 2,
    wire: { summary: false, view: stepView, viewSchema: { parse: validateStepView } },
    stateSchema: { parse(state) {
      if (!state || ![state.inherited, state.completed, state.compactedAt].every(value => Number.isSafeInteger(value) && value >= 0)
        || state.compactedAt > state.completed || typeof state.activeCompaction !== 'boolean'
        || typeof state.ready !== 'boolean') throw new Error('Invalid relay guard step checkpoint')
      validateStepView(stepView(state))
      return state
    } },
    init: initialStepState,
    apply: foldStepState,
  }
}

const views = new WeakMap()
function stepView(state) {
  if (!views.has(state)) views.set(state, {
    completedSteps: state.completed, stepsSinceCompaction: state.completed - state.compactedAt,
    turns: state.turns, endedTurns: state.endedTurns, inTurn: state.inTurn, turnSteps: state.turnSteps,
    checkpoints: state.checkpoints, lastCompactionSeq: state.lastCompactionSeq,
    activeCompaction: state.activeCompaction,
  })
  return views.get(state)
}

function validateStepView(view) {
  if (!view || ![view.completedSteps, view.stepsSinceCompaction, view.turns, view.endedTurns,
    view.turnSteps, view.checkpoints].every(number => Number.isSafeInteger(number) && number >= 0)
    || typeof view.inTurn !== 'boolean' || typeof view.activeCompaction !== 'boolean') {
    throw new Error('Invalid relay guard step view')
  }
  return view
}

/** Keep the latest assistant reply and every tool result belonging to it. */
export function selectStepCompactionRange(session, lastReply) {
  const nodes = session.surface.nodes
  let tail = lastReply === undefined ? -1 : nodes.indexOf(lastReply)
  if (lastReply === undefined) {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      if (session.eventAt(nodes[index])?.type === 'assistant/message') { tail = index; break }
    }
  }
  const first = session.eventAt(nodes[0])?.type === 'system/message' ? 1 : 0
  if (tail <= first) return null
  // Validate pairing by call id rather than splitting a tool-call/result group.
  const pending = new Set()
  for (let index = first; index < tail; index += 1) {
    const event = session.eventAt(nodes[index])
    if (event?.type === 'assistant/message') {
      for (const block of event.data.message.content) {
        if (block.type === 'tool-call') pending.add(block.id)
      }
    } else if (event?.type === 'tool/result') {
      if (!pending.delete(event.data.message.toolCallId)) return null
    }
  }
  return pending.size === 0 ? { start: nodes[first], end: nodes[tail - 1] } : null
}
