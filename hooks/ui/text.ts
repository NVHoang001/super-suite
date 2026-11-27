import type { SuiteConfig } from '../core/config'
import { clip } from '../core/util'
import { activeTaskOf, percentOf, phaseOf, STAGE_MARK } from '../execution/progress'
import { renderNextSteps } from '../execution/nextsteps'
import { cacheView, hitRatioText } from '../resource/cache'
import { contextLabel } from '../resource/context'
import type {
  SuperSuiteAssumption,
  SuperSuiteCache,
  SuperSuiteContext,
  SuperSuiteNextSteps,
  SuperSuiteProgress,
  SuperSuiteSafety,
} from '../../types'

/**
 * The plain-text forms of the suite's views: the dashboard a command prints
 * (the fallback on a surface that draws no band or pane, such as VS Code's
 * panel today), and the one-line status. The band and pane draw the same facts.
 */

export type ViewModel = {
  config: SuiteConfig
  cache: SuperSuiteCache
  ctx: SuperSuiteContext
  safety: SuperSuiteSafety
  progress: SuperSuiteProgress
  assumptions: readonly SuperSuiteAssumption[]
  next: SuperSuiteNextSteps | null
  now: number
}

export function safetyLabel(safety: SuperSuiteSafety, now: number): { text: string; level: 'ok' | 'warn' | 'blocked' } {
  const recent = safety.events.filter(e => now - e.at < 30 * 60_000)
  const last = recent.at(-1)
  if (last === undefined) return { text: 'Safety OK', level: 'ok' }
  if (last.outcome === 'cancelled' || last.outcome === 'unconfirmed' || last.outcome === 'denied') return { text: 'Safety held', level: 'blocked' }
  if (last.outcome === 'review' || last.outcome === 'worktree') return { text: 'Safety review', level: 'warn' }
  return { text: `Safety OK·${recent.length}`, level: 'warn' }
}

export function metrics(s: ViewModel): string[] {
  const out: string[] = []
  if (s.config.cacheKeeper) out.push(cacheView(s.cache, s.now).label)
  if (s.config.contextHealth) out.push(contextLabel(s.ctx.percent))
  if (s.config.blastRadius || s.config.collisionGuard) out.push(safetyLabel(s.safety, s.now).text)
  if (s.config.assumptionTracker) out.push(`Assumptions ${s.assumptions.filter(a => a.status === 'pending').length}`)
  return out
}

export function progressLine(progress: SuperSuiteProgress, width = 200): string {
  const pct = percentOf(progress)
  const items = progress.host?.items ?? []
  const task = activeTaskOf(progress)
  const stages = progress.stages.map(st => `${st.name} ${STAGE_MARK[st.status]}`).join('  ')
  const host = items.length ? `  ·  ${items.filter(i => i.status === 'completed').length}/${items.length} tasks` : ''
  const tail = task ? `  ·  ${task}` : progress.blocker ? `  ·  blocked: ${progress.blocker}` : ''
  return clip(`${stages} — ${pct}%${host}${tail}`, width)
}

/** The one-line status pinned under the prompt: phase, task and percent, plus any alert. */
export function statusLine(s: ViewModel, alert: string | null): string | undefined {
  const parts: string[] = []
  if (alert !== null) parts.push(alert)
  const phase = phaseOf(s.progress)
  if (s.config.planProgress && phase !== null) {
    const task = activeTaskOf(s.progress)
    parts.push(`${phase} ${percentOf(s.progress)}%${task ? ` · ${clip(task, 50)}` : ''}`)
  }
  return parts.length ? `Super Suite: ${parts.join(' · ')}` : undefined
}

export function dashboardText(s: ViewModel): string {
  const cache = cacheView(s.cache, s.now)
  const pending = s.assumptions.filter(a => a.status === 'pending')
  const lines = [
    `Super Suite · ${metrics(s).map(m => `[${m}]`).join(' ')}`,
    s.config.planProgress ? `Progress: ${progressLine(s.progress)}` : '',
    s.config.cacheKeeper
      ? `Cache: ${cache.status}${cache.remainingMs !== null ? '' : cache.ageMs !== null ? ' (TTL unknown: age shown, no countdown)' : ''} · TTL source ${s.cache.ttlSource} · last-turn hit ratio ${hitRatioText(cache.hitRatio)}`
      : '',
    s.config.contextHealth ? `Context: ${s.ctx.percent ?? '?'}% of ${s.ctx.window ?? '?'} tokens · warn ${s.config.contextWarnPercent}% · handoff ${s.config.contextHandoffPercent}%` : '',
    pending.length ? `Pending assumptions: ${pending.map(a => `#${a.id} ${clip(a.description, 80)}`).join(' | ')}` : '',
    s.next ? `\n${renderNextSteps(s.next)}` : '',
    '',
    'Actions: /enhance [draft] · /autohandoff · /critique · /assumptions · /progress · /suite panel · /suite config',
  ]
  return lines.filter(l => l !== '').join('\n')
}
