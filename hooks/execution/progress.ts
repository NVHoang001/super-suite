import { initialStages, STAGE_NAMES } from '../core/state'
import type {
  SuperSuiteHostItem,
  SuperSuiteProgress,
  SuperSuiteStage,
  SuperSuiteStageName,
  SuperSuiteStageStatus,
} from '../../types'

/**
 * Plan Progress: stages move on verified milestones, never on tool-call counts.
 * Audit starts with the first read-only look at the project; Research with a web
 * or documentation lookup; Plan with a plan or task list; Build with the first
 * change that landed; Build completes only when a check (tests, build, lint,
 * type-check) passes after the last change. Stages a task never needed are
 * skipped, so a small task can be Build alone. Pure, for tests.
 */

export type ProgressSignal =
  | { kind: 'audit'; evidence: string }
  | { kind: 'research'; evidence: string }
  | { kind: 'plan'; evidence: string }
  | { kind: 'plan-approved'; evidence: string }
  | { kind: 'build'; evidence: string }
  | { kind: 'verify'; ok: boolean; evidence: string }
  | { kind: 'new-task' }

const indexOf = (name: SuperSuiteStageName): number => STAGE_NAMES.indexOf(name)

const started = (stage: SuperSuiteStage): boolean => stage.status !== 'pending'

/** Makes stage `idx` active: earlier active stages complete, earlier untouched ones are skipped. */
function activate(stages: SuperSuiteStage[], idx: number, evidence: string): SuperSuiteStage[] {
  // Never move backwards: an earlier signal after a later stage began changes nothing.
  if (stages.some((stage, i) => i > idx && started(stage) && stage.status !== 'skipped')) return stages
  return stages.map((stage, i) => {
    if (stage.isManual) return stage
    if (i < idx) {
      if (stage.status === 'active' || stage.status === 'blocked') return { ...stage, status: 'completed' }
      if (stage.status === 'pending') return { ...stage, status: 'skipped' }
      return stage
    }
    if (i === idx && stage.status !== 'active') {
      return { ...stage, status: 'active', evidence: stage.status === 'pending' || stage.status === 'skipped' ? evidence : stage.evidence ?? evidence }
    }
    return stage
  })
}

function setStage(stages: SuperSuiteStage[], name: SuperSuiteStageName, status: SuperSuiteStageStatus, evidence: string | null): SuperSuiteStage[] {
  return stages.map(stage => (stage.name === name && !stage.isManual ? { ...stage, status, evidence: evidence ?? stage.evidence } : stage))
}

export function applySignal(progress: SuperSuiteProgress, signal: ProgressSignal): SuperSuiteProgress {
  const build = progress.stages[indexOf('Build')] as SuperSuiteStage
  switch (signal.kind) {
    case 'new-task':
      return progress.isTaskDone ? { stages: initialStages(), host: null, activeTask: null, blocker: null, isTaskDone: false } : progress
    case 'audit':
      return { ...progress, stages: activate(progress.stages, indexOf('Audit'), signal.evidence) }
    case 'research':
      return { ...progress, stages: activate(progress.stages, indexOf('Research'), signal.evidence) }
    case 'plan':
      return { ...progress, stages: activate(progress.stages, indexOf('Plan'), signal.evidence) }
    case 'plan-approved': {
      const stages = activate(progress.stages, indexOf('Plan'), signal.evidence)
      return { ...progress, stages: setStage(stages, 'Plan', 'completed', signal.evidence) }
    }
    case 'build': {
      const stages = build.status === 'completed' || build.status === 'blocked'
        ? setStage(progress.stages, 'Build', 'active', signal.evidence)
        : activate(progress.stages, indexOf('Build'), signal.evidence)
      return { ...progress, stages, isTaskDone: false }
    }
    case 'verify': {
      if (build.status !== 'active' && build.status !== 'blocked') return progress
      return signal.ok
        ? { ...progress, stages: setStage(progress.stages, 'Build', 'completed', signal.evidence), blocker: null, isTaskDone: true }
        : { ...progress, stages: setStage(progress.stages, 'Build', 'blocked', signal.evidence), blocker: signal.evidence }
    }
  }
}

/** A person's override from /progress: the stage keeps it until they reset. */
export function setManual(progress: SuperSuiteProgress, name: SuperSuiteStageName, status: SuperSuiteStageStatus | 'auto'): SuperSuiteProgress {
  return {
    ...progress,
    stages: progress.stages.map(stage =>
      stage.name === name
        ? status === 'auto'
          ? { ...stage, isManual: false }
          : { ...stage, status, isManual: true, evidence: 'set by you' }
        : stage,
    ),
  }
}

/** Completion: the host's task list when it keeps one, else the stages that apply. */
export function percentOf(progress: SuperSuiteProgress): number {
  const items = progress.host?.items ?? []
  if (items.length > 0) return Math.round((items.filter(i => i.status === 'completed').length / items.length) * 100)
  const applicable = progress.stages.filter(s => s.status !== 'skipped')
  if (applicable.length === 0 || !progress.stages.some(started)) return 0
  return Math.round((applicable.filter(s => s.status === 'completed').length / applicable.length) * 100)
}

export function activeTaskOf(progress: SuperSuiteProgress): string | null {
  const item = progress.host?.items.find(i => i.status === 'in_progress')
  if (item !== undefined) return item.content
  return progress.activeTask
}

export function phaseOf(progress: SuperSuiteProgress): string | null {
  const stage = progress.stages.find(s => s.status === 'active' || s.status === 'blocked')
  return stage === undefined ? null : stage.name
}

const STATUS = new Set(['pending', 'in_progress', 'completed'])

function asItems(list: unknown, idOf: (index: number) => string): SuperSuiteHostItem[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((raw, index) => {
    if (typeof raw !== 'object' || raw === null) return []
    const item = raw as Record<string, unknown>
    const content = typeof item.content === 'string' ? item.content : typeof item.subject === 'string' ? item.subject : ''
    const status = typeof item.status === 'string' && STATUS.has(item.status) ? (item.status as SuperSuiteHostItem['status']) : 'pending'
    return content === '' ? [] : [{ id: idOf(index), content, status }]
  })
}

/**
 * Folds a host plan tool call into the mirrored task list: TodoWrite, the task
 * tools (TaskCreate, TaskUpdate), and the desktop app's plan list
 * (`update_plan`: a whole list, `advance`, or `done`/`start`). Undefined when
 * the call says nothing about the plan.
 */
export function applyHostPlan(
  host: SuperSuiteProgress['host'],
  tool: string,
  input: Readonly<Record<string, unknown>>,
  createdId?: string,
): SuperSuiteProgress['host'] | undefined {
  if (tool === 'TodoWrite') {
    return { source: 'TodoWrite', items: asItems(input.todos, i => `todo-${i}`) }
  }
  if (tool.endsWith('update_plan')) {
    if (Array.isArray(input.items)) return { source: 'plan', items: asItems(input.items, i => `plan-${i + 1}`) }
    if (host === null || host.source !== 'plan') return undefined
    const items = host.items.map(i => ({ ...i }))
    if (input.advance === true) {
      const current = items.findIndex(i => i.status === 'in_progress')
      if (current >= 0) (items[current] as SuperSuiteHostItem).status = 'completed'
      const following = items.findIndex((i, n) => n > current && i.status === 'pending')
      if (following >= 0) (items[following] as SuperSuiteHostItem).status = 'in_progress'
    }
    if (Array.isArray(input.done)) {
      for (const n of input.done) if (typeof n === 'number' && items[n - 1] !== undefined) (items[n - 1] as SuperSuiteHostItem).status = 'completed'
    }
    if (typeof input.start === 'number' && items[input.start - 1] !== undefined) {
      for (const i of items) if (i.status === 'in_progress') i.status = 'pending'
      ;(items[input.start - 1] as SuperSuiteHostItem).status = 'in_progress'
    }
    return { source: 'plan', items }
  }
  if (tool === 'TaskCreate' && typeof input.subject === 'string') {
    const items = host?.source === 'tasks' ? host.items : []
    return { source: 'tasks', items: [...items, { id: createdId ?? `task-${items.length + 1}`, content: input.subject, status: 'pending' }] }
  }
  if (tool === 'TaskUpdate' && typeof input.taskId === 'string' && host?.source === 'tasks') {
    if (input.status === 'deleted') return { source: 'tasks', items: host.items.filter(i => i.id !== input.taskId) }
    return {
      source: 'tasks',
      items: host.items.map(i =>
        i.id === input.taskId
          ? {
              ...i,
              content: typeof input.subject === 'string' ? input.subject : i.content,
              status: typeof input.status === 'string' && STATUS.has(input.status) ? (input.status as SuperSuiteHostItem['status']) : i.status,
            }
          : i,
      ),
    }
  }
  return undefined
}

export const STAGE_MARK: Record<SuperSuiteStageStatus, string> = {
  completed: '✓',
  active: '●',
  pending: '○',
  skipped: '–',
  blocked: '✗',
}
