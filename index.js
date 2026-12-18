/**
 * Relay guard: provider concurrency gates, durable retry/continue recovery, and
 * a provider-aware subagent pool.
 *
 * Design notes:
 * - The `llm/stream` waterfall owns one slot per in-flight request, keyed by
 *   provider route. A request that cannot get a slot waits outside the adapter,
 *   so a relay never sees more concurrent requests than its configured limit.
 * - The `agent/request-error` listener always asks the rest of the chain first
 *   (`next()`), so the shipped `dsh-llm-retry` executor keeps its own budget and
 *   backoff. Only when nothing downstream retries does this plugin take over,
 *   and then it retries with a 50-80 s (configurable) gap.
 * - A turn that still ends in `error` is continued with a logged follow-up
 *   message after the same kind of gap. Subagent sessions are just Agents here,
 *   so both recovery paths cover children too.
 *
 * @module @local/dsh-relay-guard
 */

import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { selectStepCompactionRange, stepProjection } from './step-compaction.js'
import { createCompactionStatus } from './compaction-status.js'
import { compactWithFallback, fallbackRoute, withFallbackEngine } from './compaction-fallback.js'

/**
 * Resolve the Host's Schemastery copy. Bundles installed from a workspace
 * directory are linked, so a bare import would resolve from this package's
 * own tree, where the Host's build-time dependencies are absent. The DSH
 * installation always ships it, and a normal install may also provide it.
 */
async function loadSchema() {
  try {
    const module = await import('./vendor/schemastery.mjs')
    return module.default
  } catch {
    // Fall through to an installation-provided copy.
  }
  try {
    const module = await import('@deepseek-ai/schemastery')
    return module.default
  } catch {
    // Fall through to the running installation.
  }
  const entry = 'node_modules/@deepseek-ai/schemastery/lib/index.mjs'
  const candidates = []
  for (const root of [process.env.DSH_INSTALL_DIR, process.env.DSH_PROFILE_DIR]) {
    if (typeof root === 'string' && root !== '') candidates.push(resolve(root, entry))
  }
  // The launcher's own installation: <prefix>/bin/node -> <prefix>/lib/node_modules/@deepseek-ai/dsh
  candidates.push(resolve(dirname(process.execPath), '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', entry))
  const script = process.argv[1]
  if (typeof script === 'string' && script !== '') {
    candidates.push(resolve(dirname(script), '..', entry))
  }
  for (const candidate of candidates) {
    try {
      const module = await import(pathToFileURL(candidate).href)
      return module.default
    } catch {
      // Try the next candidate.
    }
  }
  return undefined
}

const Schema = await loadSchema()

export const name = 'relay-guard'
export const inject = ['llm', 'agents', 'tools', 'sessionProjections']

const LIMITS_EMPTY = '{}'
const MAX_LIMIT = 64
const MAX_DELAY_MS = 30 * 60 * 1000
const TASK_RETENTION_MS = 60 * 60 * 1000
const CATALOG_TTL_MS = 5 * 60 * 1000
const PUMP_INTERVAL_MS = 1500
/**
 * Transient codes relay guard takes over after DSH declined. `PI_AI_ERROR` and
 * `UNKNOWN` cover relay/gateway wording DSH does not classify as transient;
 * `HTTP_5xx` and `HTTP_429` are matched by pattern.
 */
const DEFAULT_RETRY_CODES = Object.freeze([
  'EMPTY_RESPONSE',
  'INVALID_TOOL_ARGUMENTS',
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'STREAM_CLOSED',
  'MALFORMED_RESPONSE',
  'PI_AI_ERROR',
  'UNKNOWN',
  'HTTP_429',
])
const DEFAULT_RETRY_CODES_JSON = JSON.stringify(DEFAULT_RETRY_CODES)

export function isRetryableFailure(code, message, options = {}) {
  if (code === 'ABORTED' || code === 'CANCELLED') return false
  if (options.retryAll === true) return true
  // Some relays serialize an object error as this generic string instead of
  // providing a useful code. Treat it as transient so recovery can take over.
  if (message === '[object Object]' || code === '[object Object]') return true
  const normalized = typeof code === 'string' && code !== '' ? code : 'UNKNOWN'
  const codes = options.codes ?? DEFAULT_RETRY_CODES
  if (typeof codes.has === 'function' ? codes.has(normalized) : codes.includes(normalized)) return true
  return /^HTTP_5\d\d$/.test(normalized) || normalized === 'HTTP_429'
}

export const Config = Schema === undefined ? undefined : Schema.object({
  /** Provider route -> maximum concurrent requests (JSON object, 0/absent = unlimited). */
  limitsJson: Schema.string().default(LIMITS_EMPTY).volatile(),
  /** Fallback cap for providers missing from the map; 0 = unlimited. */
  defaultLimit: Schema.natural().max(MAX_LIMIT).default(0).volatile(),
  retryEnabled: Schema.boolean().default(true).volatile(),
  retryMinDelayMs: Schema.natural().max(MAX_DELAY_MS).default(50_000).volatile(),
  retryMaxDelayMs: Schema.natural().max(MAX_DELAY_MS).default(80_000).volatile(),
  /** 0 retries forever. The plugin only retries after every other policy declined. */
  retryMaxAttempts: Schema.natural().default(0).volatile(),
  /** Exact failure codes the takeover retries (JSON string array). */
  retryCodesJson: Schema.string().default(DEFAULT_RETRY_CODES_JSON).volatile(),
  /** Ignore the whitelist and retry every failure code. */
  retryAllCodes: Schema.boolean().default(false).volatile(),
  continueEnabled: Schema.boolean().default(true).volatile(),
  /** Follow-ups per failed turn before giving up. 0 means unlimited. */
  continueMaxAttempts: Schema.natural().default(6).volatile(),
  /** `ctx.subagents` provider used by the pool tools. */
  poolProvider: Schema.string().default('spawn'),
  poolDefaultProvider: Schema.string().default(''),
  poolDefaultModel: Schema.string().default(''),
  /** Provider route -> automatic compaction interval in completed steps. */
  stepLimitsJson: Schema.string().default(LIMITS_EMPTY).volatile(),
  compactionEnabled: Schema.boolean().default(true).volatile(),
  compactionFallbackProvider: Schema.string().default('').volatile(),
  compactionFallbackModel: Schema.string().default('').volatile(),
  /** Register one virtual provider that merges same-named models across relays. */
  aggregateEnabled: Schema.boolean().default(true).volatile(),
  aggregateProvider: Schema.string().default('relay'),
  /** JSON array of provider ids that may be aggregated; empty = all providers. */
  aggregateProvidersJson: Schema.string().default('').volatile(),
  /** JSON array of model ids that may be aggregated; empty = all models. */
  aggregateModelsJson: Schema.string().default('').volatile(),
})

/** Read a plain value or a volatile configuration reference. */
function ref(source, fallback) {
  if (source && typeof source.get === 'function') return source
  return { get: () => (source === undefined ? fallback : source), subscribe: () => () => {} }
}

function clampNumber(value, min, max, fallback) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function randomBetween(min, max) {
  if (max <= min) return min
  return Math.round(min + Math.random() * (max - min))
}

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      resolve(false)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function textBlock(text) {
  return [{ type: 'text', text }]
}

/**
 * The durable message DSH's own "Continue" action sends: an empty user message
 * tagged `retry`. It re-runs the failed generation without inventing prose.
 */
function nativeRetryMessage(requestId) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([]),
    source: Object.freeze({ kind: 'retry', rpcId: requestId }),
  })
}

function errorText(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

function safeParseNumberMap(json, max) {
  try {
    const parsed = JSON.parse(json === undefined || json === '' ? LIMITS_EMPTY : json)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const limits = {}
    for (const [provider, value] of Object.entries(parsed)) {
      const number = Number(value)
      if (!Number.isFinite(number)) continue
      limits[provider] = Math.max(0, Math.min(max, Math.trunc(number)))
    }
    return limits
  } catch {
    return {}
  }
}

function safeParseLimits(json) {
  return safeParseNumberMap(json, MAX_LIMIT)
}

/**
 * Parse an optional JSON string list. `null` means "not configured" (all
 * entries), while an explicit `[]` means "none selected".
 */
function parseOptionalList(json) {
  const text = typeof json === 'string' ? json.trim() : ''
  if (text === '') return null
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) return null
    return [...new Set(parsed.filter(value => typeof value === 'string' && value.trim() !== '').map(value => value.trim()))]
  } catch {
    return null
  }
}

/** Render one tool result as readable text for the model. */
function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

/**
 * Install the guard.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} rawConfig
 */
export async function apply(ctx, rawConfig = {}) {
  const stepHistory = await ctx.sessionProjections.register(stepProjection())
  const limitsJson = ref(rawConfig.limitsJson, LIMITS_EMPTY)
  const defaultLimit = ref(rawConfig.defaultLimit, 0)
  const retryEnabled = ref(rawConfig.retryEnabled, true)
  const retryMinDelayMs = ref(rawConfig.retryMinDelayMs, 50_000)
  const retryMaxDelayMs = ref(rawConfig.retryMaxDelayMs, 80_000)
  const retryMaxAttempts = ref(rawConfig.retryMaxAttempts, 0)
  const retryCodesJson = ref(rawConfig.retryCodesJson, DEFAULT_RETRY_CODES_JSON)
  const retryAllCodes = ref(rawConfig.retryAllCodes, false)
  const continueEnabled = ref(rawConfig.continueEnabled, true)
  const continueMaxAttempts = ref(rawConfig.continueMaxAttempts, 6)
  const poolProvider = typeof rawConfig.poolProvider === 'string' ? rawConfig.poolProvider : 'spawn'
  const poolDefaultProvider = typeof rawConfig.poolDefaultProvider === 'string' ? rawConfig.poolDefaultProvider : ''
  const poolDefaultModel = typeof rawConfig.poolDefaultModel === 'string' ? rawConfig.poolDefaultModel : ''
  const stepLimitsJson = ref(rawConfig.stepLimitsJson, LIMITS_EMPTY)
  const compactionEnabled = ref(rawConfig.compactionEnabled, true)
  const compactionFallbackProvider = ref(rawConfig.compactionFallbackProvider, '')
  const compactionFallbackModel = ref(rawConfig.compactionFallbackModel, '')
  const aggregateEnabled = ref(rawConfig.aggregateEnabled, true)
  const aggregateProvider = typeof rawConfig.aggregateProvider === 'string' && rawConfig.aggregateProvider !== ''
    ? rawConfig.aggregateProvider
    : 'relay'
  const aggregateProvidersJson = ref(rawConfig.aggregateProvidersJson, '')
  const aggregateModelsJson = ref(rawConfig.aggregateModelsJson, '')

  const lifetime = new AbortController()
  const timers = new Set()

  function trackTimer(fn, ms) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!lifetime.signal.aborted) fn()
    }, ms)
    timers.add(timer)
    return timer
  }

  ctx.effect(() => () => {
    lifetime.abort(new Error('relay-guard disposed'))
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }, 'relay-guard: timers')

  function gapMs() {
    const min = clampNumber(retryMinDelayMs.get(), 1_000, MAX_DELAY_MS, 50_000)
    const max = clampNumber(retryMaxDelayMs.get(), min, MAX_DELAY_MS, Math.max(min, 80_000))
    return randomBetween(min, max)
  }

  function retryCodeSet() {
    try {
      const parsed = JSON.parse(retryCodesJson.get() === '' ? DEFAULT_RETRY_CODES_JSON : retryCodesJson.get())
      if (Array.isArray(parsed)) {
        const codes = parsed.filter(code => typeof code === 'string' && code !== '')
        if (codes.length > 0) return new Set(codes)
      }
    } catch {
      // Fall through to the defaults.
    }
    return new Set(DEFAULT_RETRY_CODES)
  }

  // ---------------------------------------------------------------------------
  // 1. Provider request gate
  // ---------------------------------------------------------------------------

  const gates = new Map()

  function gateOf(provider) {
    let gate = gates.get(provider)
    if (gate === undefined) {
      gate = { active: 0, waiters: [], total: 0, rejected: 0 }
      gates.set(provider, gate)
    }
    return gate
  }

  function limitOf(provider) {
    const limits = safeParseLimits(limitsJson.get())
    const configured = limits[provider]
    const limit = configured === undefined ? clampNumber(defaultLimit.get(), 0, MAX_LIMIT, 0) : configured
    return limit <= 0 ? Infinity : limit
  }

  function admit(gate) {
    while (gate.waiters.length > 0) {
      const limit = limitOf(gate.waiters[0].provider)
      if (gate.active >= limit) return
      const waiter = gate.waiters.shift()
      waiter.signal?.removeEventListener('abort', waiter.onAbort)
      gate.active += 1
      gate.total += 1
      waiter.resolve(makeRelease(gate))
    }
    return
  }

  function makeRelease(gate) {
    let released = false
    return () => {
      if (released) return
      released = true
      gate.active -= 1
      admit(gate)
    }
  }

  function acquire(provider, signal) {
    const gate = gateOf(provider)
    if (gate.active < limitOf(provider)) {
      gate.active += 1
      gate.total += 1
      return Promise.resolve(makeRelease(gate))
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        provider,
        signal,
        resolve,
        reject,
        onAbort: () => {
          const index = gate.waiters.indexOf(waiter)
          if (index >= 0) gate.waiters.splice(index, 1)
          reject(signal?.reason instanceof Error
            ? signal.reason
            : new Error('relay-guard: model request cancelled while waiting for a provider slot'))
        },
      }
      gate.waiters.push(waiter)
      if (signal !== undefined) signal.addEventListener('abort', waiter.onAbort, { once: true })
    })
  }

  async function* gatedStream(provider, options, next) {
    const signal = options?.signal
    const release = await acquire(provider, signal)
    try {
      for await (const chunk of next()) yield chunk
    } finally {
      release()
    }
  }

  ctx.on('llm/stream', (options, next) => {
    const provider = options?.provider
    if (typeof provider !== 'string' || provider === '') return next()
    return gatedStream(provider, options, next)
  })

  // ---------------------------------------------------------------------------
  // 2. Retry takeover (DSH first) + 3. Continue failed turns
  // ---------------------------------------------------------------------------

  const retryState = new Map()
  const continueState = new Map()

  function resetRetry(sessionId) {
    retryState.delete(sessionId)
  }

  ctx.on('session/event', (session, event) => {
    if (event.type === 'assistant/message' || event.type === 'tool/result') {
      resetRetry(session.id)
      return
    }
    if (event.type === 'turn/start') {
      // New work supersedes any scheduled continuation.
      const state = continueState.get(session.id)
      if (state?.timer !== undefined) {
        clearTimeout(state.timer)
        state.timer = undefined
      }
      return
    }
    if (event.type !== 'turn/end') return
    const reason = event.data?.reason
    if (reason?.kind === 'completed') {
      resetRetry(session.id)
      continueState.delete(session.id)
      return
    }
    if (reason?.kind !== 'error') return
    scheduleContinue(session, event.data.turn, event.seq, reason.error)
  })

  function continueLimit() {
    return clampNumber(continueMaxAttempts.get(), 0, 10_000, 6)
  }

  function scheduleContinue(session, turn, failureSeq, failure) {
    if (continueEnabled.get() !== true) return
    const limit = continueLimit()
    if (limit !== 0) {
      const attempts = continueState.get(session.id)?.attempts ?? 0
      if (attempts >= limit) return
    }
    const previous = continueState.get(session.id)
    if (previous?.timer !== undefined) clearTimeout(previous.timer)
    const delay = gapMs()
    const timer = trackTimer(() => {
      const state = continueState.get(session.id)
      if (state !== undefined) state.timer = undefined
      continueTurn(session, turn, failureSeq, failure).catch((error) => {
        ctx.logger.warn('relay-guard: continuation failed for session %s: %s', session.id, errorText(error))
      })
    }, delay)
    continueState.set(session.id, {
      attempts: (previous?.attempts ?? 0) + 1,
      timer,
      turn,
    })
    ctx.logger.info(
      'relay-guard: session %s turn %s ended with %s; continuing in %sms',
      session.id, turn, failure?.code ?? 'error', delay,
    )
  }

  /**
   * Press DSH's own Continue action. The Host session controller is preferred:
   * it performs the same eligibility checks and admits the same empty
   * `retry` message the composer button sends. Compositions without that
   * controller fall back to the identical message under `runMaintenance`.
   */
  async function continueTurn(session, turn, failureSeq, failure) {
    const agent = ctx.agents.get(session.id)
    if (agent === undefined) return
    if (!lifetime.signal.aborted && agent.status !== 'idle') return
    const boundary = ctx.agents.turnBoundaryOf(session)
    if (boundary.openTurnStartSeq !== null) return
    if (boundary.lastTurn !== turn) return
    const requestId = randomUUID()
    const controller = ctx.get('sessionController')
    const isSubagent = session.header.origin === 'subagent'
    if (!isSubagent && typeof controller?.prompt === 'function') {
      try {
        await controller.prompt(
          { requestId, sessionId: session.id, mode: 'queue', content: [] },
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)]),
        )
        ctx.logger.info(
          'relay-guard: native continue admitted for %s after turn %s (seq %s, %s)',
          session.id, turn, failureSeq, failure?.code ?? 'error',
        )
        return
      } catch (error) {
        if (error?.code === 'session/agent-busy') {
          ctx.logger.info('relay-guard: native continue skipped for %s: no continuable failure left', session.id)
          return
        }
        ctx.logger.warn('relay-guard: native continue via the session controller failed for %s: %s', session.id, errorText(error))
      }
    }
    // Same admission as the controller, for compositions where it is absent or
    // cannot address this (for example a subagent tree).
    try {
      await agent.runMaintenance(async () => {
        if (agent.status !== 'idle' || lifetime.signal.aborted) return
        const current = ctx.agents.turnBoundaryOf(session)
        if (current.openTurnStartSeq !== null || current.lastTurn !== turn) return
        const continuation = session.getState('conversationContinuation')
        if (continuation !== undefined && continuation.value === null) return
        const inbox = agent.inbox
        if (inbox.nextTurn.length > 0 || inbox.nextStep.some(message => message.source?.kind === 'user')) return
        agent.followup(nativeRetryMessage(requestId))
      })
      ctx.logger.info(
        'relay-guard: native continue admitted directly for %s after turn %s (seq %s, %s)',
        session.id, turn, failureSeq, failure?.code ?? 'error',
      )
    } catch (error) {
      ctx.logger.warn('relay-guard: direct native continue failed for %s: %s', session.id, errorText(error))
    }
  }

  ctx.on('agent/request-error', async (payload, next) => {
    let downstream
    try {
      downstream = await next()
    } catch (error) {
      ctx.logger.warn('relay-guard: downstream request recovery failed: %s', errorText(error))
      downstream = undefined
    }
    if (downstream?.kind === 'retry') return downstream
    if (retryEnabled.get() !== true) return downstream
    if (lifetime.signal.aborted || payload.signal.aborted) return downstream
    if (!isRetryableFailure(payload.failure?.code, payload.failure?.message, {
      retryAll: retryAllCodes.get() === true,
      codes: retryCodeSet(),
    })) {
      ctx.logger.info(
        'relay-guard: %s/%s failure code %s is outside the retry whitelist; leaving it terminal',
        payload.agent.id, payload.provider, payload.failure?.code ?? 'UNKNOWN',
      )
      return downstream
    }

    const attempts = retryState.get(payload.agent.id)?.attempts ?? 0
    const maxAttempts = clampNumber(retryMaxAttempts.get(), 0, 10_000, 0)
    if (maxAttempts !== 0 && attempts >= maxAttempts) return downstream

    const delay = gapMs()
    retryState.set(payload.agent.id, { attempts: attempts + 1 })
    ctx.logger.info(
      'relay-guard: no downstream retry for %s/%s code=%s; taking over in %sms (attempt %s)',
      payload.agent.id, payload.provider, payload.failure?.code ?? 'error', delay, attempts + 1,
    )
    const completed = await sleep(delay, AbortSignal.any([payload.signal, lifetime.signal]))
    if (!completed || lifetime.signal.aborted || payload.signal.aborted) return downstream
    return { kind: 'retry' }
  })

  // ---------------------------------------------------------------------------
  // 4. Provider-aware step compaction
  // ---------------------------------------------------------------------------

  const stepState = new WeakMap()
  const stepOverrides = new Map()
  const upstreamBySession = new Map()
  const statusUI = await createCompactionStatus(ctx, statusSnapshot)

  function statusSnapshot(agent) {
    const state = stepStateOf(agent.session)
    return {
      sessionId: agent.id, provider: effectiveProviderOf(agent) ?? null,
      override: stepOverrides.get(agent.id) ?? null, effectiveThreshold: stepLimitOf(agent),
      completedSteps: state.completed, stepsSinceCompaction: state.completed - state.compactedAt,
      turns: state.turns, endedTurns: state.endedTurns, turnSteps: state.turnSteps, inTurn: state.inTurn,
      checkpoints: state.checkpoints, compactionEnabled: compactionEnabled.get() === true,
      engineAvailable: typeof compactionEngineOf(agent)?.compactRegion === 'function',
      activeCompaction: state.activeCompaction || state.busy, lastCompactionSeq: state.lastCompactionSeq,
      lastOutcome: state.lastOutcome, lastError: state.lastError, retryAtStep: state.retryAt,
      metrics: statusUI.metrics(agent.session),
      fallbackModel: fallbackRoute(compactionFallbackProvider.get(), compactionFallbackModel.get()),
      lastCompactionUsedFallback: state.lastCompactionUsedFallback ?? false,
    }
  }

  function stepStateOf(session) {
    let state = stepState.get(session)
    if (state === undefined) {
      state = { retryAt: 0, busy: false, lastOutcome: null, lastError: null, lastSeenCompaction: null }
      stepState.set(session, state)
    }
    const history = stepHistory.stateOf(session)
    if (history.lastCompactionSeq !== state.lastSeenCompaction) {
      state.lastSeenCompaction = history.lastCompactionSeq
      state.retryAt = 0
      state.lastOutcome = 'compacted'
      state.lastError = null
    }
    Object.assign(state, history)
    return state
  }

  function effectiveProviderOf(agent, selection = agent?.model?.current?.()) {
    const provider = selection?.provider
    if (provider === aggregateProvider) {
      const recorded = stepHistory.stateOf(agent.session).upstream
      return upstreamBySession.get(agent.id)
        ?? (typeof recorded === 'string' && recorded !== aggregateProvider ? recorded : undefined)
    }
    return provider
  }

  function stepLimitOf(agent, selection) {
    if (compactionEnabled.get() !== true) return 0
    const override = stepOverrides.get(agent.id)
    if (override !== undefined) return override
    const selected = selection ?? agent?.model?.current?.()
    const provider = effectiveProviderOf(agent, selected)
    if (provider === undefined && selected?.provider === aggregateProvider) {
      const limits = safeParseNumberMap(stepLimitsJson.get(), 100_000)
      const selectedProviders = parseOptionalList(aggregateProvidersJson.get())
      const candidates = (selectedProviders ?? Object.keys(limits))
        .map(id => limits[id] ?? 0)
        .filter(value => value > 0)
      return candidates.length === 0 ? 0 : Math.min(...candidates)
    }
    if (provider === undefined) return 0
    return safeParseNumberMap(stepLimitsJson.get(), 100_000)[provider] ?? 0
  }

  function compactionEngineOf(agent) {
    try {
      const presets = ctx.get('agentPresets')
      const scoped = presets?.serviceFor?.(agent, 'compaction')
      if (scoped !== undefined) return scoped
    } catch (error) {
      ctx.logger.warn('relay-guard: could not resolve preset compaction: %s', errorText(error))
    }
    return agent.ctx?.get?.('compaction') ?? ctx.get('compaction')
  }

  function compactionNote(agent, state, outcome, message = null) {
    if (state.lastOutcome !== outcome || state.lastError !== message) {
      const level = outcome === 'engine-unavailable' || outcome === 'failed' ? 'warn' : 'info'
      ctx.logger[level]('relay-guard: step compaction %s for %s%s', outcome, agent.id, message ? `: ${message}` : '')
    }
    state.lastOutcome = outcome
    state.lastError = message
    statusUI.changed(agent.session)
  }

  ctx.effect(() => {
    const notify = () => {
      for (const agent of ctx.agents.list()) statusUI.changed(agent.session)
    }
    const subscriptions = [compactionEnabled, stepLimitsJson, aggregateProvidersJson,
      compactionFallbackProvider, compactionFallbackModel]
      .filter(field => typeof field.subscribe === 'function').map(field => field.subscribe(notify))
    return () => subscriptions.forEach(dispose => dispose())
  }, 'relay-guard: status configuration')

  async function compactBeforeStep(agent, signal, selection, idle = false) {
    if (compactionEnabled.get() !== true) return
    if (lifetime.signal.aborted || signal?.aborted) return
    const state = stepStateOf(agent.session)
    if (state.busy) return
    const threshold = stepLimitOf(agent, selection)
    if (threshold <= 0) return
    if (state.completed - state.compactedAt < threshold) return
    if (state.open || !state.ready) return
    if (state.activeCompaction) {
      compactionNote(agent, state, 'already-running')
      return
    }
    if (state.completed < state.retryAt) return
    const engine = compactionEngineOf(agent)
    if (typeof engine?.compactRegion !== 'function' || (idle && typeof engine?.compactNow !== 'function')) {
      compactionNote(agent, state, 'engine-unavailable', 'Enable a compaction backend in this Agent preset')
      return
    }
    const session = agent.session
    const range = idle ? null : selectStepCompactionRange(session, state.last?.reply)
    if (!idle && range === null) {
      compactionNote(agent, state, 'no-safe-range')
      state.retryAt = state.completed + 2
      return
    }
    state.busy = true
    state.lastCompactionUsedFallback = false
    const before = session.surface.replaceGeneration
    const abort = AbortSignal.any([lifetime.signal, ...(signal ? [signal] : [])])
    try {
      await statusUI.attempted(session)
      abort.throwIfAborted()
      const run = backend => idle ? backend.compactNow(agent, abort)
        : backend.compactRegion(range.start, range.end, agent, abort)
      const route = fallbackRoute(compactionFallbackProvider.get(), compactionFallbackModel.get())
      const { result, usedFallback } = await compactWithFallback({
        primary: () => run(engine), route, session, signal: abort,
        isLocked: () => stepHistory.stateOf(session).activeCompaction,
        onFallback: async error => {
          state.lastCompactionUsedFallback = true
          compactionNote(agent, state, 'fallback', errorText(error))
          await statusUI.attempted(session)
        },
        fallback: () => withFallbackEngine(ctx, route, engine.config, run),
      })
      state.lastCompactionUsedFallback = usedFallback
      if (result && session.surface.replaceGeneration > before) {
        stepStateOf(session)
        state.retryAt = 0
        compactionNote(agent, state, 'compacted')
        await statusUI.succeeded(session, state.lastCompactionSeq)
        ctx.logger.info(
          'relay-guard: step compaction for %s at step %s (provider %s)',
          agent.id, state.completed, effectiveProviderOf(agent, selection) ?? 'unknown',
        )
      } else {
        compactionNote(agent, state, 'no-replacement')
        state.retryAt = state.completed + 2
      }
    } catch (error) {
      if (abort.aborted) throw error
      state.retryAt = state.completed + 3
      compactionNote(agent, state, 'failed', errorText(error))
    } finally {
      state.busy = false
      statusUI.changed(session)
    }
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    await compactBeforeStep(payload.agent, payload.signal, payload.modelSelection)
    return decision
  })

  ctx.on('agent/status', ({ agent, status }) => {
    if (status !== 'idle' || lifetime.signal.aborted) return
    void compactBeforeStep(agent, lifetime.signal, undefined, true).catch(error => {
      if (!lifetime.signal.aborted) ctx.logger.warn('relay-guard: idle compaction failed: %s', errorText(error))
    })
  })

  // ---------------------------------------------------------------------------
  // 5. Provider-aware subagent pool
  // ---------------------------------------------------------------------------

  let catalog = { at: 0, providers: [], models: new Map(), failures: new Map() }
  let aggregate = { at: 0, models: [], byModel: new Map() }

  function aggregateAllowsProvider(provider) {
    const list = parseOptionalList(aggregateProvidersJson.get())
    return list === null || list.includes(provider)
  }

  function aggregateAllowsModel(model) {
    const list = parseOptionalList(aggregateModelsJson.get())
    return list === null || list.includes(model)
  }

  function aggregateSelection() {
    return {
      providers: parseOptionalList(aggregateProvidersJson.get()),
      models: parseOptionalList(aggregateModelsJson.get()),
    }
  }

  function resetAggregateCache() {
    aggregate = { at: 0, models: [], byModel: new Map() }
  }

  async function refreshCatalog(force = false) {
    if (!force && Date.now() - catalog.at < CATALOG_TTL_MS && catalog.providers.length > 0) return catalog
    const providers = ctx.llm.listProviders()
      .filter(provider => provider.id !== aggregateProvider)
      .map(provider => ({ id: provider.id, name: provider.name }))
    const models = new Map()
    const failures = new Map()
    for (const provider of providers) {
      try {
        models.set(provider.id, await ctx.llm.listModels(provider.id))
      } catch (error) {
        failures.set(provider.id, errorText(error))
      }
    }
    catalog = { at: Date.now(), providers, models, failures }
    aggregate = { at: 0, models: [], byModel: new Map() }
    return catalog
  }

  async function refreshAggregate(force = false) {
    await refreshCatalog(false).catch(() => catalog)
    if (!force && Date.now() - aggregate.at < CATALOG_TTL_MS && aggregate.models.length > 0) return aggregate
    const byModel = new Map()
    for (const provider of catalog.providers) {
      if (!aggregateAllowsProvider(provider.id)) continue
      for (const model of catalog.models.get(provider.id) ?? []) {
        if (!aggregateAllowsModel(model.id)) continue
        let entry = byModel.get(model.id)
        if (entry === undefined) {
          entry = { id: model.id, name: model.name, providers: [], contexts: [], efforts: new Map(), defaultEffort: undefined }
          byModel.set(model.id, entry)
        }
        entry.providers.push(provider.id)
        try {
          const info = await ctx.llm.resolveModelInfo(provider.id, model.id)
          if (Number.isFinite(info?.context?.contextWindow)) entry.contexts.push(info.context.contextWindow)
          for (const effort of info?.reasoning?.efforts ?? []) {
            if (!entry.efforts.has(effort.id)) entry.efforts.set(effort.id, effort)
          }
          if (entry.defaultEffort === undefined && info?.reasoning?.defaultEffort !== undefined) {
            entry.defaultEffort = info.reasoning.defaultEffort
          }
          if (model.name !== undefined && model.name !== '') entry.name = model.name
        } catch {
          // One route without metadata still participates in routing.
        }
      }
    }
    const models = []
    for (const entry of byModel.values()) {
      models.push({
        provider: aggregateProvider,
        id: entry.id,
        name: entry.name,
        ...entry.contexts.length === 0 ? {} : { description: `${entry.providers.length} relays` },
      })
    }
    aggregate = { at: Date.now(), models, byModel }
    return aggregate
  }

  function catalogHasModel(provider, model) {
    const models = catalog.models.get(provider)
    return models === undefined ? false : models.some(entry => entry.id === model)
  }

  const providerCooldown = new Map()

  function providerLoadRatio(provider) {
    const limit = limitOf(provider)
    const active = gateOf(provider).active + childActiveOf(provider)
    return limit === Infinity ? active / 1000 : active / limit
  }

  function upstreamCandidates(model) {
    const now = Date.now()
    if (!aggregateAllowsModel(model)) return []
    const ids = catalog.providers
      .map(provider => provider.id)
      .filter(provider => aggregateAllowsProvider(provider) && catalogHasModel(provider, model))
    const healthy = ids.filter(provider => (providerCooldown.get(provider) ?? 0) <= now)
    const pool = healthy.length > 0 ? healthy : ids
    return pool.sort((left, right) => providerLoadRatio(left) - providerLoadRatio(right))
  }

  async function* aggregateStream(options) {
    await refreshCatalog(false).catch(() => catalog)
    let candidates = upstreamCandidates(options.model)
    if (candidates.length === 0) {
      await refreshCatalog(true).catch(() => catalog)
      candidates = upstreamCandidates(options.model)
    }
    if (candidates.length === 0) {
      throw new Error(`relay-guard: no selected relay lists model "${options.model}" in the aggregate selection`)
    }
    let lastError
    for (const provider of candidates.slice(0, 4)) {
      if (options.signal?.aborted) return
      let emitted = false
      try {
        const stream = ctx.llm.stream({ ...options, provider, model: options.model })
        for await (const chunk of stream) {
          if (chunk.type === 'finish' && chunk.reason.kind !== 'stop') {
            if (!emitted) {
              lastError = chunk.reason.failure
              providerCooldown.set(provider, Date.now() + 60_000)
              break
            }
            yield chunk
            return
          }
          if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta'
            || chunk.type === 'tool-call-delta' || chunk.type === 'block-end') {
            emitted = true
          }
          yield chunk
        }
        if (!emitted && lastError !== undefined) continue
        if (options.sessionId !== undefined) upstreamBySession.set(String(options.sessionId), provider)
        return
      } catch (error) {
        if (emitted || options.signal?.aborted) throw error
        lastError = error
        providerCooldown.set(provider, Date.now() + 60_000)
      }
    }
    if (lastError !== undefined) throw lastError
    throw new Error('relay-guard: every relay offering this model failed')
  }

  const aggregateAdapter = {
    providerInfo(provider) {
      return { id: provider, name: 'Relay pool (aggregated)' }
    },
    providerRetryPolicy() {
      return {
        mode: 'normal',
        maxRetries: 3,
        retryableCodes: [
          'EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT',
          'STREAM_CLOSED', 'MALFORMED_RESPONSE', 'PI_AI_ERROR', 'UNKNOWN',
        ],
        initialDelayMs: 50_000,
        maxDelayMs: 80_000,
        jitterRatio: 0.2,
      }
    },
    imageRequestTarget(_provider, _model, image) {
      return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }
    },
    imageRequestPricing() {
      // Virtual routes have no single image tariff. Match LlmAdapter's default
      // so tokenMeter can price durable aggregate history without throwing.
      return undefined
    },
    async listModels() {
      const fresh = await refreshAggregate(false)
      return fresh.models
    },
    async resolveModel(provider, model) {
      let entry = aggregate.byModel.get(model)
      if (entry === undefined) {
        entry = (await refreshAggregate(true)).byModel.get(model)
      }
      if (entry === undefined) return { provider, id: model, name: model }
      const contextWindow = entry.contexts.length === 0 ? undefined : Math.min(...entry.contexts)
      return {
        provider,
        id: model,
        name: entry.name,
        ...contextWindow === undefined ? {} : { context: { contextWindow } },
        ...entry.efforts.size === 0 ? {} : {
          reasoning: {
            efforts: [...entry.efforts.values()],
            ...entry.defaultEffort === undefined ? {} : { defaultEffort: entry.defaultEffort },
          },
        },
      }
    },
    async prepareCall(provider, model, signal) {
      return {
        model: await aggregateAdapter.resolveModel(provider, model, signal),
        stream: options => aggregateStream(options),
      }
    },
    stream(options) {
      return aggregateStream(options)
    },
  }

  const pool = {
    tasks: new Map(),
    queue: [],
    activeByProvider: new Map(),
    sequence: 0,
    pumpTimer: undefined,
    pumping: false,
  }

  function childLimitOf(provider) {
    return limitOf(provider)
  }

  function childActiveOf(provider) {
    return pool.activeByProvider.get(provider) ?? 0
  }

  function reserveChild(provider) {
    pool.activeByProvider.set(provider, childActiveOf(provider) + 1)
  }

  function releaseChild(provider) {
    const next = childActiveOf(provider) - 1
    if (next <= 0) pool.activeByProvider.delete(provider)
    else pool.activeByProvider.set(provider, next)
  }

  function schedulePump(delay = 0) {
    if (pool.queue.length === 0) return
    if (pool.pumpTimer !== undefined) return
    pool.pumpTimer = trackTimer(() => {
      pool.pumpTimer = undefined
      void pump()
    }, delay)
  }

  function providerOrder() {
    return catalog.providers
      .map(provider => provider.id)
      .sort((left, right) => {
        const leftRatio = childActiveOf(left) / (childLimitOf(left) === Infinity ? 1000 : childLimitOf(left))
        const rightRatio = childActiveOf(right) / (childLimitOf(right) === Infinity ? 1000 : childLimitOf(right))
        return leftRatio - rightRatio
      })
  }

  function chooseProvider(task) {
    if (task.provider !== undefined) return task.provider
    const model = task.model
    const candidates = providerOrder().filter(provider => (
      (model === undefined || catalogHasModel(provider, model))
      && childActiveOf(provider) < childLimitOf(provider)
    ))
    if (candidates.length > 0) return candidates[0]
    if (model !== undefined) {
      const known = catalog.providers.map(provider => provider.id).find(provider => catalogHasModel(provider, model))
      if (known !== undefined) return known
    }
    const parentSelection = task.parent?.model?.current?.()
    if (typeof parentSelection?.provider === 'string' && parentSelection.provider !== '') return parentSelection.provider
    return poolDefaultProvider === '' ? undefined : poolDefaultProvider
  }

  function chooseModel(task) {
    if (task.model !== undefined) return task.model
    if (poolDefaultModel !== '') return poolDefaultModel
    const parentSelection = task.parent?.model?.current?.()
    return typeof parentSelection?.model === 'string' && parentSelection.model !== '' ? parentSelection.model : undefined
  }

  function chooseEffort(task) {
    if (task.reasoning_effort !== undefined && task.reasoning_effort !== '') return task.reasoning_effort
    return undefined
  }

  function taskView(task) {
    return {
      id: task.id,
      state: task.state,
      label: task.label,
      attempts: task.attempts,
      ...(task.provider === undefined ? {} : { provider: task.provider }),
      ...(task.model === undefined ? {} : { model: task.model }),
      ...(task.childName === undefined ? {} : { child: task.childName }),
      ...(task.error === undefined ? {} : { error: task.error }),
      ...(task.queuedAt === undefined ? {} : { queuedAt: task.queuedAt }),
    }
  }

  async function pump() {
    if (pool.pumping || lifetime.signal.aborted) return
    pool.pumping = true
    try {
      await refreshCatalog(false).catch(() => catalog)
      for (const task of [...pool.queue]) {
        if (task.state !== 'queued') continue
        if (ctx.agents.get(task.parent.id) !== task.parent) {
          finishTask(task, 'failed', 'the delegating agent is no longer live')
          continue
        }
        const provider = chooseProvider(task)
        if (provider === undefined) continue
        if (childActiveOf(provider) >= childLimitOf(provider)) continue
        const subagents = ctx.get('subagents')
        if (subagents === undefined) {
          finishTask(task, 'failed', 'the subagents service is unavailable')
          continue
        }
        if (typeof subagents.capacityOf === 'function') {
          const capacity = subagents.capacityOf(task.parent)
          if (capacity.running >= capacity.limit) continue
        }
        const model = chooseModel(task)
        if (model === undefined) {
          finishTask(task, 'failed', 'no model selected and the parent has no current model')
          continue
        }
        pool.queue = pool.queue.filter(entry => entry !== task)
        task.state = 'starting'
        task.provider = provider
        task.model = model
        reserveChild(provider)
        startTask(task, provider, model).catch((error) => {
          releaseChild(provider)
          finishTask(task, 'failed', errorText(error))
        })
      }
    } finally {
      pool.pumping = false
    }
    if (pool.queue.some(task => task.state === 'queued')) schedulePump(PUMP_INTERVAL_MS)
  }

  function finishTask(task, state, error) {
    task.state = state
    task.finishedAt = Date.now()
    if (error !== undefined) task.error = error
    pool.queue = pool.queue.filter(entry => entry !== task)
  }

  async function startTask(task, provider, model) {
    const subagents = ctx.get('subagents')
    if (subagents === undefined) throw new Error('the subagents service is unavailable')
    if (task.explicitModel === true) {
      try {
        await ctx.llm.resolveModelInfo(provider, model)
      } catch (error) {
        throw new Error(`model route ${provider}/${model} rejected: ${errorText(error)}`)
      }
    }
    const controller = new AbortController()
    task.controller = controller
    const agentOptions = { provider, model }
    const effort = chooseEffort(task)
    if (effort !== undefined) agentOptions.reasoningEffort = effort
    const activation = await subagents.startActivation({
      provider: poolProvider,
      label: task.label,
      ...(task.name === undefined ? {} : { name: task.name }),
      prompt: textBlock(task.prompt),
      parent: task.parent,
      agentOptions,
      signal: controller.signal,
      delivery: 'parent',
    })
    if (task.state === 'cancelled') {
      await activation.dispose()
      releaseChild(provider)
      return
    }
    task.childId = activation.childId
    task.childName = activation.name
    task.state = 'running'
    activation.result.then(
      (result) => {
        releaseChild(provider)
        finishTask(task, result?.stopReason === 'completed' ? 'completed' : 'failed',
          result?.diagnostic ?? (result?.stopReason === 'completed' ? undefined : `stopped: ${result?.stopReason ?? 'unknown'}`))
        schedulePump()
      },
      (error) => {
        releaseChild(provider)
        finishTask(task, 'failed', errorText(error))
        schedulePump()
      },
    )
  }

  function enqueueTask(input, parent) {
    const id = `task-${++pool.sequence}`
    const task = {
      id,
      prompt: String(input.prompt ?? ''),
      label: typeof input.description === 'string' && input.description !== ''
        ? input.description
        : `pool task ${id}`,
      name: typeof input.name === 'string' && input.name !== '' ? input.name : undefined,
      provider: typeof input.provider === 'string' && input.provider !== '' ? input.provider : undefined,
      model: typeof input.model === 'string' && input.model !== '' ? input.model : undefined,
      reasoning_effort: typeof input.reasoning_effort === 'string' && input.reasoning_effort !== ''
        ? input.reasoning_effort
        : undefined,
      explicitModel: typeof input.provider === 'string' || typeof input.model === 'string',
      parent,
      state: 'queued',
      attempts: 1,
      queuedAt: Date.now(),
    }
    if (task.prompt.trim() === '') throw new Error('a pool task needs a non-empty prompt')
    pool.tasks.set(id, task)
    // A second assistant message may have queued much more than the tree can
    // run; cap history so status stays small.
    if (pool.tasks.size > 200) {
      for (const [key, value] of pool.tasks) {
        if (pool.tasks.size <= 150) break
        if (value.state === 'completed' || value.state === 'failed') pool.tasks.delete(key)
      }
    }
    pool.queue.push(task)
    schedulePump()
    return task
  }

  function poolStatus() {
    const stepLimits = safeParseNumberMap(stepLimitsJson.get(), 100_000)
    const providerIds = new Set([
      ...catalog.providers.map(provider => provider.id),
      ...Object.keys(safeParseLimits(limitsJson.get())),
      ...Object.keys(stepLimits),
      ...gates.keys(),
      ...pool.activeByProvider.keys(),
    ])
    return {
      limits: safeParseLimits(limitsJson.get()),
      stepLimits,
      defaultLimit: clampNumber(defaultLimit.get(), 0, MAX_LIMIT, 0),
      providers: [...providerIds].sort().map(provider => ({
        provider,
        limit: limitOf(provider) === Infinity ? 0 : limitOf(provider),
        stepLimit: stepLimits[provider] ?? 0,
        activeRequests: gateOf(provider).active,
        waitingRequests: gateOf(provider).waiters.length,
        requests: gateOf(provider).total,
        activeChildren: childActiveOf(provider),
      })),
      queue: pool.queue.map(task => ({ id: task.id, label: task.label, provider: task.provider ?? 'auto', model: task.model ?? 'auto' })),
      tasks: [...pool.tasks.values()]
        .filter(task => task.state !== 'completed' || Date.now() - (task.finishedAt ?? 0) < TASK_RETENTION_MS)
        .map(taskView)
        .slice(-50),
      retry: {
        enabled: retryEnabled.get() === true,
        minDelayMs: clampNumber(retryMinDelayMs.get(), 1_000, MAX_DELAY_MS, 50_000),
        maxDelayMs: clampNumber(retryMaxDelayMs.get(), 1_000, MAX_DELAY_MS, 80_000),
        maxAttempts: clampNumber(retryMaxAttempts.get(), 0, 10_000, 0),
        allCodes: retryAllCodes.get() === true,
        codes: [...retryCodeSet()],
        patterns: ['HTTP_5xx', 'HTTP_429'],
      },
      continue: {
        enabled: continueEnabled.get() === true,
        maxAttempts: continueLimit(),
      },
      nativeContinue: {
        sessionController: typeof ctx.get('sessionController')?.prompt === 'function',
      },
      compaction: {
        enabled: compactionEnabled.get() === true,
      },
      aggregate: {
        enabled: aggregateEnabled.get() !== false,
        provider: aggregateProvider,
        ...aggregateSelection(),
        models: aggregate.models.map(model => model.id),
      },
    }
  }

  // ---------------------------------------------------------------------------
  // Tools
  // ---------------------------------------------------------------------------

  const statusTool = {
    name: 'relay_guard_status',
    description:
      'Show relay-guard state: per-provider request/child limits and live usage, queued subagent tasks, '
      + 'and the current retry/continue policy. Use it before fanning out work so you know which relay has free capacity.',
    parameters: {},
    output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
    isConcurrencySafe: () => true,
    host: 'independent',
    async execute() {
      return poolStatus()
    },
  }

  const modelsTool = {
    name: 'relay_guard_models',
    description:
      'List every configured relay provider and the models it advertises, plus per-provider limits and live usage. '
      + 'This reads the real adapters, so it also works when the default subagent model picker cannot resolve a model. '
      + 'Pass refresh=true to bypass the five-minute cache.',
    parameters: {
      refresh: {
        type: 'boolean',
        description: 'Refresh provider catalogs now instead of using the cache.',
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
    isConcurrencySafe: () => true,
    host: 'independent',
    async execute(args) {
      const fresh = await refreshCatalog(args?.refresh === true)
      const merged = await refreshAggregate(false).catch(() => aggregate)
      const stepLimits = safeParseNumberMap(stepLimitsJson.get(), 100_000)
      return {
        providers: fresh.providers.map((provider) => {
          const usage = poolStatus().providers.find(row => row.provider === provider.id)
          return {
            provider: provider.id,
            name: provider.name,
            limit: usage?.limit ?? 0,
            stepLimit: stepLimits[provider.id] ?? 0,
            activeRequests: usage?.activeRequests ?? 0,
            activeChildren: usage?.activeChildren ?? 0,
            models: (fresh.models.get(provider.id) ?? []).map(model => ({ id: model.id, name: model.name })),
            ...(fresh.failures.has(provider.id) ? { error: fresh.failures.get(provider.id) } : {}),
          }
        }),
        aggregate: {
          enabled: aggregateEnabled.get() !== false,
          provider: aggregateProvider,
          ...aggregateSelection(),
          models: merged.models.map(model => model.id),
        },
      }
    },
  }

  ctx.effect(() => ctx.tools.register(statusTool), 'relay-guard: status tool')
  ctx.effect(() => ctx.tools.register(modelsTool), 'relay-guard: models tool')

  ctx.inject(['subagents'], (child) => {
    const runTool = {
      name: 'relay_guard_run',
      description:
        'Queue subagent tasks on the relay pool. Each task starts when its provider has a free slot and the tree has '
        + 'capacity, so a large fan-out waits instead of hitting relay concurrency limits. The call returns immediately; '
        + 'completion notices arrive as each child finishes. Omit provider to spread tasks across relays that list the '
        + 'same model; omit model to use the pool default or the parent model.',
      parameters: {
        tasks: {
          type: 'array',
          required: true,
          description: 'Tasks to queue. Each item needs a self-contained prompt.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              prompt: { type: 'string', required: true, description: 'The complete, self-contained task for the subagent.' },
              description: { type: 'string', description: 'Short task label for display and completion notices.' },
              name: { type: 'string', description: 'Optional subagent name: lower-case letters, digits, hyphens, starting with a letter.' },
              provider: { type: 'string', description: 'Relay provider id. Omit to let the pool choose by free capacity and model.' },
              model: { type: 'string', description: 'Model id. Omit for the pool default or the parent model.' },
              reasoning_effort: { type: 'string', description: 'Reasoning effort id; requires a provider/model for that model.' },
            },
          },
        },
        wait: {
          type: 'boolean',
          description: 'Reserved; the pool always dispatches in the background.',
        },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      isConcurrencySafe: () => true,
      host: 'independent',
      async execute(args, exec) {
        const parent = exec.agent
        if (parent === undefined) throw new Error('relay_guard_run requires a calling agent')
        const inputs = Array.isArray(args?.tasks) ? args.tasks : []
        if (inputs.length === 0) throw new Error('relay_guard_run needs at least one task')
        const tasks = inputs.map(input => enqueueTask(input, parent).id)
        schedulePump()
        return {
          queued: tasks.length,
          tasks: tasks.map(id => taskView(pool.tasks.get(id))),
          queue: pool.queue.length,
          limits: poolStatus().providers,
        }
      },
    }

    const taskStatusTool = {
      name: 'relay_guard_task',
      description:
        'Inspect queued and running relay-pool subagent tasks, or cancel one by id. Cancelling stops a running child and '
        + 'drops a queued task.',
      parameters: {
        id: { type: 'string', description: 'Task id to cancel. Omit to list tasks.' },
        cancel: { type: 'boolean', description: 'Cancel the named task instead of listing.' },
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
      isConcurrencySafe: () => false,
      host: 'independent',
      async execute(args) {
        if (args?.cancel === true && typeof args.id === 'string') {
          const task = pool.tasks.get(args.id)
          if (task === undefined) throw new Error(`unknown task "${args.id}"`)
          if (task.state === 'running') {
            task.controller?.abort(new Error('cancelled by relay_guard_task'))
            task.state = 'cancelled'
          } else if (task.state === 'queued' || task.state === 'starting') {
            finishTask(task, 'cancelled', 'cancelled by relay_guard_task')
          }
          return { cancelled: task.id, state: task.state }
        }
        return { tasks: [...pool.tasks.values()].map(taskView).slice(-50), queue: pool.queue.length }
      },
    }

    child.effect(() => ctx.tools.register(runTool), 'relay-guard: run tool')
    child.effect(() => ctx.tools.register(taskStatusTool), 'relay-guard: task tool')
  })

  const stepsTool = {
    name: 'relay_guard_steps',
    description:
      'Read or change the automatic step-compaction rule for this conversation. The provider-level rule from Settings '
      + 'is the default; a per-conversation value overrides it. Compaction runs before the next model step once the '
      + 'threshold is reached, so a relay with a hard step budget stays inside it.',
    parameters: {
      action: {
        type: 'string',
        description: 'status (default), set, or off.',
      },
      steps: {
        type: 'number',
        description: 'Positive step interval for action=set.',
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: renderJson },
    isConcurrencySafe: () => true,
    host: 'independent',
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error('relay_guard_steps requires a calling agent')
      const action = typeof args?.action === 'string' ? args.action : 'status'
      if (action === 'off') {
        stepOverrides.set(agent.id, 0)
      } else if (action === 'set') {
        const steps = clampNumber(args?.steps, 1, 100_000, 0)
        if (steps <= 0) throw new Error('steps must be a positive integer')
        stepOverrides.set(agent.id, steps)
      }
      if (action !== 'status') statusUI.changed(agent.session)
      return { action, ...statusSnapshot(agent) }
    },
  }

  ctx.effect(() => ctx.tools.register(stepsTool), 'relay-guard: steps tool')

  ctx.inject(['commands'], (child) => {
    const describeStepRule = (agent) => {
      const state = stepStateOf(agent.session)
      const threshold = stepLimitOf(agent)
      const provider = effectiveProviderOf(agent) ?? '未知'
      return `中转站守护：当前供应商 ${provider}，按步压缩阈值 ${threshold > 0 ? `${threshold} 步` : '关闭'}，`
        + `已完成 ${state.completed} 步，距上次压缩 ${state.completed - state.compactedAt} 步。`
        + `压缩后端：${typeof compactionEngineOf(agent)?.compactRegion === 'function' ? '可用' : '不可用'}；`
        + `最近状态：${state.activeCompaction ? '压缩中' : state.lastOutcome ?? '等待阈值'}。`
    }
    child.effect(() => child.commands.register({
      name: 'relayguard',
      description: '查看或设置当前会话的按步压缩阈值（覆盖供应商默认值）',
      input: { hint: '100 每 100 步压缩 · status 查看 · off 关闭 · help 帮助' },
      handler({ agent, rawInput }) {
        const input = String(rawInput ?? '').trim()
        if (input === '' || input === 'status') return { kind: 'success', text: describeStepRule(agent) }
        if (input === 'help') {
          return {
            kind: 'success',
            text: '用法：/relayguard 100 设置每 100 步压缩；/relayguard status 查看；/relayguard off 关闭当前会话按步压缩。',
          }
        }
        if (input === 'off' || input === '0') {
          stepOverrides.set(agent.id, 0)
          statusUI.changed(agent.session)
          return { kind: 'success', text: `已关闭当前会话的按步压缩覆盖。\n${describeStepRule(agent)}` }
        }
        const requested = input.startsWith('set ') ? input.slice(4).trim() : input
        const steps = clampNumber(requested, 1, 100_000, 0)
        if (steps <= 0) return { kind: 'error', text: `无法识别“${input}”。用 /relayguard help 查看用法。` }
        stepOverrides.set(agent.id, steps)
        statusUI.changed(agent.session)
        return { kind: 'success', text: `已设置当前会话每 ${steps} 步压缩。\n${describeStepRule(agent)}` }
      },
    }), 'relay-guard: command')
  })

  let aggregateHandle
  function announceAggregateSelection() {
    resetAggregateCache()
    if (aggregateHandle !== undefined) {
      try {
        aggregateHandle.replace([aggregateProvider], aggregateAdapter)
      } catch (error) {
        ctx.logger.warn('relay-guard: could not announce aggregate selection change: %s', errorText(error))
      }
    }
  }
  function syncAggregate() {
    const wanted = aggregateEnabled.get() !== false
    if (wanted && aggregateHandle === undefined) {
      try {
        aggregateHandle = ctx.llm.registerAdapter([aggregateProvider], aggregateAdapter)
      } catch (error) {
        ctx.logger.warn('relay-guard: aggregated provider "%s" not registered: %s', aggregateProvider, errorText(error))
      }
    } else if (!wanted && aggregateHandle !== undefined) {
      aggregateHandle()
      aggregateHandle = undefined
    }
  }
  ctx.effect(() => {
    syncAggregate()
    const unsubscribers = []
    if (typeof aggregateEnabled.subscribe === 'function') unsubscribers.push(aggregateEnabled.subscribe(syncAggregate))
    if (typeof aggregateProvidersJson.subscribe === 'function') unsubscribers.push(aggregateProvidersJson.subscribe(announceAggregateSelection))
    if (typeof aggregateModelsJson.subscribe === 'function') unsubscribers.push(aggregateModelsJson.subscribe(announceAggregateSelection))
    return () => {
      for (const unsubscribe of unsubscribers) {
        try { unsubscribe() } catch { /* ignore */ }
      }
      if (aggregateHandle !== undefined) {
        aggregateHandle()
        aggregateHandle = undefined
      }
    }
  }, 'relay-guard: aggregated adapter')

  // ---------------------------------------------------------------------------
  // Settings presentation
  // ---------------------------------------------------------------------------

  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'relay-guard: settings page')
  })
}
