import type { SuperSuiteAssumption, SuperSuiteFacts, SuperSuiteNextSteps } from '../../types'
import { asString, asStrings, baseName, clip, extractJson, oneLine, unique } from '../core/util'
import { turnVerification } from './facts'

/**
 * Next Steps: after a substantive turn, an outcome summary, what changed,
 * whether verification passed, and exactly three actionable steps grounded in
 * the turn's recorded facts. A trivial turn (no change, few tools, short reply)
 * gets nothing and costs nothing.
 */

export function isSubstantive(facts: SuperSuiteFacts, answer: string): boolean {
  return facts.turnFiles.length > 0 || facts.turnTools >= 3 || answer.trim().length >= 800
}

export function verificationText(facts: SuperSuiteFacts): string {
  const check = turnVerification(facts)
  if (check === null) return facts.turnFiles.length > 0 ? 'not run: no test, build or lint command ran after the changes' : 'not applicable'
  return check.ok ? `passed: ${clip(check.command, 80)}` : `failed: ${clip(check.command, 80)}`
}

/** Three steps from the recorded facts alone, no model call. */
export function heuristicSteps(
  facts: SuperSuiteFacts,
  context: { pendingAssumptions: number; contextPercent: number | null; handoffPercent: number },
): string[] {
  const steps: string[] = []
  const check = turnVerification(facts)
  const files = facts.turnFiles.map(baseName)
  const named = files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '')

  if (check !== null && !check.ok) steps.push(`Fix the failing check, then re-run it: \`${clip(check.command, 80)}\``)
  if (files.length > 0 && check === null) steps.push(`Verify the changes to ${named} by running the project's tests or build`)
  if (context.pendingAssumptions > 0) steps.push(`Review ${context.pendingAssumptions} pending assumption${context.pendingAssumptions === 1 ? '' : 's'} (/assumptions) before building further on them`)
  if (files.length > 0) steps.push(`Review the diff of ${named} (git diff) before committing`)
  if (facts.turnFailures > 0) steps.push(`Look into the ${facts.turnFailures} tool call${facts.turnFailures === 1 ? '' : 's'} that failed this turn`)
  if (context.contextPercent !== null && context.contextPercent >= context.handoffPercent) steps.push('Generate a handoff (/autohandoff) and continue in a clean session')
  if (files.length > 0 && check?.ok === true) steps.push('Commit the verified changes with a descriptive message')
  steps.push('Run /critique on the latest response to check for missed requirements')
  steps.push('State the next task, or confirm this one is complete')
  steps.push('Ask for the open questions and risks that remain in this work')
  return unique(steps).slice(0, 3)
}

export function nextStepsPrompt(facts: SuperSuiteFacts, answer: string, verification: string): string {
  return [
    'The Super Suite plugin asks for a short end-of-turn report. Use only what the conversation shows; do not call tools.',
    `Recorded facts for this turn: files changed: ${facts.turnFiles.length ? facts.turnFiles.slice(0, 30).join(', ') : 'none'}; commands run: ${facts.turnCommands.length ? facts.turnCommands.slice(-8).map(c => clip(oneLine(c), 100)).join(' | ') : 'none'}; verification: ${verification}; failed tool calls: ${facts.turnFailures}.`,
    `Your final answer this turn (excerpt): """${clip(answer, 3000)}"""`,
    'Reply with JSON only: {"summary": one sentence on the outcome, "changed": [short items], "steps": [exactly three concrete, actionable next steps that follow from this work]}.',
  ].join('\n\n')
}

/** Reads a model's report; undefined unless it holds a summary and three steps. */
export function parseNextSteps(text: string): { summary: string; changed: string[]; steps: string[] } | undefined {
  const parsed = extractJson(text)
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const o = parsed as Record<string, unknown>
  const steps = asStrings(o.steps, 3)
  const summary = asString(o.summary)
  if (steps.length !== 3 || summary === '') return undefined
  return { summary: clip(summary, 300), changed: asStrings(o.changed, 10).map(s => clip(s, 160)), steps: steps.map(s => clip(s, 200)) }
}

export function summarizeFromFacts(facts: SuperSuiteFacts, answer: string): string {
  const first = oneLine(answer).split(/(?<=[.!?])\s/)[0] ?? ''
  if (first !== '') return clip(first, 240)
  return facts.turnFiles.length > 0 ? `Changed ${facts.turnFiles.length} file(s).` : 'Turn completed.'
}

export function renderNextSteps(next: SuperSuiteNextSteps): string {
  return [
    `Next steps · ${next.summary}`,
    next.changed.length ? `Changed: ${next.changed.slice(0, 6).join('; ')}` : 'Changed: nothing on disk',
    `Verification: ${next.verification}`,
    ...next.steps.map((step, i) => `${i + 1}. ${step}`),
  ].join('\n')
}

export const pendingCount = (list: readonly SuperSuiteAssumption[]): number => list.filter(a => a.status === 'pending').length
