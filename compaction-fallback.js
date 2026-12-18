import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const PACKAGE = '@deepseek-ai/dsh-compaction-basic'
let nativeEngine

/** Resolve the runtime's engine so linked bundles share DSH's singleton services. */
async function loadNativeEngine() {
  if (nativeEngine) return nativeEngine
  const roots = [process.env.DSH_INSTALL_DIR, process.env.DSH_PROFILE_DIR,
    resolve(dirname(process.execPath), '..', 'lib/node_modules/@deepseek-ai/dsh'),
    process.argv[1] && resolve(dirname(process.argv[1]), '..')].filter(Boolean)
  const failures = []
  for (const root of roots) {
    try {
      const host = createRequire(resolve(root, 'package.json'))
      const module = await import(host.resolve(PACKAGE))
      if (typeof module.BasicCompactionEngine !== 'function') throw new Error('BasicCompactionEngine unavailable')
      nativeEngine = module.BasicCompactionEngine
      return nativeEngine
    } catch (error) { failures.push(error.message) }
  }
  throw new Error(`Cannot load native fallback compaction engine: ${failures.join('; ')}`)
}

export function fallbackRoute(provider, model) {
  return typeof provider === 'string' && provider.trim() && typeof model === 'string' && model.trim()
    ? { provider: provider.trim(), model: model.trim() } : null
}

/** A separate Cordis service scope; never changes the preset engine or Agent model. */
export async function withFallbackEngine(ctx, route, primaryConfig, operation) {
  const Engine = await loadNativeEngine()
  const scope = ctx.isolate('compaction', Symbol('relay-guard fallback'))
  const config = { auto: false, summarizationProvider: route.provider, summarizationModel: route.model }
  for (const key of ['thresholdRatio', 'headroomTokens', 'retainRatio', 'retainTokens', 'maxTokens', 'compactionRetries']) {
    if (primaryConfig?.[key] !== undefined) config[key] = primaryConfig[key]
  }
  const fiber = scope.plugin(Engine, config)
  try {
    await fiber
    const engine = scope.get('compaction')
    if (!engine) throw new Error('Fallback compaction engine did not activate')
    return await operation(engine)
  } finally {
    await fiber.dispose()
  }
}

/** Retry once only after a failed, uncommitted and unlocked primary transaction. */
export async function compactWithFallback({ primary, fallback, route, session, signal, isLocked, onFallback }) {
  const generation = session.surface.replaceGeneration
  const contentGeneration = session.surface.contentGeneration
  try { return { result: await primary(), usedFallback: false } } catch (primaryError) {
    signal.throwIfAborted()
    const cancelled = primaryError?.name === 'AbortError' || ['ABORTED', 'CANCELLED', 'cancelled'].includes(primaryError?.code)
    const transactionFailure = primaryError?.name === 'ManualCompactionError' && primaryError.code !== 'summary'
    const changed = session.surface.replaceGeneration !== generation || session.surface.contentGeneration !== contentGeneration
    if (!route || cancelled || transactionFailure || changed || isLocked()) throw primaryError
    await onFallback(primaryError)
    signal.throwIfAborted()
    try { return { result: await fallback(), usedFallback: true } } catch (fallbackError) {
      signal.throwIfAborted()
      throw new Error(`Primary compaction: ${primaryError?.message ?? primaryError}; fallback compaction: ${fallbackError?.message ?? fallbackError}`,
        { cause: fallbackError })
    }
  }
}
