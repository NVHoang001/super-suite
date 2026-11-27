export type SuperSuiteView =
  | 'dashboard'
  | 'assumptions'
  | 'enhance'
  | 'critique'
  | 'handoff'
  | 'safety'
  | 'next'
  | 'settings'

/** The suite's features that switch on and off, by their userConfig key. */
export type SuperSuiteFeatureKey =
  | 'blastRadius'
  | 'collisionGuard'
  | 'cacheKeeper'
  | 'contextHealth'
  | 'autoHandoff'
  | 'planProgress'
  | 'nextSteps'
  | 'completionSound'
  | 'promptEnhancer'
  | 'assumptionTracker'
  | 'selfCritique'

/** This project's own on/off for a feature, over the all-projects value; absent follows it. */
export type SuperSuiteOverrides = Partial<Record<SuperSuiteFeatureKey, boolean>>

/** Where the Settings view writes a switch: every project (user config) or this one. */
export type SuperSuiteScope = 'user' | 'project'

export type SuperSuiteTtlSource = 'engine' | 'config' | 'observed' | 'unknown'

export type SuperSuiteCache = {
  /** When the main loop's latest model request started (ms epoch), measured. */
  lastRequestAt: number | null
  /** The TTL in ms, when known from the engine, the config or an observed hit. */
  ttlMs: number | null
  ttlSource: SuperSuiteTtlSource
  /** Token counts of the latest completed turn, as the API reported them. */
  lastRead: number
  lastWrite: number
  lastUncached: number
  totalRead: number
  totalWrite: number
  totalUncached: number
  /** The `lastRequestAt` a warning was already raised for. */
  warnedFor: number | null
  /** The `lastRequestAt` already marked expired. */
  expiredFor: number | null
  /** Prompt caching switched off in the environment. */
  isDisabled: boolean
  /** Context tokens of the latest request, for TTL observation. */
  lastContextTokens: number
  /** When the request before the current turn started: the gap a TTL observation measures. */
  previousRequestAt: number | null
}

export type SuperSuiteContext = {
  percent: number | null
  tokens: number | null
  window: number | null
  /** The highest threshold already announced (0, warn or handoff percent). */
  warnedLevel: number
}

export type SuperSuiteSafetyOutcome = 'confirmed' | 'cancelled' | 'denied' | 'unconfirmed' | 'review' | 'worktree'

export type SuperSuiteSafetyEvent = {
  at: number
  kind: string
  title: string
  detail: string
  outcome: SuperSuiteSafetyOutcome
}

export type SuperSuiteSafety = {
  events: SuperSuiteSafetyEvent[]
  review: { path: string; diff: string; note: string } | null
  /** Acknowledged collisions: `${path}|${otherSession}|${otherAt}`. */
  acks: string[]
  /** Existing files overwritten during the current turn. */
  turnOverwrites: string[]
  /** Set once the person confirmed a bulk overwrite this turn. */
  bulkAcked: boolean
}

export type SuperSuiteStageName = 'Audit' | 'Research' | 'Plan' | 'Build'
export type SuperSuiteStageStatus = 'completed' | 'active' | 'pending' | 'skipped' | 'blocked'

export type SuperSuiteStage = {
  name: SuperSuiteStageName
  status: SuperSuiteStageStatus
  evidence: string | null
  isManual: boolean
}

export type SuperSuiteHostItem = {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export type SuperSuiteProgress = {
  stages: SuperSuiteStage[]
  host: { source: string; items: SuperSuiteHostItem[] } | null
  activeTask: string | null
  blocker: string | null
  /** Set once Build was verified complete; the next prompt starts a new task. */
  isTaskDone: boolean
}

export type SuperSuiteConfidence = 'high' | 'medium' | 'low'
export type SuperSuiteAssumptionStatus = 'pending' | 'approved' | 'rejected' | 'revised'

export type SuperSuiteAssumption = {
  id: number
  description: string
  evidence: string
  confidence: SuperSuiteConfidence
  affects: string
  status: SuperSuiteAssumptionStatus
  revision: string | null
  note: string | null
  source: 'model' | 'user'
  at: number
  /** Whether the model has been told about the latest review decision. */
  isCommunicated: boolean
}

export type SuperSuiteWork = 'idle' | 'working' | 'ready' | 'error'

export type SuperSuiteEnhance = {
  status: SuperSuiteWork
  original: string
  enhanced: string
  notes: string[]
  skills: string[]
  error: string | null
}

export type SuperSuiteCritiqueReport = {
  strengths: string[]
  weaknesses: string[]
  correctness: string
  missing: string[]
  risks: string[]
  maintainability: string
  improvements: string[]
  quickFix: { summary: string; files: string[]; steps: string[] } | null
}

export type SuperSuiteCritique = {
  status: SuperSuiteWork
  target: string
  report: SuperSuiteCritiqueReport | null
  error: string | null
  /** Set while an approved Quick Fix turn runs, so no critique loops on it. */
  isFixing: boolean
}

export type SuperSuiteHandoff = {
  status: SuperSuiteWork
  path: string | null
  text: string
  source: 'model' | 'tracked' | null
  error: string | null
  isArmed: boolean
}

export type SuperSuiteNextSteps = {
  summary: string
  changed: string[]
  verification: string
  steps: string[]
  at: number
  source: 'model' | 'heuristic'
}

export type SuperSuiteVerification = { command: string; ok: boolean; at: number }

export type SuperSuiteFacts = {
  /** Files changed this turn (absolute or as the tool named them). */
  turnFiles: string[]
  turnTools: number
  turnFailures: number
  turnCommands: string[]
  turnStartedAt: number | null
  /** Across the session. */
  files: string[]
  commands: string[]
  verifications: SuperSuiteVerification[]
  objective: string
  lastPrompt: string
  turns: number
}

export type SuperSuiteSeen = Record<string, number>

export type SuperSuiteRegistryEntry = { at: number; hash: string | null }

declare module 'claude-code' {
  interface PluginState {
    'super-suite': {
      cache: SuperSuiteCache
      ctx: SuperSuiteContext
      safety: SuperSuiteSafety
      progress: SuperSuiteProgress
      assumptions: SuperSuiteAssumption[]
      enhance: SuperSuiteEnhance
      critique: SuperSuiteCritique
      handoff: SuperSuiteHandoff
      next: SuperSuiteNextSteps | null
      facts: SuperSuiteFacts
      seen: SuperSuiteSeen
      registry: Record<string, SuperSuiteRegistryEntry>
      view: SuperSuiteView
      projectOverrides: SuperSuiteOverrides
      settingsScope: SuperSuiteScope
      isBandHidden: boolean
      isNativeWrapUp: boolean
      isRestored: boolean
    }
  }
}
