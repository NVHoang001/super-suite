import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { INITIAL_SAFETY } from '../core/state'
import { baseName, clip, joinPath, oneLine } from '../core/util'
import type { SuperSuiteSafetyEvent, SuperSuiteSafetyOutcome } from '../../types'
import type { Risk } from './classify'

const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)

/** The answer a guard gives `tool.call`: run it (pass to `next`), or refuse with a reason. */
export type Verdict = { isAllowed: true } | { isAllowed: false; reason: string }

export const ALLOW: Verdict = { isAllowed: true }

export async function logSafety($: EngineInterface, event: Omit<SuperSuiteSafetyEvent, 'at'>): Promise<void> {
  const at = await $.clock.now()
  await update($, safetyState, s => ({ ...s, events: [...s.events, { ...event, at }].slice(-50) }))
}

async function git($: EngineInterface, args: string[], cwd: string): Promise<string | undefined> {
  const ran = await $.process.run(['git', ...args], { cwd, timeoutMs: 5000 }).catch(() => undefined)
  return ran !== undefined && ran.exitCode === 0 ? ran.stdout.trim() : undefined
}

/**
 * What a risky operation reaches, measured now: `before`, the state it changes
 * (a folder's entries, the uncommitted paths, the remote's commits, a file's
 * size); `after`, when the measurement names the result better than the kind.
 */
export type Impact = { before: string[]; after?: string }

const isAbsolute = (path: string): boolean => /^([A-Za-z]:[\\/]|[\\/]|~)/.test(path)

/** `a, b, c +2 more`: the first few items of a list, for one line. */
const listed = (items: readonly string[], shown = 3): string =>
  items.slice(0, shown).join(', ') + (items.length > shown ? ` +${items.length - shown} more` : '')

/**
 * Measures what a risky operation reaches. Best effort and bounded; an item
 * says so when it could not be measured.
 */
export async function measureImpact($: EngineInterface, found: Risk, cwd: string): Promise<Impact> {
  const before: string[] = []
  let after: string | undefined
  try {
    if (found.kind === 'recursive-delete' || found.kind === 'bulk-delete') {
      for (const target of found.targets.slice(0, 4)) {
        if (/[*?]/.test(target)) {
          before.push(`${target} (wildcard, matches not counted)`)
          continue
        }
        const path = isAbsolute(target) ? target : joinPath(cwd, target)
        const stat = await $.fs.stat(path).catch(() => undefined)
        if (stat === undefined) before.push(`${target} (not found)`)
        else if (stat.kind === 'dir') {
          const entries = await $.fs.list(path).catch(() => [])
          const names = entries.map(entry => entry.name + (entry.kind === 'dir' ? '/' : ''))
          before.push(`${target}/ (${entries.length} entries${names.length ? `: ${listed(names)}` : ''})`)
        } else before.push(`${target} (${stat.size} bytes)`)
      }
    } else if (found.kind === 'git-destructive') {
      const status = await git($, ['status', '--porcelain'], cwd)
      if (status === undefined) before.push('uncommitted work (git status unavailable)')
      else {
        // `XY path`; the trimmed output has lost the first line's leading space.
        const files = status.split('\n').filter(Boolean).map(f => f.replace(/^[ MTADRCU?!]{1,2} /, ''))
        before.push(files.length === 0 ? 'no uncommitted changes' : `${files.length} uncommitted paths (${listed(files)})`)
      }
    } else if (found.kind === 'force-push') {
      const branch = await git($, ['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
      const upstream = await git($, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cwd)
      const counts = upstream === undefined ? undefined : await git($, ['rev-list', '--left-right', '--count', '@{u}...HEAD'], cwd)
      const [remoteOnly = '?'] = counts?.split(/\s+/) ?? []
      before.push(upstream === undefined ? 'the remote branch (no upstream set)' : `${upstream} (${remoteOnly} commit(s) only there)`)
      if (branch !== undefined) after = `overwritten by local ${branch}`
    } else if (found.kind === 'important-overwrite') {
      const target = found.targets[0]
      const stat = target === undefined ? undefined : await $.fs.stat(target).catch(() => undefined)
      if (target !== undefined && stat?.kind === 'file') before.push(`${baseName(target)} (${stat.size} bytes)`)
    } else if (found.kind === 'bulk-overwrite') {
      before.push(`${found.targets.length} existing files`)
    }
  } catch (error) {
    before.push(`not measured: ${error instanceof Error ? error.message : String(error)}`)
  }
  return { before, after }
}

/** What each kind of operation leaves behind, for the `before → after` line. */
const AFTER: Record<Risk['kind'], string> = {
  'recursive-delete': 'deleted with everything inside',
  'bulk-delete': 'every match deleted',
  'force-push': 'overwritten by your local branch',
  'git-destructive': 'discarded for good',
  disk: 'overwritten or erased',
  'remote-exec': 'downloaded code runs right away, unreviewed',
  permissions: 'owner or permissions changed for the whole tree',
  database: 'tables or data dropped',
  'important-overwrite': 'whole file replaced',
  'bulk-overwrite': 'rewritten in one turn',
  system: 'shut down, restarted or processes killed',
}

/** Where an operation lands when the command names no target. */
const NOWHERE: Partial<Record<Risk['kind'], string>> = {
  'git-destructive': 'working tree',
  'remote-exec': 'this machine, with your permissions',
  database: 'the database the command connects to',
  system: 'this machine',
}

/**
 * The question the confirmation shows, one short line each: the kind of risk,
 * where it lands, what changes (before → after), why it matters, the exact command.
 */
export function describe(found: Risk, operation: string, impact: Impact, cwd: string): string {
  const targets = found.targets.map(t => t.replace(/^\((.*)\)$/, '$1'))
  const isRemote = found.kind === 'force-push'
  const places = isRemote ? [`${targets.join(' ') || 'the upstream'} (remote)`] : targets.length ? targets : [NOWHERE[found.kind] ?? 'see the command']
  // A relative place (or the working tree) is read against the session's directory.
  const isRelative = !isRemote && (targets.length ? targets.some(t => !isAbsolute(t)) : found.kind === 'git-destructive')
  const where = `${listed(places)}${isRelative ? ` (in ${cwd})` : ''}`
  const after = found.after ?? impact.after ?? AFTER[found.kind]
  const change = impact.before.length ? `${impact.before.join('; ')} → ${after}` : after.charAt(0).toUpperCase() + after.slice(1)
  return [
    clip(oneLine(found.title), 200),
    `Where: ${clip(where, 300)}`,
    `Change: ${clip(change, 300)}`,
    found.consequences,
    `Command: ${clip(oneLine(operation), 200)}`,
    'Proceed?',
  ].join('\n')
}

/**
 * Asks the person, in the engine's own question dialog, whether a risky operation
 * may go on. Proceed hands it on to the engine's permission check unchanged;
 * Cancel, a dismissal, or no one to ask refuses it.
 */
export async function confirm(
  $: EngineInterface,
  found: Risk,
  operation: string,
  cwd: string,
  options: { proceed?: string; cancel?: string; extra?: readonly string[] } = {},
): Promise<{ answer: string | null; verdict: Verdict }> {
  const impact = await measureImpact($, found, cwd)
  const proceed = options.proceed ?? 'Proceed'
  const labels = [proceed, ...(options.extra ?? []), options.cancel ?? 'Cancel']
  let answer: string | null = null
  try {
    answer = await $.ui.ask(describe(found, operation, impact, cwd), { options: labels, header: 'Safety' })
  } catch {
    answer = null
  }

  const outcome: SuperSuiteSafetyOutcome = answer === proceed ? 'confirmed' : answer === null ? 'unconfirmed' : 'cancelled'
  if (answer === proceed || (answer !== null && options.extra?.includes(answer))) {
    if (answer === proceed) await logSafety($, { kind: found.kind, title: found.title, detail: clip(oneLine(operation), 200), outcome })
    return { answer, verdict: ALLOW }
  }
  await logSafety($, { kind: found.kind, title: found.title, detail: clip(oneLine(operation), 200), outcome })
  const reason =
    answer === null
      ? `Super Suite Blast Radius held this back: ${found.title}. No one could confirm it here (no interactive dialog). If it is intended, the user can run it themselves.`
      : `The user cancelled this in Super Suite Blast Radius: ${found.title}. Do not retry it; ask the user how to proceed.`
  return { answer, verdict: { isAllowed: false, reason } }
}
