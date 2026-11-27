import type { ModelTextBlock } from 'claude-code'

import { asString, asStrings, clip, extractJson } from '../core/util'

/**
 * Prompt Enhancer: rewrites the person's draft into a prompt with its goal,
 * constraints, deliverables and measurable acceptance criteria, using the
 * project's own instructions and the skills actually installed. The result is
 * only a proposal: it replaces the draft or is submitted on the person's press.
 */

export const ENHANCE_SYSTEM = [
  'You improve a software developer\'s draft prompt for Claude Code, an agentic coding assistant.',
  'Keep the author\'s intent, scope and language. Never invent requirements that neither the draft nor the project instructions support; when you infer a constraint, say it is inferred.',
  'Produce a prompt with these parts, each only when it adds something: Goal; Context (relevant project conventions from the instructions given); Constraints (what must not change, compatibility, security); Deliverables (files, commands, docs); Acceptance criteria (measurable checks: tests that pass, commands that succeed, observable behaviour); Skills or commands to use (only from the list given).',
  'Be concise: the improved prompt should be as short as it can be while complete.',
  'Reply with JSON only: {"prompt": "<the improved prompt>", "notes": ["<each missing constraint or clarification you added, one line each>"], "skills": ["<names from the list worth using>"]}',
].join('\n')

export type SkillLine = { name: string; description: string }

export function enhanceBlocks(draft: string, instructions: string, skills: readonly SkillLine[]): ModelTextBlock[] {
  const skillText = skills.length
    ? skills.map(s => `- /${s.name}: ${clip(s.description, 140)}`).join('\n')
    : '(none installed beyond the built-ins)'
  return [
    {
      text: `Project instructions (CLAUDE.md and AGENTS.md, nearest last):\n${instructions === '' ? '(none found)' : clip(instructions, 12_000)}\n\nInstalled skills and commands:\n${skillText}`,
      cache: true,
    },
    { text: `Draft prompt to improve:\n"""\n${draft}\n"""` },
  ]
}

export function parseEnhance(text: string): { prompt: string; notes: string[]; skills: string[] } | undefined {
  const parsed = extractJson(text)
  if (typeof parsed === 'object' && parsed !== null) {
    const o = parsed as Record<string, unknown>
    const prompt = asString(o.prompt)
    if (prompt !== '') return { prompt, notes: asStrings(o.notes, 10), skills: asStrings(o.skills, 8) }
  }
  return undefined
}

/** A revision request folds the person's instruction into a second pass over the last proposal. */
export function reviseBlocks(original: string, proposal: string, instruction: string): ModelTextBlock[] {
  return [
    { text: `Original draft:\n"""\n${original}\n"""` },
    { text: `Your previous improved prompt:\n"""\n${proposal}\n"""\n\nRevise it as follows, then reply with the same JSON shape:\n${instruction}` },
  ]
}
