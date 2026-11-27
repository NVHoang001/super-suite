import type { EngineInterface } from 'claude-code'

import { dataDir } from '../core/paths'
import { clip, fileStamp, isTypedPrompt, joinPath, oneLine, projectSlug, stamp } from '../core/util'
import { percentOf } from '../execution/progress'
import type { SuperSuiteAssumption, SuperSuiteFacts, SuperSuiteProgress } from '../../types'

/**
 * Auto Handoff: a concise executive handoff of the session, written to
 * `<data>/handoffs/<project>/handoff-<time>.md` (and `latest.md`), never inside
 * the project. "Arming" it makes the next session in that project start with it:
 * the first prompt there carries it as context, once.
 */

export const HANDOFF_SECTIONS = [
  'Current objective',
  'Completed work',
  'Files changed',
  'Important decisions',
  'Confirmed assumptions',
  'Risks and unresolved problems',
  'Remaining tasks',
  'Key paths and references',
  'Exact next recommended action',
] as const

export type HandoffInputs = {
  project: string
  sessionId: string
  now: number
  facts: SuperSuiteFacts
  progress: SuperSuiteProgress
  assumptions: readonly SuperSuiteAssumption[]
  contextPercent: number | null
}

function trackedBlock(inputs: HandoffInputs): string {
  const { facts, progress, assumptions } = inputs
  const checks = facts.verifications.slice(-5).map(v => `${v.ok ? 'passed' : 'FAILED'}: ${clip(oneLine(v.command), 100)}`)
  const stages = progress.stages.map(s => `${s.name} ${s.status}`).join(', ')
  const items = progress.host?.items.map(i => `[${i.status}] ${i.content}`) ?? []
  return [
    `Files changed (recorded): ${facts.files.length ? facts.files.slice(-60).join(', ') : 'none'}`,
    `Checks run: ${checks.length ? checks.join('; ') : 'none recorded'}`,
    `Progress: ${stages} (${percentOf(progress)}%)${progress.blocker ? `; blocker: ${progress.blocker}` : ''}`,
    items.length ? `Task list: ${items.join(' | ')}` : '',
    `Assumptions: ${assumptions.length ? assumptions.map(a => `#${a.id} [${a.status}] ${a.status === 'revised' ? a.revision : a.description}`).join(' | ') : 'none recorded'}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export function handoffPrompt(inputs: HandoffInputs): string {
  return [
    'The Super Suite plugin needs an executive handoff: the work continues in a clean session that has never seen this conversation and will read only this document. Write everything that session needs to carry on without asking the user to repeat themselves. Do not call tools. Use only what the conversation and the recorded facts below show; say "unknown" rather than guess.',
    `Recorded facts:\n${trackedBlock(inputs)}`,
    `Write Markdown with exactly these headings, in order, each with terse bullets (whole document under 1500 words): ${HANDOFF_SECTIONS.map(s => `"## ${s}"`).join(', ')}.`,
    [
      `The project root is ${inputs.project}.`,
      'Under "Current objective": the goal in the user\'s terms, the project root, and the user\'s standing instructions (language and form of address to reply in, what not to do, when to commit, how they review work).',
      'Under "Completed work" and "Important decisions": what was done and decided, and why, including approaches tried and rejected.',
      'Under "Remaining tasks": the open items with the files or tickets they touch, and any question still waiting on the user.',
      'Under "Key paths and references": every absolute path the next session must open first, each with a few words on why and the line or symbol when known (code, briefs, tickets, specs, reports, logs, URLs, commands that reproduce or verify).',
      'Under "Exact next recommended action": one concrete action, and what the user last asked for if it is still unanswered.',
      'Include file paths, commands and identifiers verbatim, as absolute paths; leave out narration.',
    ].join(' '),
  ].join('\n\n')
}

/** Every heading present, in order: the check a model-written handoff must pass. */
export function hasAllSections(markdown: string): boolean {
  let at = 0
  for (const section of HANDOFF_SECTIONS) {
    const found = markdown.indexOf(`## ${section}`, at)
    if (found < 0) return false
    at = found
  }
  return true
}

/** A handoff built from the recorded facts alone, for when no model reply is available. */
export function trackedHandoff(inputs: HandoffInputs): string {
  const { facts, progress, assumptions } = inputs
  const failed = facts.verifications.filter(v => !v.ok).slice(-3)
  const pending = assumptions.filter(a => a.status === 'pending')
  const confirmed = assumptions.filter(a => a.status === 'approved' || a.status === 'revised')
  const remaining = progress.host?.items.filter(i => i.status !== 'completed').map(i => i.content) ?? []
  const stagesLeft = progress.stages.filter(s => s.status === 'active' || s.status === 'pending' || s.status === 'blocked').map(s => `${s.name} (${s.status})`)
  const next = failed.length
    ? `Fix the failing check and re-run it: \`${clip(failed.at(-1)?.command ?? '', 120)}\``
    : remaining[0] !== undefined
      ? `Continue with: ${remaining[0]}`
      : facts.files.length
        ? 'Run the project\'s tests or build to verify the recorded changes.'
        : 'Restate the objective and confirm the plan with the user.'
  return [
    '## Current objective',
    `- ${facts.objective ? clip(oneLine(facts.objective), 600) : 'unknown'}`,
    facts.lastPrompt && facts.lastPrompt !== facts.objective ? `- Latest request: ${clip(oneLine(facts.lastPrompt), 400)}` : '',
    '## Completed work',
    ...(progress.host?.items.filter(i => i.status === 'completed').map(i => `- ${i.content}`) ?? []),
    ...progress.stages.filter(s => s.status === 'completed').map(s => `- ${s.name} stage complete${s.evidence ? ` (${s.evidence})` : ''}`),
    ...facts.verifications.filter(v => v.ok).slice(-3).map(v => `- Check passed: \`${clip(v.command, 120)}\``),
    '## Files changed',
    ...(facts.files.length ? facts.files.slice(-60).map(f => `- ${f}`) : ['- none recorded']),
    '## Important decisions',
    '- Not recorded by the plugin; see the transcript (this handoff was built from tracked facts because no model reply was available).',
    '## Confirmed assumptions',
    ...(confirmed.length ? confirmed.map(a => `- #${a.id}: ${a.status === 'revised' ? a.revision : a.description}`) : ['- none']),
    '## Risks and unresolved problems',
    ...failed.map(v => `- Failing check: \`${clip(v.command, 120)}\``),
    ...pending.map(a => `- Unreviewed assumption #${a.id}: ${a.description}`),
    ...(progress.blocker ? [`- Blocker: ${progress.blocker}`] : []),
    ...(failed.length + pending.length === 0 && !progress.blocker ? ['- none recorded'] : []),
    '## Remaining tasks',
    ...(remaining.length ? remaining.map(r => `- ${r}`) : stagesLeft.length ? stagesLeft.map(s => `- ${s}`) : ['- none recorded']),
    '## Key paths and references',
    `- Project root: ${inputs.project}`,
    ...facts.files.slice(-15).map(f => `- ${f}`),
    '## Exact next recommended action',
    `- ${next}`,
  ]
    .filter(line => line !== '')
    .join('\n')
}

/**
 * Wraps the body with facts the plugin knows for certain, so they survive even
 * when the model's text leaves them out: the project root, where this file lives,
 * which session it came from, and the files recorded as changed (absolute).
 */
export function wrapHandoff(body: string, inputs: HandoffInputs, source: 'model' | 'tracked', filePath = ''): string {
  const { facts } = inputs
  return [
    `# Handoff — ${inputs.project}`,
    '',
    `Generated ${stamp(inputs.now)} UTC by Super Suite from session ${inputs.sessionId} (${source === 'model' ? 'written by the session model from the transcript' : 'built from tracked facts'}). Context at ${inputs.contextPercent ?? '?'}%.`,
    '',
    '## Where things are',
    `- Project root (work here): ${inputs.project}`,
    filePath ? `- This handoff file: ${filePath}` : '',
    `- Previous session id: ${inputs.sessionId} (its transcript stays saved and resumable)`,
    '',
    body.trim(),
    '',
    '## Recorded by the plugin (exact)',
    `- Files changed this session: ${facts.files.length ? facts.files.slice(-60).join(' | ') : 'none recorded'}`,
    facts.verifications.length ? `- Last checks: ${facts.verifications.slice(-5).map(v => `${v.ok ? 'passed' : 'FAILED'} \`${clip(oneLine(v.command), 120)}\``).join(' | ')}` : '',
    '',
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n')
}

export async function handoffDir($: EngineInterface, root: string): Promise<string> {
  return joinPath(await dataDir($), 'handoffs', await projectSlug(root))
}

/** Where a handoff written at `now` will be saved, known before the text is wrapped. */
export async function handoffFilePath($: EngineInterface, root: string, now: number): Promise<string> {
  return joinPath(await handoffDir($, root), `handoff-${fileStamp(now)}.md`)
}

export async function saveHandoff($: EngineInterface, root: string, now: number, text: string): Promise<string> {
  const dir = await handoffDir($, root)
  const path = await handoffFilePath($, root, now)
  await $.fs.write(path, text)
  await $.fs.write(joinPath(dir, 'latest.md'), text)
  return path
}

export type Armed = { path: string; at: number; sourceSession: string; clearedAt: number | null; consumedBy: string | null }

export async function readArmed($: EngineInterface, root: string): Promise<Armed | null> {
  const text = await $.fs.read(joinPath(await handoffDir($, root), 'armed.json')).catch(() => undefined)
  if (text === undefined) return null
  try {
    const armed = JSON.parse(text) as Armed
    return typeof armed.path === 'string' ? armed : null
  } catch {
    return null
  }
}

export async function writeArmed($: EngineInterface, root: string, armed: Armed): Promise<void> {
  await $.fs.write(joinPath(await handoffDir($, root), 'armed.json'), JSON.stringify(armed))
}

export const ARM_TTL_MS = 24 * 60 * 60_000

/**
 * The prompts a person typed in a transcript. `$.session.turns()` also counts
 * the command rows a session can open with (a `/clear` leaves two), which would
 * make a cleared or fresh session look as if it had already started.
 */
export function promptCount(messages: readonly { role: string; text: string }[]): number {
  return messages.filter(m => m.role === 'user' && isTypedPrompt(m.text)).length
}

/** Whether an armed handoff should ride this session's first typed prompt. */
export function shouldAttach(armed: Armed | null, sessionId: string, promptsSoFar: number, now: number): boolean {
  if (armed === null || armed.consumedBy !== null || now - armed.at > ARM_TTL_MS) return false
  if (armed.sourceSession !== sessionId) return promptsSoFar === 0
  // Same session id: only after the person cleared the conversation.
  return armed.clearedAt !== null && armed.clearedAt >= armed.at
}

export function handoffContext(text: string, path: string, root = ''): string {
  return [
    '# Handoff from a previous session — read before answering',
    `Handoff file: ${path}`,
    root ? `Project root: ${root}` : '',
    'This session CONTINUES that work; it did not start from nothing. The full handoff is inline below, so you do not need to open the file (it is the fallback if you need it again after the conversation is compacted).',
    'How to use it: (1) treat it as what you already know; (2) follow the standing instructions in it (reply language, form of address, what not to do, when to commit); (3) open the files under "Key paths and references" and "Files changed" before editing them; (4) do the "Exact next recommended action" unless the user\'s prompt below asks for something else; (5) begin your reply with one line stating the objective you are continuing. Ask the user only if the handoff leaves the objective unclear.',
    '',
    text,
  ]
    .filter((line, i) => line !== '' || i > 3)
    .join('\n')
}

/** A short standing pointer for the system prompt, so the path outlives compaction of the first prompt. */
export function handoffPointer(path: string, root: string): string {
  return `This session continues work from a previous one. Its handoff is at ${path} (project root ${root}). If you are unsure of the objective, decisions, files or next step, read that file before asking the user.`
}
