import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { dataDir } from './paths'
import { INITIAL_ASSUMPTIONS, INITIAL_CACHE, INITIAL_CTX, INITIAL_FACTS, INITIAL_HANDOFF, INITIAL_NEXT, INITIAL_PROGRESS, INITIAL_SAFETY } from './state'
import { joinPath } from './util'
import type {
  SuperSuiteAssumption,
  SuperSuiteCache,
  SuperSuiteContext,
  SuperSuiteFacts,
  SuperSuiteHandoff,
  SuperSuiteNextSteps,
  SuperSuiteProgress,
  SuperSuiteSafetyEvent,
} from '../../types'

const assumptionsState = atom({ plugin: 'super-suite', key: 'assumptions' } as const, INITIAL_ASSUMPTIONS)
const cacheState = atom({ plugin: 'super-suite', key: 'cache' } as const, INITIAL_CACHE)
const ctxState = atom({ plugin: 'super-suite', key: 'ctx' } as const, INITIAL_CTX)
const factsState = atom({ plugin: 'super-suite', key: 'facts' } as const, INITIAL_FACTS)
const handoffState = atom({ plugin: 'super-suite', key: 'handoff' } as const, INITIAL_HANDOFF)
const isRestoredState = atom({ plugin: 'super-suite', key: 'isRestored' } as const, false)
const nextState = atom({ plugin: 'super-suite', key: 'next' } as const, INITIAL_NEXT)
const progressState = atom({ plugin: 'super-suite', key: 'progress' } as const, INITIAL_PROGRESS)
const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)

/**
 * Persistence across application restarts: the session's suite state is written
 * to `<data>/sessions/<sessionId>.json` (that session's file alone) after each
 * turn and each decision, and read back when the same session resumes. `$.state`
 * already survives hot reloads; this covers a restart of the app.
 */

export type Snapshot = {
  version: 1
  savedAt: number
  assumptions: SuperSuiteAssumption[]
  progress: SuperSuiteProgress
  next: SuperSuiteNextSteps | null
  facts: SuperSuiteFacts
  handoff: Pick<SuperSuiteHandoff, 'path' | 'text' | 'source' | 'isArmed'>
  events: SuperSuiteSafetyEvent[]
  ctx: Pick<SuperSuiteContext, 'warnedLevel'>
  cache: Pick<SuperSuiteCache, 'lastRequestAt' | 'warnedFor' | 'expiredFor' | 'totalRead' | 'totalWrite' | 'totalUncached' | 'lastContextTokens'>
}

async function snapshotPath($: EngineInterface, sessionId: string): Promise<string> {
  return joinPath(await dataDir($), 'sessions', `${sessionId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`)
}

export async function saveSnapshot($: EngineInterface): Promise<void> {
  const sessionId = await $.session.id()
  const handoff = await read($, handoffState)
  const cache = await read($, cacheState)
  const facts = await read($, factsState)
  const assumptions = await read($, assumptionsState)
  // A session that did nothing leaves no file behind.
  if (facts.turns === 0 && facts.files.length === 0 && assumptions.length === 0 && handoff.path === null) return
  const snapshot: Snapshot = {
    version: 1,
    savedAt: await $.clock.now(),
    assumptions,
    progress: await read($, progressState),
    next: await read($, nextState),
    facts,
    handoff: { path: handoff.path, text: handoff.text, source: handoff.source, isArmed: handoff.isArmed },
    events: (await read($, safetyState)).events.slice(-20),
    ctx: { warnedLevel: (await read($, ctxState)).warnedLevel },
    cache: {
      lastRequestAt: cache.lastRequestAt,
      warnedFor: cache.warnedFor,
      expiredFor: cache.expiredFor,
      totalRead: cache.totalRead,
      totalWrite: cache.totalWrite,
      totalUncached: cache.totalUncached,
      lastContextTokens: cache.lastContextTokens,
    },
  }
  await $.fs.write(await snapshotPath($, sessionId), JSON.stringify(snapshot))
}

/** Restores a resumed session's snapshot once; true when one was restored. */
export async function restoreSnapshot($: EngineInterface): Promise<boolean> {
  if (await read($, isRestoredState)) return false
  await update($, isRestoredState, () => true)
  const text = await $.fs.read(await snapshotPath($, await $.session.id())).catch(() => undefined)
  if (text === undefined) return false
  let snap: Snapshot
  try {
    snap = JSON.parse(text) as Snapshot
  } catch {
    return false
  }
  if (snap.version !== 1) return false
  await update($, assumptionsState, () => snap.assumptions ?? [])
  await update($, progressState, () => snap.progress ?? INITIAL_PROGRESS)
  await update($, nextState, () => snap.next ?? null)
  await update($, factsState, () => ({ ...INITIAL_FACTS, ...snap.facts }))
  await update($, handoffState, h => ({ ...h, ...snap.handoff, status: snap.handoff?.path ? ('ready' as const) : ('idle' as const) }))
  await update($, safetyState, s => ({ ...s, events: snap.events ?? [] }))
  await update($, ctxState, c => ({ ...c, warnedLevel: snap.ctx?.warnedLevel ?? 0 }))
  await update($, cacheState, c => ({ ...c, ...snap.cache }))
  return true
}
