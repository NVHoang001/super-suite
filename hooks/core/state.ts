import type {
  SuperSuiteAssumption,
  SuperSuiteCache,
  SuperSuiteContext,
  SuperSuiteCritique,
  SuperSuiteEnhance,
  SuperSuiteFacts,
  SuperSuiteHandoff,
  SuperSuiteProgress,
  SuperSuiteSafety,
  SuperSuiteNextSteps,
  SuperSuiteRegistryEntry,
  SuperSuiteSeen,
  SuperSuiteStage,
  SuperSuiteView,
} from '../../types'

/**
 * The suite's session state: the keys of `$.state` under `super-suite` are
 * declared once in the contract (types/index.d.ts), and their initial values
 * once here. Each file that reads or writes a key declares its `atom` beside its
 * use, because the engine's scan reads a state reference only from the file it
 * is used in; every such atom names the same key and the same initial value.
 */

export const INITIAL_CACHE: SuperSuiteCache = {
  lastRequestAt: null,
  ttlMs: null,
  ttlSource: 'unknown',
  lastRead: 0,
  lastWrite: 0,
  lastUncached: 0,
  totalRead: 0,
  totalWrite: 0,
  totalUncached: 0,
  warnedFor: null,
  expiredFor: null,
  isDisabled: false,
  lastContextTokens: 0,
  previousRequestAt: null,
}

export const INITIAL_CTX: SuperSuiteContext = { percent: null, tokens: null, window: null, warnedLevel: 0 }

export const INITIAL_SAFETY: SuperSuiteSafety = {
  events: [],
  review: null,
  acks: [],
  turnOverwrites: [],
  bulkAcked: false,
}

export const STAGE_NAMES = ['Audit', 'Research', 'Plan', 'Build'] as const

export const initialStages = (): SuperSuiteStage[] =>
  STAGE_NAMES.map(name => ({ name, status: 'pending', evidence: null, isManual: false }))

export const INITIAL_PROGRESS: SuperSuiteProgress = {
  stages: initialStages(),
  host: null,
  activeTask: null,
  blocker: null,
  isTaskDone: false,
}

export const INITIAL_ENHANCE: SuperSuiteEnhance = {
  status: 'idle',
  original: '',
  enhanced: '',
  notes: [],
  skills: [],
  error: null,
}

export const INITIAL_CRITIQUE: SuperSuiteCritique = {
  status: 'idle',
  target: '',
  report: null,
  error: null,
  isFixing: false,
}

export const INITIAL_HANDOFF: SuperSuiteHandoff = {
  status: 'idle',
  path: null,
  text: '',
  source: null,
  error: null,
  isArmed: false,
}

export const INITIAL_FACTS: SuperSuiteFacts = {
  turnFiles: [],
  turnTools: 0,
  turnFailures: 0,
  turnCommands: [],
  turnStartedAt: null,
  files: [],
  commands: [],
  verifications: [],
  objective: '',
  lastPrompt: '',
  turns: 0,
}

export const INITIAL_ASSUMPTIONS: SuperSuiteAssumption[] = []
export const INITIAL_NEXT: SuperSuiteNextSteps | null = null
export const INITIAL_SEEN: SuperSuiteSeen = {}
export const INITIAL_REGISTRY: Record<string, SuperSuiteRegistryEntry> = {}
export const INITIAL_VIEW: SuperSuiteView = 'dashboard'

export const PANE_ID = 'super-suite'
export const PLUGIN = 'super-suite'
export const ASSUMPTION_TOOL = 'record_assumption'
export const ASSUMPTION_TOOL_FULL = `mcp__${PLUGIN}__${ASSUMPTION_TOOL}`
