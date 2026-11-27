import type { SessionMessage } from 'claude-code'

import { asString, asStrings, clip, extractJson } from '../core/util'
import type { SuperSuiteCritiqueReport } from '../../types'

/**
 * Self-Critique: a review of the latest substantive response, run once on the
 * person's request over the session's own transcript (a fork, served from the
 * prompt cache). Quick Fix proposes the improvements and changes nothing until
 * the person approves it, and then only through Claude's ordinary, permissioned
 * tools, scoped to the files the critique names.
 */

/** The latest assistant message that did real work: tool use, or a reply of some length. */
export function pickTarget(messages: readonly SessionMessage[]): { text: string; tools: string[]; request: string } | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as SessionMessage
    if (m.role !== 'assistant') continue
    const tools = (m.toolUses ?? []).map(u => u.tool)
    if (m.text.trim().length >= 200 || tools.length > 0) {
      // Gather the run of assistant messages that make up that turn's work.
      const parts: string[] = [m.text]
      const used: string[] = [...tools]
      let request = ''
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = messages[j] as SessionMessage
        if (prev.role === 'user' && (prev.text ?? '').trim() !== '' && !(prev.toolResults?.length)) {
          request = prev.text
          break
        }
        if (prev.role === 'assistant') {
          parts.unshift(prev.text)
          used.unshift(...(prev.toolUses ?? []).map(u => u.tool))
        }
      }
      return { text: parts.filter(p => p.trim() !== '').join('\n\n'), tools: used, request }
    }
  }
  return null
}

export function critiquePrompt(target: { text: string; tools: string[] }, requirements: string): string {
  return [
    'The Super Suite plugin asks you for a candid self-critique. Evaluate your most recent substantive response and the work it reports, quoted below, against what the user asked. Judge only what is visible in the conversation; do not claim knowledge of hidden reasoning. Do not call tools.',
    requirements === '' ? '' : `The user's request for that work (excerpt): """${clip(requirements, 2000)}"""`,
    `Tools used in that response: ${target.tools.length ? [...new Set(target.tools)].join(', ') : 'none'}.`,
    `Response under review (excerpt): """${clip(target.text, 6000)}"""`,
    'Reply with JSON only: {"strengths": [..], "weaknesses": [..], "correctness": "<one or two sentences>", "missing": [requirements not met], "risks": [security and edge-case risks], "maintainability": "<one or two sentences>", "improvements": [concrete improvements], "quickFix": {"summary": "<what to fix>", "files": [paths it would touch], "steps": [ordered concrete steps]} or null when nothing needs fixing}. Each list at most 6 short items.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function parseCritique(text: string): SuperSuiteCritiqueReport | undefined {
  const parsed = extractJson(text)
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const o = parsed as Record<string, unknown>
  const qf = typeof o.quickFix === 'object' && o.quickFix !== null ? (o.quickFix as Record<string, unknown>) : null
  const quickFix =
    qf !== null && asStrings(qf.steps, 10).length > 0
      ? { summary: clip(asString(qf.summary, 'Apply the improvements'), 300), files: asStrings(qf.files, 20), steps: asStrings(qf.steps, 10).map(s => clip(s, 300)) }
      : null
  const report: SuperSuiteCritiqueReport = {
    strengths: asStrings(o.strengths, 6),
    weaknesses: asStrings(o.weaknesses, 6),
    correctness: clip(asString(o.correctness), 600),
    missing: asStrings(o.missing, 6),
    risks: asStrings(o.risks, 6),
    maintainability: clip(asString(o.maintainability), 600),
    improvements: asStrings(o.improvements, 6),
    quickFix,
  }
  const isEmpty = report.strengths.length + report.weaknesses.length + report.improvements.length === 0 && report.correctness === ''
  return isEmpty ? undefined : report
}

/** The prompt an approved Quick Fix submits: the approved steps, bounded to the named files. */
export function quickFixPrompt(report: SuperSuiteCritiqueReport): string {
  const fix = report.quickFix
  if (fix === null) return ''
  return [
    `Apply this approved Quick Fix from the self-critique: ${fix.summary}`,
    ...fix.steps.map((s, i) => `${i + 1}. ${s}`),
    fix.files.length
      ? `Touch only these files: ${fix.files.join(', ')}. If a step needs another file, stop and ask first.`
      : 'Change only what these steps require; ask before touching anything else.',
    'Verify the result (tests, build or lint as the project uses) and report what changed.',
  ].join('\n')
}

export function renderCritique(report: SuperSuiteCritiqueReport): string {
  const list = (title: string, items: readonly string[]) => (items.length ? [`${title}:`, ...items.map(i => `  - ${i}`)] : [])
  return [
    ...list('Strengths', report.strengths),
    ...list('Weaknesses', report.weaknesses),
    ...(report.correctness ? [`Correctness: ${report.correctness}`] : []),
    ...list('Missing requirements', report.missing),
    ...list('Security and edge-case risks', report.risks),
    ...(report.maintainability ? [`Maintainability: ${report.maintainability}`] : []),
    ...list('Suggested improvements', report.improvements),
    ...(report.quickFix ? [`Quick Fix available: ${report.quickFix.summary}`] : ['No Quick Fix proposed.']),
  ].join('\n')
}
