import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { dataDir } from '../core/paths'
import { INITIAL_REGISTRY, INITIAL_SAFETY, INITIAL_SEEN } from '../core/state'
import { joinPath, pathKey, sha256 } from '../core/util'

const registryState = atom({ plugin: 'super-suite', key: 'registry' } as const, INITIAL_REGISTRY)
const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)
const seenState = atom({ plugin: 'super-suite', key: 'seen' } as const, INITIAL_SEEN)

/**
 * Collision Guard's cross-session registry: `<data>/registryState/<sessionId>.json`,
 * one file per session, written by that session alone, so concurrent sessions
 * never contend for a file. Readers skip files whose mtime is outside the window
 * and read only the recent ones: no polling, no locks.
 */

export type RegistryRecord = {
  sessionId: string
  cwd: string
  updatedAt: number
  files: Record<string, { path: string; at: number; hash: string | null }>
}

export type Collision = {
  sessionId: string
  cwd: string
  path: string
  at: number
  hash: string | null
}

const MAX_FILES_PER_SESSION = 400

export async function registryDir($: EngineInterface): Promise<string> {
  return joinPath(await dataDir($), 'registry')
}

/** The content hash of a file now; null when it is missing, too large or unreadable. */
export async function contentHash($: EngineInterface, path: string): Promise<string | null> {
  const text = await $.fs.read(path).catch(() => undefined)
  return text === undefined ? null : sha256(text)
}

/** Notes that this session has seenState the file's current content (a read or its own write). */
export async function markSeen($: EngineInterface, realPath: string): Promise<void> {
  const now = await $.clock.now()
  const key = pathKey(realPath)
  await update($, seenState, map => {
    const next = { ...map, [key]: now }
    const keys = Object.keys(next)
    if (keys.length > 2000) for (const old of keys.slice(0, keys.length - 2000)) delete next[old]
    return next
  })
}

/** Records this session's write of a file in its own registryState file. */
export async function recordWrite($: EngineInterface, sessionId: string, realPath: string): Promise<void> {
  const now = await $.clock.now()
  const hash = await contentHash($, realPath)
  const key = pathKey(realPath)
  const files = await update($, registryState, map => {
    const next = { ...map, [key]: { at: now, hash } }
    const keys = Object.keys(next)
    if (keys.length > MAX_FILES_PER_SESSION) {
      for (const old of keys.sort((a, b) => (next[a]?.at ?? 0) - (next[b]?.at ?? 0)).slice(0, keys.length - MAX_FILES_PER_SESSION)) delete next[old]
    }
    return next
  })
  await markSeen($, realPath)
  const record: RegistryRecord = {
    sessionId,
    cwd: await $.session.cwd(),
    updatedAt: now,
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { path: k, at: v.at, hash: v.hash }])),
  }
  await $.fs.write(joinPath(await registryDir($), `${sessionId}.json`), JSON.stringify(record))
}

/**
 * The other sessions' writes to `key` that this session may overwrite: newer
 * than the window's start, newer than this session last saw the file, and not
 * already acknowledged by the person. Pure, for tests.
 */
export function pickCollisions(
  records: readonly RegistryRecord[],
  key: string,
  mySession: string,
  now: number,
  windowMs: number,
  mySeenAt: number | undefined,
  acks: readonly string[],
): Collision[] {
  const out: Collision[] = []
  for (const record of records) {
    if (record.sessionId === mySession) continue
    const entry = record.files[key]
    if (entry === undefined) continue
    if (now - entry.at > windowMs) continue
    if (mySeenAt !== undefined && mySeenAt >= entry.at) continue
    if (acks.includes(ackKey(key, record.sessionId, entry.at))) continue
    out.push({ sessionId: record.sessionId, cwd: record.cwd, path: entry.path, at: entry.at, hash: entry.hash })
  }
  return out.sort((a, b) => b.at - a.at)
}

export const ackKey = (key: string, session: string, at: number): string => `${key}|${session}|${at}`

/** Reads the recent registryState files and returns the collisions for one file. */
export async function findCollisions(
  $: EngineInterface,
  sessionId: string,
  realPath: string,
  windowMs: number,
): Promise<Collision[]> {
  const dir = await registryDir($)
  const now = await $.clock.now()
  const entries = await $.fs.list(dir).catch(() => [])
  const records: RegistryRecord[] = []
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.name === `${sessionId}.json`) continue
    if (now - entry.mtimeMs > windowMs) continue
    const text = await $.fs.read(joinPath(dir, entry.name)).catch(() => undefined)
    if (text === undefined) continue
    try {
      const parsed = JSON.parse(text) as RegistryRecord
      if (typeof parsed.sessionId === 'string' && typeof parsed.files === 'object' && parsed.files !== null) records.push(parsed)
    } catch {
      // a file mid-write by its session: skip it this time
    }
  }
  const key = pathKey(realPath)
  const mySeen = (await read($, seenState))[key]
  const acks = (await read($, safetyState)).acks
  return pickCollisions(records, key, sessionId, now, windowMs, mySeen, acks)
}

/** `git diff` of the file against HEAD, for the person to review; a note when there is none. */
export async function reviewDiff($: EngineInterface, realPath: string): Promise<{ diff: string; note: string }> {
  const cut = Math.max(realPath.lastIndexOf('/'), realPath.lastIndexOf('\\'))
  const folder = cut > 0 ? realPath.slice(0, cut) : '.'
  const ran = await $.process
    .run(['git', 'diff', '--no-color', 'HEAD', '--', realPath], { cwd: folder, timeoutMs: 8000 })
    .catch(() => undefined)
  if (ran === undefined || ran.exitCode !== 0) {
    return { diff: '', note: 'No git diff available for this file (not in a git repository, or git failed). Open the file to review it.' }
  }
  return ran.stdout.trim() === ''
    ? { diff: '', note: 'The file matches HEAD: the other session’s change was committed or reverted.' }
    : { diff: ran.stdout.slice(0, 60_000), note: 'Uncommitted changes in this file (the other session’s included), against HEAD.' }
}
