import type { SuiteConfig } from '../core/config'

/**
 * Context Health: which threshold a fill has crossed, and the one alert owed
 * for it. The engine reports the fill (`session.measure`); this never clears,
 * compacts or ends a session.
 */

export type ContextAlert = { level: number; text: string } | null

export function levelOf(percent: number | null, config: SuiteConfig): number {
  if (percent === null) return 0
  if (percent >= config.contextHandoffPercent) return config.contextHandoffPercent
  if (percent >= config.contextWarnPercent) return config.contextWarnPercent
  return 0
}

/**
 * The alert for a new fill given the highest level already announced: one per
 * upward crossing; a drop below a level (after /compact or /clear) re-arms it.
 */
export function contextAlert(percent: number | null, warnedLevel: number, config: SuiteConfig): { alert: ContextAlert; warnedLevel: number } {
  const level = levelOf(percent, config)
  if (level <= warnedLevel) return { alert: null, warnedLevel: level < warnedLevel ? level : warnedLevel }
  const text =
    level >= config.contextHandoffPercent
      ? config.autoHandoff
        ? `Context ${percent}% full. A handoff is recommended: press Handoff & continue (or run /autohandoff go) to write one and carry on in a clean session.`
        : `Context ${percent}% full. Consider continuing in a clean session.`
      : `Context ${percent}% full (early warning at ${config.contextWarnPercent}%). Plan for a handoff near ${config.contextHandoffPercent}%.`
  return { alert: { level, text }, warnedLevel: level }
}

export function contextLabel(percent: number | null): string {
  return percent === null ? 'Ctx —' : `Ctx ${percent}%`
}
