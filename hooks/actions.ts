import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { checkOption, FEATURES, isOn, switchValue } from './core/config'
import type { SuiteConfig } from './core/config'
import { saveSnapshot } from './core/persist'
import { baseConfig, loadProject, setProject, setSettings } from './core/project'
import { INITIAL_ASSUMPTIONS, INITIAL_CRITIQUE, INITIAL_CTX, INITIAL_ENHANCE, INITIAL_FACTS, INITIAL_HANDOFF, INITIAL_PROGRESS, INITIAL_VIEW, PANE_ID, PLUGIN } from './core/state'
import { clip, joinPath, oneLine } from './core/util'
import { setManual } from './execution/progress'
import { ENHANCE_SYSTEM, enhanceBlocks, parseEnhance, reviseBlocks } from './intelligence/enhance'
import { ASSUMPTION_TOOL_SPEC, correctionPrompt, reviewAssumption } from './intelligence/assumptions'
import type { Review } from './intelligence/assumptions'
import { critiquePrompt, parseCritique, pickTarget, quickFixPrompt } from './intelligence/critique'
import {
  handoffContext,
  handoffDir,
  handoffFilePath,
  handoffPrompt,
  hasAllSections,
  readArmed,
  saveHandoff,
  trackedHandoff,
  wrapHandoff,
  writeArmed,
} from './resource/handoff'
import type { HandoffInputs } from './resource/handoff'
import type { SuperSuiteFeatureKey, SuperSuiteScope, SuperSuiteStageName, SuperSuiteStageStatus, SuperSuiteView } from '../types'

const assumptionsState = atom({ plugin: 'super-suite', key: 'assumptions' } as const, INITIAL_ASSUMPTIONS)
const critiqueState = atom({ plugin: 'super-suite', key: 'critique' } as const, INITIAL_CRITIQUE)
const ctxState = atom({ plugin: 'super-suite', key: 'ctx' } as const, INITIAL_CTX)
const enhanceState = atom({ plugin: 'super-suite', key: 'enhance' } as const, INITIAL_ENHANCE)
const factsState = atom({ plugin: 'super-suite', key: 'facts' } as const, INITIAL_FACTS)
const handoffState = atom({ plugin: 'super-suite', key: 'handoff' } as const, INITIAL_HANDOFF)
const progressState = atom({ plugin: 'super-suite', key: 'progress' } as const, INITIAL_PROGRESS)
const viewState = atom({ plugin: 'super-suite', key: 'view' } as const, INITIAL_VIEW)

/**
 * Every operation the suite offers, in one place: a slash command and the
 * button that does the same thing both call these, so there is one
 * implementation, one state change and one set of checks per action.
 */

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * Queues a prompt as the person's next turn, from outside the current dispatch:
 * a command or press hook may not wait on a turn of its own making.
 */
function submitLater($: EngineInterface, text: string): void {
  $.clock.after(0, () => {
    void $.prompt.submit({ text }).catch((error: unknown) => $.ui.toast(`Could not send: ${errorText(error)}`))
  })
}

/** Shows a view in the suite's pane; resolves whether a surface placed it. */
export async function openView($: EngineInterface, view: SuperSuiteView, focus = false): Promise<boolean> {
  await update($, viewState, () => view)
  const opened = await $.ui.open({ id: PANE_ID, title: 'Super Suite', ...(focus ? { focus: true } : {}) }).catch(() => undefined)
  return opened?.isPlaced === true
}

// ── Prompt Enhancer ─────────────────────────────────────────────────────────

async function projectInstructions($: EngineInterface): Promise<string> {
  const found = await $.fs.ancestors({ names: ['CLAUDE.md', 'AGENTS.md', '.claude/CLAUDE.md'] }).catch(() => [])
  return found.map(f => `# ${joinPath(f.dir, f.name)}\n${f.content}`).join('\n\n')
}

async function installedSkills($: EngineInterface): Promise<{ name: string; description: string }[]> {
  const commands = await $.command.list().catch(() => [])
  return commands
    .filter(c => c.source !== 'builtin' && c.plugin !== PLUGIN)
    .slice(0, 80)
    .map(c => ({ name: c.name, description: c.description }))
}

export async function runEnhance($: EngineInterface, cfg: SuiteConfig, draftArg = ''): Promise<string> {
  const current = await read($, enhanceState)
  if (current.status === 'working') return 'An enhancement is already running.'
  const draft = draftArg.trim() !== '' ? draftArg.trim() : (await $.prompt.read()).text.trim()
  if (draft === '') {
    await update($, enhanceState, e => ({ ...e, status: 'error' as const, error: 'The prompt box is empty: type a draft first, or run /enhance <draft>.' }))
    return 'Nothing to enhance: type a draft in the prompt box first, or run /enhance <draft>.'
  }
  await update($, enhanceState, () => ({ ...INITIAL_ENHANCE, status: 'working' as const, original: draft }))
  void openView($, 'enhance')
  const [instructions, skills] = await Promise.all([projectInstructions($), installedSkills($)])
  const reply = await $.model.complete({
    model: cfg.assistModel,
    system: ENHANCE_SYSTEM,
    prompt: enhanceBlocks(draft, instructions, skills),
    maxTokens: 3000,
    timeoutMs: 120_000,
  })
  if (!reply.isAnswered) {
    const error = reply.reason === 'api-error' ? `API error ${reply.status ?? ''} (${reply.error})` : reply.reason
    await update($, enhanceState, e => ({ ...e, status: 'error' as const, error: `The model gave no answer: ${error}` }))
    return `Enhancement failed: ${error}.`
  }
  const parsed = parseEnhance(reply.text)
  const enhanced = parsed?.prompt ?? reply.text.trim()
  await update($, enhanceState, e => ({
    ...e,
    status: 'ready' as const,
    enhanced,
    notes: parsed?.notes ?? ['The model did not return the structured form; its reply is shown as is.'],
    skills: parsed?.skills ?? [],
    error: null,
  }))
  return enhanced
}

export async function reviseEnhance($: EngineInterface, cfg: SuiteConfig, instruction: string): Promise<void> {
  const current = await read($, enhanceState)
  if (current.status !== 'ready' || instruction.trim() === '') return
  await update($, enhanceState, e => ({ ...e, status: 'working' as const }))
  const reply = await $.model.complete({
    model: cfg.assistModel,
    system: ENHANCE_SYSTEM,
    prompt: reviseBlocks(current.original, current.enhanced, instruction.trim()),
    maxTokens: 3000,
    timeoutMs: 120_000,
  })
  const parsed = reply.isAnswered ? parseEnhance(reply.text) : undefined
  await update($, enhanceState, e =>
    reply.isAnswered
      ? { ...e, status: 'ready' as const, enhanced: parsed?.prompt ?? reply.text.trim(), notes: parsed?.notes ?? e.notes, skills: parsed?.skills ?? e.skills }
      : { ...e, status: 'ready' as const, error: `Revision failed: ${reply.reason}` },
  )
}

/** The person's approval: the proposal replaces the draft (editable there) or is sent as is. */
export async function applyEnhance($: EngineInterface, mode: 'replace' | 'submit'): Promise<string> {
  const current = await read($, enhanceState)
  if (current.status !== 'ready' || current.enhanced === '') return 'No enhanced prompt to use.'
  if (mode === 'replace') {
    const filled = await $.prompt.fill({ text: current.enhanced, mode: 'replace' }).catch(() => undefined)
    if (filled?.isFilled !== true) return 'The prompt box could not take the text here (no prompt box on this surface). Copy it from the preview instead.'
    await update($, enhanceState, () => INITIAL_ENHANCE)
    return 'The enhanced prompt replaced your draft. Edit it, then press Enter to send.'
  }
  await update($, enhanceState, () => INITIAL_ENHANCE)
  submitLater($, current.enhanced)
  return 'Sending the enhanced prompt.'
}

export async function discardEnhance($: EngineInterface): Promise<void> {
  await update($, enhanceState, () => INITIAL_ENHANCE)
}

// ── Self-Critique ───────────────────────────────────────────────────────────

export async function runCritique($: EngineInterface): Promise<string> {
  const current = await read($, critiqueState)
  if (current.status === 'working') return 'A critique is already running.'
  const messages = await $.session.messages()
  const target = pickTarget(messages)
  if (target === null) {
    await update($, critiqueState, c => ({ ...c, status: 'error' as const, error: 'No substantive response to critique yet.' }))
    return 'No substantive response to critique yet.'
  }
  await update($, critiqueState, () => ({ ...INITIAL_CRITIQUE, status: 'working' as const, target: clip(oneLine(target.text), 200) }))
  void openView($, 'critique')

  const prompt = critiquePrompt(target, target.request)
  let reply = await $.model.fork({ prompt })
  if (!reply.isAnswered && reply.reason === 'nothing-to-fork') {
    reply = await $.model.complete({ model: await $.session.model(), prompt, maxTokens: 3000, timeoutMs: 120_000 })
  }
  if (!reply.isAnswered) {
    await update($, critiqueState, c => ({ ...c, status: 'error' as const, error: `No critique: ${reply.reason}` }))
    return `Critique failed: ${reply.reason}.`
  }
  const report = parseCritique(reply.text)
  if (report === undefined) {
    await update($, critiqueState, c => ({ ...c, status: 'error' as const, error: 'The critique came back in an unreadable form.' }))
    return 'Critique failed: unreadable reply.'
  }
  await update($, critiqueState, c => ({ ...c, status: 'ready' as const, report, error: null }))
  return 'ok'
}

export async function applyQuickFix($: EngineInterface): Promise<string> {
  const current = await read($, critiqueState)
  const text = current.report === null ? '' : quickFixPrompt(current.report)
  if (text === '') return 'The critique proposed no Quick Fix.'
  await update($, critiqueState, c => ({ ...c, isFixing: true }))
  submitLater($, text)
  return 'Quick Fix approved and sent for Claude to apply.'
}

// ── Auto Handoff ────────────────────────────────────────────────────────────

async function handoffInputs($: EngineInterface): Promise<HandoffInputs> {
  return {
    project: await $.session.root(),
    sessionId: await $.session.id(),
    now: await $.clock.now(),
    facts: await read($, factsState),
    progress: await read($, progressState),
    assumptions: await read($, assumptionsState),
    contextPercent: (await read($, ctxState)).percent,
  }
}

// Set before the first await, so two presses in a row cannot both start a handoff
// (a state read and a later write would let both through). A reload clears it.
let isWritingHandoff = false

export async function runHandoff($: EngineInterface): Promise<string> {
  if (isWritingHandoff) return 'A handoff is already being generated.'
  isWritingHandoff = true
  try {
    return await writeHandoff($)
  } finally {
    isWritingHandoff = false
  }
}

async function writeHandoff($: EngineInterface): Promise<string> {
  await update($, handoffState, h => ({ ...h, status: 'working' as const, error: null }))
  void openView($, 'handoff')
  try {
    const inputs = await handoffInputs($)
    const reply = await $.model.fork({ prompt: handoffPrompt(inputs) })
    const isModel = reply.isAnswered && hasAllSections(reply.text)
    const body = isModel && reply.isAnswered ? reply.text : trackedHandoff(inputs)
    const source: 'model' | 'tracked' = isModel ? 'model' : 'tracked'
    const text = wrapHandoff(body, inputs, source, await handoffFilePath($, inputs.project, inputs.now))
    const path = await saveHandoff($, inputs.project, inputs.now, text)
    await update($, handoffState, h => ({ ...h, status: 'ready' as const, path, text, source, error: null }))
    // A handoff exists to be picked up: the next new session here starts with it.
    await armHandoff($)
    await saveSnapshot($).catch(() => undefined)
    return path
  } catch (error) {
    await update($, handoffState, h => ({ ...h, status: 'error' as const, error: errorText(error) }))
    throw error
  }
}

/** Arms the latest handoff: the next session in this project starts with it, once. */
export async function armHandoff($: EngineInterface): Promise<string> {
  const current = await read($, handoffState)
  if (current.path === null) return 'Generate a handoff first.'
  await writeArmed($, await $.session.root(), {
    path: current.path,
    at: await $.clock.now(),
    sourceSession: await $.session.id(),
    clearedAt: null,
    consumedBy: null,
  })
  await update($, handoffState, h => ({ ...h, isArmed: true }))
  return 'Armed: the next session in this project starts with this handoff as context (once, within 24 hours).'
}

/** Ends this conversation and continues clean, on the person's explicit confirmation. */
export async function clearAndContinue($: EngineInterface): Promise<string> {
  const current = await read($, handoffState)
  if (current.path === null) return 'Generate a handoff first.'
  let answer: string
  try {
    answer = await $.ui.ask(
      `Clear this conversation and continue in a clean one? The handoff (${current.path}) will be attached to your first prompt there. The current transcript stays saved and resumable.`,
      { options: ['Clear and continue', 'Keep this session'], header: 'Handoff' },
    )
  } catch {
    return 'Not cleared: no confirmation was possible here. The handoff is saved; run /autohandoff arm, then start a new session.'
  }
  if (answer !== 'Clear and continue') return 'Kept the current session.'
  await armHandoff($)
  // Run outside this dispatch: a command (or press) hook may not wait on /clear itself.
  $.clock.after(0, () => {
    void $.command.run({ command: 'clear', args: '' }).catch((error: unknown) => {
      $.ui.toast(`The handoff is armed, but /clear did not run here (${errorText(error)}). Start a new session in this project; its first prompt will carry the handoff.`, { timeoutMs: 12_000 })
    })
  })
  return 'Clearing the conversation. Your next prompt carries the handoff.'
}

/** Writes a fresh handoff, then offers to clear and continue with it: the one-press path at the threshold. */
export async function handoffAndContinue($: EngineInterface): Promise<string> {
  // A second press while one is being written must not clear onto the previous handoff.
  if (isWritingHandoff) return 'A handoff is already being written; wait for it to finish.'
  const path = await runHandoff($)
  return `Handoff saved to ${path}. ${await clearAndContinue($)}`
}

/** Puts a handoff into this session now, as context Claude reads. */
export async function loadHandoff($: EngineInterface, pathArg = ''): Promise<string> {
  const root = await $.session.root()
  const path = pathArg.trim() !== '' ? pathArg.trim() : joinPath(await handoffDir($, root), 'latest.md')
  const text = await $.fs.read(path).catch(() => undefined)
  if (text === undefined) return `No handoff found at ${path}.`
  const appended = await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: handoffContext(text, path, root) }] } })
  if ('deny' in appended && appended.deny !== undefined) return `Could not load the handoff: ${appended.deny}`
  const armed = await readArmed($, root)
  if (armed !== null && armed.path === path && armed.consumedBy === null) await writeArmed($, root, { ...armed, consumedBy: await $.session.id() })
  return `Loaded the handoff from ${path} into this session's context.`
}

// ── Assumption Tracker ──────────────────────────────────────────────────────

export async function reviewAction($: EngineInterface, id: number, review: Review): Promise<string> {
  const list = await read($, assumptionsState)
  if (!list.some(a => a.id === id)) return `No assumption #${id}.`
  await update($, assumptionsState, l => reviewAssumption(l, id, review))
  await saveSnapshot($).catch(() => undefined)
  if (review.action === 'reject' || review.action === 'revise') {
    $.ui.toast(`Assumption #${id} ${review.action === 'reject' ? 'rejected' : 'revised'}. Claude is told with your next prompt; Send correction offers a targeted fix.`)
  }
  return `Assumption #${id}: ${review.action === 'approve' ? 'approved' : review.action === 'reject' ? 'rejected' : review.action === 'revise' ? 'revised' : 'reset'}.`
}

export async function sendCorrection($: EngineInterface, id: number): Promise<string> {
  const a = (await read($, assumptionsState)).find(x => x.id === id)
  if (a === undefined || (a.status !== 'rejected' && a.status !== 'revised')) return 'Only a rejected or revised assumption has a correction.'
  await update($, assumptionsState, l => l.map(x => (x.id === id ? { ...x, isCommunicated: true } : x)))
  submitLater($, correctionPrompt(a))
  return `Sending a targeted correction for assumption #${id}.`
}

// ── Progress and configuration ──────────────────────────────────────────────

export async function setStage($: EngineInterface, name: SuperSuiteStageName, status: SuperSuiteStageStatus | 'auto'): Promise<void> {
  await update($, progressState, p => setManual(p, name, status))
  await saveSnapshot($).catch(() => undefined)
}

/** Changes one of the suite's options for all projects, checked, in the suite's own settings; applied at once. */
export async function setOption($: EngineInterface, key: string, value: string | number | boolean): Promise<string> {
  const checked = checkOption(key, value)
  if ('error' in checked) return `Not changed: ${checked.error}.`
  try {
    await setSettings($, { [key]: checked.value })
  } catch (error) {
    return `Not changed: ${errorText(error)}.`
  }
  if (key === 'assumptionTracker' && checked.value === true) await $.tool.register(ASSUMPTION_TOOL_SPEC).catch(() => undefined)
  return `${key} set to ${String(checked.value)}.`
}

// ── Feature switches ────────────────────────────────────────────────────────

const labelOf = (key: SuperSuiteFeatureKey): string => FEATURES.find(f => f.key === key)?.label ?? key
const nameOf = (key: SuperSuiteFeatureKey): string => FEATURES.find(f => f.key === key)?.name ?? key
const joined = (keys: readonly SuperSuiteFeatureKey[]): string => keys.map(labelOf).join(', ')

/**
 * Turns features on or off, for every project (the suite's own settings) or for
 * this project alone; either applies at once.
 */
export async function switchFeatures($: EngineInterface, cfg: SuiteConfig, keys: readonly SuperSuiteFeatureKey[], on: boolean, scope: SuperSuiteScope): Promise<string> {
  const word = on ? 'on' : 'off'
  if (scope === 'project') {
    try {
      await setProject($, keys, on)
    } catch (error) {
      return `Not changed: ${errorText(error)}.`
    }
    if (on && keys.includes('assumptionTracker')) await $.tool.register(ASSUMPTION_TOOL_SPEC).catch(() => undefined)
    return `${joined(keys)} turned ${word} for this project (${await $.session.root()}).`
  }
  // Decide from the settings as they are now: another session may have changed them.
  await loadProject($)
  const base = baseConfig() ?? cfg
  const changing = keys.filter(key => isOn(base, key) !== on)
  try {
    await setSettings($, Object.fromEntries(changing.map(key => [key, switchValue(base, key, on)])))
  } catch (error) {
    return `Not changed: ${errorText(error)}.`
  }
  if (on && keys.includes('assumptionTracker')) await $.tool.register(ASSUMPTION_TOOL_SPEC).catch(() => undefined)
  const overrides = await loadProject($)
  const pinned = keys.filter(key => typeof overrides[key] === 'boolean' && overrides[key] !== on)
  return [
    `${joined(keys)} turned ${word} for all projects.`,
    pinned.length ? `This project still has ${joined(pinned)} ${on ? 'off' : 'on'} (/suite reset ${pinned.map(nameOf).join(' ')}).` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** Drops this project's own switches, so the features follow the all-projects values again. */
export async function resetFeatures($: EngineInterface, cfg: SuiteConfig, keys: readonly SuperSuiteFeatureKey[]): Promise<string> {
  try {
    await setProject($, keys, undefined)
  } catch (error) {
    return `Not changed: ${errorText(error)}.`
  }
  const base = baseConfig() ?? cfg
  if (keys.includes('assumptionTracker') && base.assumptionTracker) await $.tool.register(ASSUMPTION_TOOL_SPEC).catch(() => undefined)
  const states = keys.map(key => `${labelOf(key)} (${isOn(base, key) ? 'on' : 'off'})`)
  return keys.length === 1
    ? `${labelOf(keys[0] as SuperSuiteFeatureKey)} follows the all-projects setting again (${isOn(base, keys[0] as SuperSuiteFeatureKey) ? 'on' : 'off'}).`
    : `${states.join(', ')} follow the all-projects settings again.`
}

