import type { PluginOptions } from 'claude-code'

import type { SuperSuiteFeatureKey, SuperSuiteOverrides } from '../../types'

/** The suite's one configuration, read from the manifest's userConfig values. */
export type SuiteConfig = {
  blastRadius: boolean
  collisionGuard: boolean
  collisionWindowMs: number
  bulkWriteThreshold: number
  cacheKeeper: boolean
  cacheTtl: 'auto' | '5m' | '1h'
  cacheWarnLead1hMs: number
  cacheWarnLead5mMs: number
  contextHealth: boolean
  contextWarnPercent: number
  contextHandoffPercent: number
  autoHandoff: boolean
  planProgress: boolean
  nextSteps: 'auto' | 'always' | 'off'
  promptEnhancer: boolean
  assumptionTracker: boolean
  selfCritique: boolean
  assistModel: string
  modelCalls: 'balanced' | 'minimal'
  uiMode: 'compact' | 'expanded'
  completionSound: boolean
  /** Days the suite keeps its old session, registry and handoff files; 0 keeps them forever. */
  dataRetentionDays: number
}

export const DEFAULTS: SuiteConfig = {
  blastRadius: true,
  collisionGuard: true,
  collisionWindowMs: 30 * 60_000,
  bulkWriteThreshold: 5,
  cacheKeeper: true,
  cacheTtl: 'auto',
  cacheWarnLead1hMs: 5 * 60_000,
  cacheWarnLead5mMs: 60_000,
  contextHealth: true,
  contextWarnPercent: 45,
  contextHandoffPercent: 50,
  autoHandoff: true,
  planProgress: true,
  nextSteps: 'auto',
  promptEnhancer: true,
  assumptionTracker: true,
  selfCritique: true,
  assistModel: 'sonnet',
  modelCalls: 'balanced',
  uiMode: 'compact',
  completionSound: false,
  dataRetentionDays: 30,
}

const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback

const num = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback

export function readConfig(options: PluginOptions): SuiteConfig {
  const o = options as Record<string, unknown>
  const warn = num(o.contextWarnPercent, DEFAULTS.contextWarnPercent, 5, 99)
  const handoff = num(o.contextHandoffPercent, DEFAULTS.contextHandoffPercent, 5, 99)

  return {
    blastRadius: bool(o.blastRadius, DEFAULTS.blastRadius),
    collisionGuard: bool(o.collisionGuard, DEFAULTS.collisionGuard),
    collisionWindowMs: num(o.collisionWindowMinutes, 30, 1, 1440) * 60_000,
    bulkWriteThreshold: Math.round(num(o.bulkWriteThreshold, DEFAULTS.bulkWriteThreshold, 1, 100)),
    cacheKeeper: bool(o.cacheKeeper, DEFAULTS.cacheKeeper),
    cacheTtl: pick(o.cacheTtl, ['auto', '5m', '1h'] as const, DEFAULTS.cacheTtl),
    cacheWarnLead1hMs: num(o.cacheWarnMinutes1h, 5, 1, 30) * 60_000,
    cacheWarnLead5mMs: num(o.cacheWarnSeconds5m, 60, 10, 180) * 1000,
    contextHealth: bool(o.contextHealth, DEFAULTS.contextHealth),
    // The early warning never sits above the handoff threshold.
    contextWarnPercent: Math.min(warn, handoff),
    contextHandoffPercent: Math.max(warn, handoff),
    autoHandoff: bool(o.autoHandoff, DEFAULTS.autoHandoff),
    planProgress: bool(o.planProgress, DEFAULTS.planProgress),
    nextSteps: pick(o.nextSteps, ['auto', 'always', 'off'] as const, DEFAULTS.nextSteps),
    promptEnhancer: bool(o.promptEnhancer, DEFAULTS.promptEnhancer),
    assumptionTracker: bool(o.assumptionTracker, DEFAULTS.assumptionTracker),
    selfCritique: bool(o.selfCritique, DEFAULTS.selfCritique),
    assistModel: pick(o.assistModel, ['haiku', 'sonnet', 'opus'] as const, 'sonnet'),
    modelCalls: pick(o.modelCalls, ['balanced', 'minimal'] as const, DEFAULTS.modelCalls),
    uiMode: pick(o.uiMode, ['compact', 'expanded'] as const, DEFAULTS.uiMode),
    completionSound: bool(o.completionSound, DEFAULTS.completionSound),
    dataRetentionDays: Math.round(num(o.dataRetentionDays, DEFAULTS.dataRetentionDays, 0, 365)),
  }
}

export type FeatureGroup = 'Safety' | 'Context & cache' | 'Progress' | 'Assistants'

export type Feature = {
  key: SuperSuiteFeatureKey
  /** The short name `/suite on|off` takes. */
  name: string
  label: string
  group: FeatureGroup
  /** What the feature does, in one sentence. */
  about: string
}

export const GROUPS: readonly FeatureGroup[] = ['Safety', 'Context & cache', 'Progress', 'Assistants']

/** Every feature that switches on and off, in the order the settings show them. */
export const FEATURES: readonly Feature[] = [
  { key: 'blastRadius', name: 'blast', label: 'Blast Radius', group: 'Safety', about: 'Asks before destructive commands and overwrites of important files.' },
  { key: 'collisionGuard', name: 'collision', label: 'Collision Guard', group: 'Safety', about: 'Warns before writing a file another Claude session just changed.' },
  { key: 'cacheKeeper', name: 'cache', label: 'Cache Keeper', group: 'Context & cache', about: 'Shows the prompt-cache age and warns before it expires.' },
  { key: 'contextHealth', name: 'context', label: 'Context Health', group: 'Context & cache', about: 'Warns as the context window fills up.' },
  { key: 'autoHandoff', name: 'handoff', label: 'Auto Handoff', group: 'Context & cache', about: 'Writes a handoff so a new session can carry on the work.' },
  { key: 'planProgress', name: 'progress', label: 'Plan Progress', group: 'Progress', about: 'Tracks the Audit, Research, Plan and Build stages and the task list.' },
  { key: 'nextSteps', name: 'next', label: 'Next Steps', group: 'Progress', about: 'Suggests the next step after a substantive turn.' },
  { key: 'completionSound', name: 'sound', label: 'Completion sound', group: 'Progress', about: 'Plays a sound when a substantive turn ends (macOS only).' },
  { key: 'promptEnhancer', name: 'enhance', label: 'Prompt Enhancer', group: 'Assistants', about: 'Improves your draft prompt before it is sent.' },
  { key: 'assumptionTracker', name: 'assumptions', label: 'Assumption Tracker', group: 'Assistants', about: 'Lets Claude record assumptions for you to approve or reject.' },
  { key: 'selfCritique', name: 'critique', label: 'Self-Critique', group: 'Assistants', about: 'Reviews the latest answer and offers a Quick Fix.' },
]

const normal = (word: string): string => word.trim().toLowerCase().replace(/[\s_-]+/g, '')

/** The feature a word names: its short name, its key or its label, in any case. */
export function findFeature(word: string): Feature | undefined {
  const w = normal(word)
  return w === '' ? undefined : FEATURES.find(f => [f.name, f.key, f.label].some(n => normal(n) === w))
}

/** Up to three short names close to a mistyped word: same letters, or the same start. */
export function suggestFeatures(word: string): string[] {
  const w = normal(word)
  const sorted = (x: string): string => [...x].sort().join('')
  return FEATURES.map(f => f.name)
    .filter(n => sorted(n) === sorted(w) || n.startsWith(w.slice(0, 2)) || (w.length > 2 && n.includes(w)))
    .slice(0, 3)
}

/** Whether a feature is on in a config; Next Steps is on unless `off`. */
export function isOn(config: SuiteConfig, key: SuperSuiteFeatureKey): boolean {
  return key === 'nextSteps' ? config.nextSteps !== 'off' : config[key]
}

/** The userConfig value that switches a feature, kept as close to the current one as it can. */
export function switchValue(config: SuiteConfig, key: SuperSuiteFeatureKey, on: boolean): boolean | string {
  if (key !== 'nextSteps') return on
  return on ? (config.nextSteps === 'off' ? 'auto' : config.nextSteps) : 'off'
}

/** The config a project runs with: its own switches over the all-projects values. */
export function applyOverrides(base: SuiteConfig, overrides: SuperSuiteOverrides): SuiteConfig {
  const config = { ...base }
  for (const f of FEATURES) {
    const on = overrides[f.key]
    if (typeof on !== 'boolean') continue
    if (f.key === 'nextSteps') config.nextSteps = switchValue(base, 'nextSteps', on) as SuiteConfig['nextSteps']
    else config[f.key] = on
  }
  return config
}

/** The known switches of a parsed override file; anything else is dropped. */
export function cleanOverrides(value: unknown): SuperSuiteOverrides {
  const out: SuperSuiteOverrides = {}
  if (typeof value !== 'object' || value === null) return out
  for (const f of FEATURES) {
    const on = (value as Record<string, unknown>)[f.key]
    if (typeof on === 'boolean') out[f.key] = on
  }
  return out
}

/** The userConfig keys with a fixed set of values, cycled by the settings view. */
export const CHOICES = [
  ['nextSteps', 'Next Steps', ['auto', 'always', 'off']],
  ['cacheTtl', 'Cache TTL', ['auto', '5m', '1h']],
  ['modelCalls', 'Model calls', ['balanced', 'minimal']],
  ['assistModel', 'Enhance model', ['haiku', 'sonnet', 'opus']],
  ['uiMode', 'Interface', ['compact', 'expanded']],
] as const

/** The numeric userConfig keys the settings view edits, with their bounds. */
export const NUMBERS = [
  ['contextWarnPercent', 'Context warning %', 5, 99],
  ['contextHandoffPercent', 'Context handoff %', 5, 99],
  ['collisionWindowMinutes', 'Collision window (min)', 1, 1440],
  ['bulkWriteThreshold', 'Bulk overwrite threshold', 1, 100],
  ['cacheWarnMinutes1h', 'Cache warn lead, 1h (min)', 1, 30],
  ['cacheWarnSeconds5m', 'Cache warn lead, 5m (s)', 10, 180],
  ['dataRetentionDays', 'Keep old data (days, 0 = forever)', 0, 365],
] as const

export type OptionValue = string | number | boolean

/**
 * A value for one option as the manifest names it, checked the way the engine
 * checks a userConfig field: a switch takes true or false, a choice one of its
 * values, a number one inside its bounds (rounded).
 */
export function checkOption(key: string, raw: unknown): { value: OptionValue } | { error: string } {
  const feature = FEATURES.find(f => f.key === key)
  if (feature !== undefined && key !== 'nextSteps') {
    const on = raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : undefined
    return on === undefined ? { error: `${key} takes true or false` } : { value: on }
  }
  const choice = CHOICES.find(c => c[0] === key)
  if (choice !== undefined) {
    const values = choice[2] as readonly string[]
    return typeof raw === 'string' && values.includes(raw)
      ? { value: raw }
      : { error: `${key} takes ${values.slice(0, -1).join(', ')} or ${values.at(-1)}` }
  }
  const number = NUMBERS.find(n => n[0] === key)
  if (number !== undefined) {
    const [, , min, max] = number
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN
    return Number.isFinite(n) && n >= min && n <= max ? { value: Math.round(n) } : { error: `${key} takes a number from ${min} to ${max}` }
  }
  return { error: `unknown option ${key}` }
}

/** The valid options of a parsed settings file; anything else is dropped. */
export function cleanSettings(value: unknown): Record<string, OptionValue> {
  const out: Record<string, OptionValue> = {}
  if (typeof value !== 'object' || value === null) return out
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const checked = checkOption(key, raw)
    if ('value' in checked) out[key] = checked.value
  }
  return out
}

/** The raw userConfig value behind a settings row, as the manifest names it. */
export function rawValue(config: SuiteConfig, key: string): string | number | boolean {
  switch (key) {
    case 'collisionWindowMinutes':
      return Math.round(config.collisionWindowMs / 60_000)
    case 'cacheWarnMinutes1h':
      return Math.round(config.cacheWarnLead1hMs / 60_000)
    case 'cacheWarnSeconds5m':
      return Math.round(config.cacheWarnLead5mMs / 1000)
    default:
      return (config as unknown as Record<string, string | number | boolean>)[key] ?? ''
  }
}
