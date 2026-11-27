import type { ToolSpec } from 'claude-code'

import { ASSUMPTION_TOOL } from '../core/state'
import { asString, clip, oneLine } from '../core/util'
import type { SuperSuiteAssumption, SuperSuiteConfidence } from '../../types'

/**
 * Assumption Tracker. Assumptions come from two visible places only: Claude
 * stating one through the suite's `record_assumption` tool, or the person adding
 * one. Nothing here reads hidden reasoning. The person approves, rejects or
 * revises each; a rejection or revision is told to Claude with the next prompt,
 * and a targeted correction is offered.
 */

export const ASSUMPTION_TOOL_SPEC: ToolSpec = {
  name: ASSUMPTION_TOOL,
  description:
    'Record a meaningful assumption you are making that affects project decisions and that the user has not confirmed (for example a framework version, an API contract, which file is authoritative, a requirement you inferred). The user reviews each one and may approve, reject or revise it. Do not record trivial or already-confirmed facts.',
  inputSchema: {
    type: 'object',
    properties: {
      description: { type: 'string', description: 'The assumption, one sentence.' },
      evidence: { type: 'string', description: 'What it is based on: a file, an instruction, a convention seen, or "none".' },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      affects: { type: 'string', description: 'The work or files that depend on it.' },
    },
    required: ['description', 'confidence', 'affects'],
  },
  isDeferred: false,
}

export const ASSUMPTION_SECTION =
  'Assumption tracking (Super Suite plugin): when you make a meaningful assumption that shapes project decisions and the user has not confirmed it, record it once with the mcp__super-suite__record_assumption tool before relying on it. Skip trivial ones. When the user rejects or revises one, you will be told; correct the affected work.'

const CONFIDENCE = new Set(['high', 'medium', 'low'])

export function addAssumption(
  list: readonly SuperSuiteAssumption[],
  input: Readonly<Record<string, unknown>>,
  now: number,
  source: 'model' | 'user',
): { list: SuperSuiteAssumption[]; added: SuperSuiteAssumption | null; duplicateOf: number | null } {
  const description = clip(oneLine(asString(input.description)), 400)
  if (description === '') return { list: [...list], added: null, duplicateOf: null }
  const same = list.find(a => a.description.toLowerCase() === description.toLowerCase())
  if (same !== undefined) return { list: [...list], added: null, duplicateOf: same.id }
  const confidence = (CONFIDENCE.has(asString(input.confidence)) ? asString(input.confidence) : 'medium') as SuperSuiteConfidence
  const added: SuperSuiteAssumption = {
    id: list.reduce((max, a) => Math.max(max, a.id), 0) + 1,
    description,
    evidence: clip(oneLine(asString(input.evidence, 'none stated')), 300) || 'none stated',
    confidence,
    affects: clip(oneLine(asString(input.affects, 'unspecified')), 300) || 'unspecified',
    status: source === 'user' ? 'approved' : 'pending',
    revision: null,
    note: null,
    source,
    at: now,
    isCommunicated: true,
  }
  return { list: [...list, added].slice(-100), added, duplicateOf: null }
}

export type Review = { action: 'approve' } | { action: 'reject'; note?: string } | { action: 'revise'; text: string } | { action: 'reset' }

export function reviewAssumption(list: readonly SuperSuiteAssumption[], id: number, review: Review): SuperSuiteAssumption[] {
  return list.map(a => {
    if (a.id !== id) return a
    switch (review.action) {
      case 'approve':
        return { ...a, status: 'approved', isCommunicated: a.status === 'pending' || a.status === 'approved' }
      case 'reject':
        return { ...a, status: 'rejected', note: review.note?.trim() || null, isCommunicated: false }
      case 'revise':
        return { ...a, status: 'revised', revision: clip(oneLine(review.text), 400), isCommunicated: false }
      case 'reset':
        return { ...a, status: 'pending', revision: null, note: null, isCommunicated: true }
    }
  })
}

/** What Claude should be told with the next prompt: each decision it has not heard yet. */
export function decisionNotes(list: readonly SuperSuiteAssumption[]): string[] {
  return list
    .filter(a => !a.isCommunicated && (a.status === 'rejected' || a.status === 'revised' || a.status === 'approved'))
    .map(a =>
      a.status === 'rejected'
        ? `The user REJECTED assumption #${a.id}: "${a.description}"${a.note ? ` (reason: ${a.note})` : ''}. Do not rely on it. Affected: ${a.affects}.`
        : a.status === 'revised'
          ? `The user REVISED assumption #${a.id}: "${a.description}" is now "${a.revision}". Affected: ${a.affects}.`
          : `The user approved assumption #${a.id}: "${a.description}".`,
    )
}

export const markCommunicated = (list: readonly SuperSuiteAssumption[]): SuperSuiteAssumption[] =>
  list.map(a => (a.isCommunicated ? a : { ...a, isCommunicated: true }))

/** The targeted correction offered after a rejection or revision. */
export function correctionPrompt(a: SuperSuiteAssumption): string {
  const change =
    a.status === 'revised'
      ? `I revised assumption #${a.id}: it was "${a.description}"; the correct assumption is "${a.revision}".`
      : `I rejected assumption #${a.id}: "${a.description}"${a.note ? ` — ${a.note}` : ''}.`
  return `${change} Revisit only the work that depended on it (${a.affects}): list what is affected, then correct it. Do not change unrelated files.`
}

export function parseIdAndRest(args: string): { id: number | null; rest: string } {
  const m = /^#?(\d+)\s*(.*)$/s.exec(args.trim())
  return m === null ? { id: null, rest: args.trim() } : { id: Number(m[1]), rest: (m[2] ?? '').trim() }
}
