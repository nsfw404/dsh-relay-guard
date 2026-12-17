import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createCompactionStatus, endpoint, projectionKey } from '../compaction-status.js'

function fixture({ storage = false, records = new Map(), failWrite = false } = {}) {
  let route
  let projectionListener
  const agent = { session: { id: 'session-a', header: { createdAt: 123 } } }
  let gets = 0
  const ctx = {
    agents: { get(id) { gets += 1; return id === agent.session.id ? agent : undefined } },
    get(name) {
      if (name === 'agents') return this.agents
      if (name === 'storageDomain' && storage) return { async open(spec) {
        assert.equal(spec.name, 'relay_guard_compaction_status')
        assert.deepEqual(Object.keys(spec.tables), ['sessions'])
        return {
          table() { return {
            entries: () => records.entries(),
            get: key => records.get(key),
            async put(key, value) {
              if (failWrite) throw new Error('disk unavailable')
              spec.tables.sessions.valueSchema.parse(value)
              records.set(key, value)
            },
          } },
          async close() {},
        }
      } }
      if (name === 'connection') return { fetch: { register(value) { route = value; return async () => { route = undefined } } } }
      if (name === 'sessionProjections') return { onChanged(callback) { projectionListener = callback; return () => { projectionListener = undefined } } }
      return undefined
    },
    on() {},
    effect(callback) { this.dispose = callback() },
    logger: { warn() {} },
  }
  return {
    ctx, agent, records, get route() { return route }, get gets() { return gets },
    projectionChanged(key = projectionKey) { projectionListener?.(agent.session, key) },
  }
}

test('tracks only explicitly attributed attempts and successful checkpoints by session incarnation', async () => {
  const harness = fixture({ storage: true })
  const service = await createCompactionStatus(harness.ctx, agent => ({ status: 'ready', id: agent.session.id }))
  await service.attempted(harness.agent.session)
  await service.attempted(harness.agent.session)
  await service.succeeded(harness.agent.session, 88)
  assert.deepEqual(service.metrics(harness.agent.session), {
    attempts: 2, succeeded: 1, lastOwnCheckpoint: 88, trackingSince: service.metrics(harness.agent.session).trackingSince,
    storageError: null,
  })
  assert.equal(harness.records.size, 1)
  harness.agent.session.header.createdAt = 124
  assert.deepEqual(service.metrics(harness.agent.session), {
    attempts: 0, succeeded: 0, lastOwnCheckpoint: null, trackingSince: service.metrics(harness.agent.session).trackingSince,
    storageError: null,
  })
  await service.dispose()
})

test('restores own counters after reopening the same storage domain', async () => {
  const records = new Map()
  const first = fixture({ storage: true, records })
  const original = await createCompactionStatus(first.ctx, () => ({}))
  await original.attempted(first.agent.session)
  await original.succeeded(first.agent.session, 24)
  const saved = original.metrics(first.agent.session)
  await original.dispose()
  const second = fixture({ storage: true, records })
  const restored = await createCompactionStatus(second.ctx, () => ({}))
  assert.deepEqual(restored.metrics(second.agent.session), saved)
  await restored.dispose()
})

test('write failure preserves in-memory counters and surfaces storageError', async () => {
  const harness = fixture({ storage: true, failWrite: true })
  const service = await createCompactionStatus(harness.ctx, () => ({}))
  await service.attempted(harness.agent.session)
  await service.succeeded(harness.agent.session, 17)
  const metrics = service.metrics(harness.agent.session)
  assert.equal(metrics.attempts, 1)
  assert.equal(metrics.succeeded, 1)
  assert.equal(metrics.lastOwnCheckpoint, 17)
  assert.equal(metrics.storageError, 'disk unavailable')
  await service.dispose()
})

test('runs in memory and reports unavailable persistence without blocking attribution', async () => {
  const harness = fixture()
  const service = await createCompactionStatus(harness.ctx, () => ({}))
  await service.attempted(harness.agent.session)
  const metrics = service.metrics(harness.agent.session)
  assert.equal(metrics.attempts, 1)
  assert.match(metrics.storageError, /storageDomain unavailable/)
  await service.dispose()
})

test('registers an owner-only Connection Fetch route with strict unary envelope and revision', async () => {
  const harness = fixture()
  const service = await createCompactionStatus(harness.ctx, agent => ({ status: 'ready', id: agent.session.id }))
  assert.equal(harness.route.path, `/api/${endpoint}`)
  assert.deepEqual(harness.route.methods, ['POST'])
  assert.equal(harness.route.requestBody, 'buffered')
  const response = await harness.route.fetch(new Request('http://localhost/api/status', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'rpc-1', method: endpoint, payload: { sessionId: 'session-a' } }),
  }))
  const packet = await response.json()
  const metrics = service.metrics(harness.agent.session)
  assert.deepEqual(packet, { type: 'server-response', rpcId: 'rpc-1', result: {
    ok: true, value: { status: 'ready', id: 'session-a', metrics, revision: 0, createdAt: 123 },
  } })
  assert.equal(harness.gets, 1)
  await service.dispose()
  assert.equal(harness.route, undefined)
})

test('waits on revision events, responds to projection changes and cancels on dispose', async () => {
  const harness = fixture()
  const service = await createCompactionStatus(harness.ctx, () => ({ status: 'changed' }))
  const call = () => harness.route.fetch(new Request('http://localhost/api/status', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'rpc-2', method: endpoint,
      payload: { sessionId: 'session-a', after: 0, createdAt: 123 } }),
  }))
  const pending = call()
  await new Promise(resolve => setImmediate(resolve))
  harness.projectionChanged('unrelated')
  harness.projectionChanged()
  const packet = await (await pending).json()
  assert.equal(packet.result.value.revision, 1)
  assert.equal(packet.result.value.status, 'changed')

  const controller = new AbortController()
  const waiting = harness.route.fetch(new Request('http://localhost/api/status', {
    method: 'POST', signal: controller.signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'rpc-3', method: endpoint,
      payload: { sessionId: 'session-a', after: 1 } }),
  }))
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  assert.equal((await (await waiting).json()).result.error.code, 'cancelled')

  const closing = harness.route.fetch(new Request('http://localhost/api/status', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'rpc-4', method: endpoint,
      payload: { sessionId: 'session-a', after: 1 } }),
  }))
  await new Promise(resolve => setImmediate(resolve))
  await service.dispose()
  assert.equal((await (await closing).json()).result.error.code, 'cancelled')
})

test('rejects mutation keys, invalid revisions and stale session incarnation', async () => {
  const harness = fixture()
  const service = await createCompactionStatus(harness.ctx, () => assert.fail('must not snapshot invalid request'))
  for (const [payload, code] of [
    [{ sessionId: 'session-a', action: 'compact' }, 'invalid'],
    [{ sessionId: 'session-a', after: -1 }, 'invalid'],
    [{ sessionId: 'session-a', createdAt: 999 }, 'session'],
    [{ sessionId: '../session-a' }, 'invalid'],
    [{ sessionId: 'missing' }, 'session'],
  ]) {
    const response = await harness.route.fetch(new Request('http://localhost/api/status', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'strict', method: endpoint, payload }),
    }))
    assert.equal((await response.json()).result.error.code, code)
  }
  await service.dispose()
})

test('installed DSH JSON backend accepts domain name and composite session key across reopen', async () => {
  assert.ok(process.env.DSH_INSTALL_DIR, 'DSH_INSTALL_DIR must identify the installed runtime')
  const host = createRequire(resolve(process.env.DSH_INSTALL_DIR, 'package.json'))
  const { JsonStorageBackend } = host('@deepseek-ai/dsh-storage-json')
  const { DomainFacility } = host('@deepseek-ai/dsh-storage-domain')
  const directory = await mkdtemp(join(tmpdir(), 'relay-guard-status-'))
  const backend = new JsonStorageBackend(directory)
  const storageContext = {
    storage: { backend: { get(name) { assert.equal(name, 'json'); return backend } } },
    emit() {},
    logger: { warn() {} },
  }
  const storage = new DomainFacility(storageContext, { backend: 'json' })
  const session = { id: 'session-with-dash_and-中文', header: { createdAt: 123456 } }
  const makeContext = () => ({
    get(name) { return name === 'storageDomain' ? storage : undefined },
    on() {}, effect() {},
  })
  try {
    const service = await createCompactionStatus(makeContext(), () => ({}))
    assert.equal(service.metrics(session).storageError, null)
    await service.attempted(session)
    await service.succeeded(session, 25)
    const metrics = service.metrics(session)
    const domain = storage.get('relay_guard_compaction_status')
    assert.deepEqual(domain.table('sessions').get(JSON.stringify([session.id, session.header.createdAt])), metrics)
    await service.dispose()
    const restored = await createCompactionStatus(makeContext(), () => ({}))
    assert.deepEqual(restored.metrics(session), metrics)
    await restored.dispose()
  } finally {
    await storage.closeAll()
    await backend.close()
    // mkdtemp's exact returned directory is the isolated fixture target.
    assert.equal(resolve(directory).startsWith(resolve(tmpdir()) + '/relay-guard-status-'), true)
    await rm(directory, { recursive: true, force: true })
  }
})
