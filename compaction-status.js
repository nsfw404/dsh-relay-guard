/** Read-only compaction status endpoint and durable, own-action attribution. */
export const endpoint = 'relay-guard-compaction'
export const projectionKey = 'dshRelayGuardSteps'

const DOMAIN = 'relay_guard_compaction_status'
const MAX_BODY = 4096
const WAIT_MS = 25_000
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const exact = (value, allowed) => object(value) && Object.keys(value).every(key => allowed.includes(key))
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 512
  && value !== '.' && value !== '..' && !/[\x00-\x1f/\\]/.test(value)
const validCreatedAt = value => Number.isSafeInteger(value) && value >= 0
const sessionKey = session => JSON.stringify([session.id, session.header.createdAt])

function parseMetrics(value) {
  if (!object(value) || ![value.attempts, value.succeeded, value.trackingSince].every(Number.isSafeInteger)
    || value.attempts < 0 || value.succeeded < 0 || value.succeeded > value.attempts
    || value.trackingSince < 0
    || !(value.lastOwnCheckpoint === null || Number.isSafeInteger(value.lastOwnCheckpoint) && value.lastOwnCheckpoint >= 0)
    || !(value.storageError === null || typeof value.storageError === 'string')) {
    throw new Error('Invalid relay-guard compaction attribution record')
  }
  return value
}

function freshMetrics() {
  return { attempts: 0, succeeded: 0, lastOwnCheckpoint: null, trackingSince: Date.now(), storageError: null }
}

async function openStorage(ctx, values) {
  const storage = optionalGet(ctx, 'storageDomain')
  if (!storage?.open) return { storageError: 'storageDomain unavailable; attribution is in-memory only' }
  let domain
  try {
    domain = await storage.open({ name: DOMAIN, version: 1,
      tables: { sessions: { valueSchema: { parse: parseMetrics } } } })
    const table = domain.table('sessions')
    for (const [key, value] of table.entries()) values.set(key, parseMetrics(value))
    return { domain, table, storageError: null }
  } catch (error) {
    try { await domain?.close() } catch { /* best-effort cleanup after open failure */ }
    return { storageError: errorText(error) }
  }
}

async function createMetricsStore(ctx, changed) {
  const values = new Map()
  const writes = new Map()
  const storage = await openStorage(ctx, values)
  let closed = false
  const persist = (key, value) => {
    if (!storage.table || closed) return Promise.resolve()
    const previous = writes.get(key) ?? Promise.resolve()
    const write = previous.catch(() => {}).then(() => storage.table.put(key, { ...value })).catch(error => {
      storage.storageError = errorText(error)
      const latest = values.get(key)
      if (latest) latest.storageError = storage.storageError
    }).finally(() => {
      if (writes.get(key) === write) writes.delete(key)
    })
    writes.set(key, write)
    return write
  }
  const current = session => {
    const key = sessionKey(session)
    let value = values.get(key)
    if (!value) {
      value = { ...freshMetrics(), ...(storage.storageError ? { storageError: storage.storageError } : {}) }
      values.set(key, value)
      void persist(key, value)
    }
    return value
  }
  const metrics = session => ({ ...current(session),
    ...(current(session).storageError || !storage.storageError ? {} : { storageError: storage.storageError }) })
  const update = async (session, change) => {
    if (closed || !session?.id || !validCreatedAt(session.header?.createdAt)) return
    const key = sessionKey(session)
    const next = { ...current(session), ...change }
    values.set(key, next)
    await persist(key, next)
    changed(session)
  }
  return {
    metrics,
    attempted: session => update(session, { attempts: current(session).attempts + 1 }),
    succeeded: (session, checkpoint) => update(session, {
      succeeded: current(session).succeeded + 1,
      lastOwnCheckpoint: Number.isSafeInteger(checkpoint) && checkpoint >= 0 ? checkpoint : null,
    }),
    async dispose() {
      closed = true
      await Promise.allSettled([...writes.values()])
      try { await storage.domain?.close() } catch (error) {
        ctx.logger?.warn?.(`relay-guard compaction status storage close failed: ${errorText(error)}`)
      }
    },
  }
}

function createChanges() {
  const revisions = new Map()
  const waiters = new Map()
  let serial = 0
  let closed = false
  return {
    get closed() { return closed },
    revision: id => revisions.get(id) ?? 0,
    changed(session) {
      if (!session?.id) return
      revisions.set(session.id, ++serial)
      for (const finish of [...(waiters.get(session.id) ?? [])]) finish(true)
    },
    wait(id, signal) {
      if (closed || signal.aborted) return Promise.resolve(false)
      return new Promise(resolve => {
        const group = waiters.get(id) ?? new Set()
        const finish = didChange => {
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          group.delete(finish)
          if (!group.size) waiters.delete(id)
          resolve(didChange)
        }
        const abort = () => finish(false)
        const timer = setTimeout(abort, WAIT_MS)
        waiters.set(id, group)
        group.add(finish)
        signal.addEventListener('abort', abort, { once: true })
      })
    },
    dispose() {
      closed = true
      for (const group of waiters.values()) for (const finish of [...group]) finish(false)
    },
  }
}

async function parsePacket(request) {
  if (request.method !== 'POST'
    || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw Error()
  const body = await request.text()
  if (body.length > MAX_BODY) throw Error()
  const packet = JSON.parse(body)
  if (!object(packet) || packet.type !== 'client-request' || packet.method !== endpoint
    || typeof packet.rpcId !== 'string' || packet.rpcId.length > 256) throw Error()
  return packet
}

function validPayload(payload) {
  return exact(payload, ['sessionId', 'after', 'createdAt']) && validId(payload.sessionId)
    && (payload.after === undefined || Number.isSafeInteger(payload.after) && payload.after >= 0)
    && (payload.createdAt === undefined || validCreatedAt(payload.createdAt))
}

function json(value) {
  return Response.json(value, { headers: { 'cache-control': 'no-store' } })
}

function createStatusHandler(ctx, snapshot, store, changes) {
  return async request => {
    let packet
    try { packet = await parsePacket(request) } catch { return new Response(null, { status: 400 }) }
    const respond = result => json({ type: 'server-response', rpcId: packet.rpcId, result })
    const reject = code => respond({ ok: false, error: { code, message: code, details: {} } })
    if (!validPayload(packet.payload)) return reject('invalid')
    const { sessionId, after, createdAt } = packet.payload
    const signal = request.signal
    try {
      if (changes.closed || signal.aborted) return reject('cancelled')
      let agent = ctx.agents?.get?.(sessionId)
      if (!agent || agent.session?.id !== sessionId
        || (createdAt !== undefined && agent.session.header.createdAt !== createdAt)) return reject('session')
      const session = agent.session
      const observedCreatedAt = session.header.createdAt
      if (after !== undefined && changes.revision(sessionId) === after) {
        await changes.wait(sessionId, signal)
        if (changes.closed || signal.aborted) return reject('cancelled')
        agent = ctx.agents?.get?.(sessionId)
        if (!agent || agent.session?.header.createdAt !== observedCreatedAt) return reject('session')
      }
      if (changes.closed || signal.aborted) return reject('cancelled')
      return respond({ ok: true, value: { ...snapshot(agent), metrics: store.metrics(session),
        revision: changes.revision(sessionId), createdAt: observedCreatedAt } })
    } catch {
      return reject(signal.aborted ? 'cancelled' : 'read-error')
    }
  }
}

function subscribeChanges(ctx, changes, disposers) {
  const projectionEvents = optionalGet(ctx, 'sessionProjections')
  if (projectionEvents?.onChanged) {
    const dispose = projectionEvents.onChanged((session, key) => {
      if (key === projectionKey) changes.changed(session)
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  for (const name of ['agent/status', 'agent/created']) {
    const dispose = ctx.on?.(name, event => {
      const agent = event?.agent ?? event
      if (agent?.session) changes.changed(agent.session)
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  }
}

/** Optional services degrade gracefully; read-only requests never activate an agent. */
export async function createCompactionStatus(ctx, snapshot) {
  const changes = createChanges()
  const store = await createMetricsStore(ctx, changes.changed)
  const disposers = []
  const connection = optionalGet(ctx, 'connection')
  if (connection?.fetch?.register) {
    try {
      const cleanup = await connection.fetch.register({ path: `/api/${endpoint}`, methods: ['POST'],
        requestBody: 'buffered', fetch: createStatusHandler(ctx, snapshot, store, changes) })
      if (typeof cleanup === 'function') disposers.push(cleanup)
    } catch (error) {
      ctx.logger?.warn?.(`relay-guard compaction status route unavailable: ${errorText(error)}`)
    }
  }
  subscribeChanges(ctx, changes, disposers)
  const dispose = async () => {
    if (changes.closed) return
    changes.dispose()
    for (const cleanup of disposers.splice(0)) {
      try { await cleanup() } catch { /* cleanup is best-effort */ }
    }
    await store.dispose()
  }
  ctx.effect?.(() => dispose, 'relay-guard: compaction status')
  return { metrics: store.metrics, attempted: store.attempted, succeeded: store.succeeded,
    changed: changes.changed, dispose }
}

function optionalGet(ctx, name) {
  try { return ctx.get?.(name) } catch { return undefined }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}
