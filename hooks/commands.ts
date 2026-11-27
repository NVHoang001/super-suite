import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import {
  applyEnhance,
  applyQuickFix,
  armHandoff,
  clearAndContinue,
  discardEnhance,
  handoffAndContinue,
  loadHandoff,
  openView,
  resetFeatures,
  reviewAction,
  reviseEnhance,
  runCritique,
  runEnhance,
  runHandoff,
  sendCorrection,
  setOption,
  setStage,
  switchFeatures,
} from './actions'
import { CHOICES, FEATURES, findFeature, GROUPS, isOn, NUMBERS, rawValue, suggestFeatures } from './core/config'
import type { SuiteConfig } from './core/config'
import { baseConfig, loadProject } from './core/project'
import { INITIAL_ASSUMPTIONS, INITIAL_CACHE, INITIAL_CRITIQUE, INITIAL_CTX, INITIAL_ENHANCE, INITIAL_HANDOFF, INITIAL_NEXT, INITIAL_PROGRESS, INITIAL_SAFETY, STAGE_NAMES, initialStages } from './core/state'
import { clip } from './core/util'
import { cleanup } from './resource/cleanup'
import { addAssumption, parseIdAndRest } from './intelligence/assumptions'
import { renderCritique } from './intelligence/critique'
import { progressLine } from './ui/text'
import { dashboardText } from './ui/text'
import type { SuperSuiteFeatureKey, SuperSuiteScope, SuperSuiteStageName, SuperSuiteStageStatus } from '../types'

const assumptionsState = atom({ plugin: 'super-suite', key: 'assumptions' } as const, INITIAL_ASSUMPTIONS)
const cacheState = atom({ plugin: 'super-suite', key: 'cache' } as const, INITIAL_CACHE)
const critiqueState = atom({ plugin: 'super-suite', key: 'critique' } as const, INITIAL_CRITIQUE)
const ctxState = atom({ plugin: 'super-suite', key: 'ctx' } as const, INITIAL_CTX)
const enhanceState = atom({ plugin: 'super-suite', key: 'enhance' } as const, INITIAL_ENHANCE)
const handoffState = atom({ plugin: 'super-suite', key: 'handoff' } as const, INITIAL_HANDOFF)
const isBandHiddenState = atom({ plugin: 'super-suite', key: 'isBandHidden' } as const, false)
const nextState = atom({ plugin: 'super-suite', key: 'next' } as const, INITIAL_NEXT)
const progressState = atom({ plugin: 'super-suite', key: 'progress' } as const, INITIAL_PROGRESS)
const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)

/**
 * The suite's slash commands. Each one is the whole feature by text: the band
 * and pane are faster where a surface draws them, and these work everywhere,
 * including surfaces that draw no plugin UI (the VS Code panel today).
 */

/** Each command's menu line and argument hint; registered by literal name in register.tsx. */
export const DESCRIBE = {
  suite: ['Super Suite dashboard; /suite on|off <feature|all> [here], /suite config, /suite panel', '[on|off <feature…|all> [here] | reset <feature…|all> | cleanup | config [set <option> <value>] | panel | band on|off]'],
  enhance: ['Improve your draft prompt (preview first; nothing is sent until you choose)', '[draft] | apply | submit | revise <change> | discard'],
  autohandoff: ['Write an executive handoff and carry the work into a clean session; /autohandoff go writes it and offers to clear', '[go | arm | clear | load [path]]'],
  critique: ['Self-critique the latest substantive response; /critique fix applies the Quick Fix', '[fix | dismiss]'],
  assumptions: ['Review tracked assumptions: approve, reject, revise, add, correct', '[approve N | reject N [reason] | revise N <text> | add <text> | correct N]'],
  progress: ['Show Plan Progress, or set a stage: /progress build done | skip | active | blocked | pending | auto', '[reset | <stage> <status>]'],
} as const

export const COMMAND_NAMES = Object.keys(DESCRIBE)

const disabled = (feature: string) => {
  const name = findFeature(feature)?.name ?? feature
  return { text: `${feature} is turned off. Turn it on with /suite on ${name} (add "here" for this project only), or in the Settings view of /suite panel.` }
}

const SCOPE_WORDS = ['here', 'project']

/** The features a list of words names (`all` for every one), or the first word no feature answers to. */
function parseFeatures(words: readonly string[]): { keys: SuperSuiteFeatureKey[]; scope: SuperSuiteScope } | { unknown: string } {
  const scope: SuperSuiteScope = words.some(w => SCOPE_WORDS.includes(w.toLowerCase())) ? 'project' : 'user'
  const names = words.filter(w => w !== '' && !SCOPE_WORDS.includes(w.toLowerCase()))
  if (names.some(w => w.toLowerCase() === 'all')) return { keys: FEATURES.map(f => f.key), scope }
  const keys: SuperSuiteFeatureKey[] = []
  for (const word of names) {
    const found = findFeature(word)
    if (found === undefined) return { unknown: word }
    if (!keys.includes(found.key)) keys.push(found.key)
  }
  return { keys, scope }
}

const unknownFeature = (word: string) => {
  const close = suggestFeatures(word)
  return { text: `Unknown feature "${word}".${close.length ? ` Did you mean: ${close.join(', ')}?` : ''} Features: ${FEATURES.map(f => f.name).join(', ')}, or all.` }
}

/** Every feature by group: on/off, short name, label, what it does, and whether this project sets it. */
async function featureList($: EngineInterface, cfg: SuiteConfig): Promise<string> {
  const overrides = await loadProject($)
  const width = Math.max(...FEATURES.map(f => f.name.length))
  const lines: string[] = []
  for (const group of GROUPS) {
    lines.push(group)
    for (const f of FEATURES.filter(x => x.group === group)) {
      const state = isOn(cfg, f.key) ? 'on ' : 'off'
      lines.push(`  ${state} ${f.name.padEnd(width)}  ${f.label} — ${f.about}${typeof overrides[f.key] === 'boolean' ? ' (this project)' : ''}`)
    }
  }
  return lines.join('\n')
}

const pick = (word: string): string => word.trim().toLowerCase()

export async function runCommand($: EngineInterface, cfg: SuiteConfig, command: string, args: string): Promise<{ text: string }> {
  const [first = '', ...restWords] = args.trim().split(/\s+/)
  const sub = pick(first)
  const rest = args.trim().slice(first.length).trim()

  switch (command) {
    case 'suite': {
      if (sub === 'panel') {
        const placed = await openView($, 'dashboard', true)
        return { text: placed ? 'Opened the Super Suite panel.' : 'This surface draws no panes; /suite shows the same dashboard as text.' }
      }
      if (sub === 'band') {
        const isOff = pick(restWords[0] ?? '') === 'off'
        await update($, isBandHiddenState, () => isOff)
        return { text: `Band above the prompt ${isOff ? 'hidden' : 'shown'}.` }
      }
      if (sub === 'on' || sub === 'off') {
        const parsed = parseFeatures(restWords)
        if ('unknown' in parsed) return unknownFeature(parsed.unknown)
        if (parsed.keys.length === 0) return { text: `Name a feature: /suite ${sub} <${FEATURES.map(f => f.name).join('|')}|all> [here]` }
        return { text: await switchFeatures($, cfg, parsed.keys, sub === 'on', parsed.scope) }
      }
      if (sub === 'cleanup') return { text: await cleanup($, cfg.dataRetentionDays) }
      if (sub === 'reset') {
        // Reset clears only this project's switches, so `here` adds nothing; no name means all.
        const names = restWords.filter(w => w !== '' && !SCOPE_WORDS.includes(w.toLowerCase()))
        const parsed = parseFeatures(names.length ? names : ['all'])
        if ('unknown' in parsed) return unknownFeature(parsed.unknown)
        return { text: await resetFeatures($, cfg, parsed.keys) }
      }
      if (sub === 'config') {
        const [verb = '', key = '', ...valueWords] = rest.split(/\s+/)
        if (pick(verb) === 'set' && key !== '') {
          const raw = valueWords.join(' ')
          const known = [...FEATURES.map(f => f.key), ...CHOICES.map(c => c[0]), ...NUMBERS.map(n => n[0])] as string[]
          if (!known.includes(key)) return { text: `Unknown option ${key}. Options: ${known.join(', ')}.` }
          const value: string | number | boolean = raw === 'true' ? true : raw === 'false' ? false : raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw
          return { text: await setOption($, key, value) }
        }
        void openView($, 'settings')
        const rows = [
          ...CHOICES.map(([key, label, values]) => `${label} (${key}): ${String(rawValue(baseConfig() ?? cfg, key))}  [${values.join('|')}]`),
          ...NUMBERS.map(([key, label, min, max]) => `${label} (${key}): ${String(rawValue(baseConfig() ?? cfg, key))}  [${min}-${max}]`),
        ]
        return {
          text: `Super Suite features (in this project):\n${await featureList($, cfg)}\n\nSwitch: /suite on|off <name|all> [here] · /suite reset <name|all> (back to the all-projects value)\n\nOptions (all projects):\n${rows.join('\n')}\nChange one: /suite config set <option> <value>`,
        }
      }
      return { text: dashboardText(await viewModel($, cfg)) }
    }

    case 'enhance': {
      if (!cfg.promptEnhancer) return disabled('Prompt Enhancer')
      if (sub === 'apply') return { text: await applyEnhance($, 'replace') }
      if (sub === 'submit') return { text: await applyEnhance($, 'submit') }
      if (sub === 'discard') {
        await discardEnhance($)
        return { text: 'Discarded the enhanced prompt.' }
      }
      if (sub === 'revise') {
        await reviseEnhance($, cfg, rest)
        const en = await read($, enhanceState)
        return { text: `Revised proposal (not sent):\n\n${en.enhanced}\n\n/enhance apply · /enhance submit · /enhance discard` }
      }
      const result = await runEnhance($, cfg, args)
      const en = await read($, enhanceState)
      if (en.status !== 'ready') return { text: result }
      return {
        text: [
          'Enhanced prompt (preview — not sent, your draft is unchanged):',
          '',
          en.enhanced,
          '',
          en.notes.length ? `Added: ${en.notes.join(' · ')}` : '',
          en.skills.length ? `Useful skills: ${en.skills.join(', ')}` : '',
          '/enhance apply (put it in the prompt box to edit) · /enhance submit (send as is) · /enhance revise <change> · /enhance discard',
        ]
          .filter(Boolean)
          .join('\n'),
      }
    }

    case 'autohandoff': {
      if (!cfg.autoHandoff) return disabled('Auto Handoff')
      if (sub === 'arm') return { text: await armHandoff($) }
      if (sub === 'clear') return { text: await clearAndContinue($) }
      if (sub === 'go') return { text: await handoffAndContinue($).catch((error: unknown) => `Handoff failed: ${error instanceof Error ? error.message : String(error)}`) }
      if (sub === 'load') return { text: await loadHandoff($, rest) }
      try {
        const path = await runHandoff($)
        const ho = await read($, handoffState)
        return {
          text: `Handoff saved to ${path} (${ho.source === 'model' ? 'written by the session model' : 'built from tracked facts'}).\n\n${clip(ho.text, 4000)}\n\nArmed: the first prompt of the next new session in this project carries it (once, within 24 hours). Or: /autohandoff clear (confirm, clear, continue here with it) · in a session already running, /autohandoff load`,
        }
      } catch (error) {
        return { text: `Handoff failed: ${error instanceof Error ? error.message : String(error)}` }
      }
    }

    case 'critique': {
      if (!cfg.selfCritique) return disabled('Self-Critique')
      if (sub === 'fix') return { text: await applyQuickFix($) }
      if (sub === 'dismiss') {
        await update($, critiqueState, () => INITIAL_CRITIQUE)
        return { text: 'Dismissed the critique.' }
      }
      const result = await runCritique($)
      const cr = await read($, critiqueState)
      if (cr.status !== 'ready' || cr.report === null) return { text: result }
      return { text: `Self-critique of: ${cr.target}\n\n${renderCritique(cr.report)}${cr.report.quickFix ? '\n\nApprove the Quick Fix with /critique fix (or the panel button); nothing changes until then.' : ''}` }
    }

    case 'assumptions': {
      if (!cfg.assumptionTracker) return disabled('Assumption Tracker')
      const { id, rest: text } = parseIdAndRest(rest)
      if (sub === 'approve' && id !== null) return { text: await reviewAction($, id, { action: 'approve' }) }
      if (sub === 'reject' && id !== null) return { text: await reviewAction($, id, text === '' ? { action: 'reject' } : { action: 'reject', note: text }) }
      if (sub === 'revise' && id !== null && text !== '') return { text: await reviewAction($, id, { action: 'revise', text }) }
      if (sub === 'correct' && id !== null) return { text: await sendCorrection($, id) }
      if (sub === 'add' && rest !== '') {
        const now = await $.clock.now()
        const result = await update($, assumptionsState, l => addAssumption(l, { description: rest, confidence: 'high', affects: 'stated by you' }, now, 'user').list)
        return { text: `Added assumption #${result.at(-1)?.id ?? '?'} (approved, since you stated it).` }
      }
      void openView($, 'assumptions')
      const list = await read($, assumptionsState)
      if (list.length === 0) return { text: 'No assumptions recorded yet.' }
      return {
        text: [
          ...list.map(a => `#${a.id} [${a.status}] ${a.status === 'revised' ? `${a.revision} (was: ${a.description})` : a.description}\n    evidence: ${a.evidence} · confidence: ${a.confidence} · affects: ${a.affects}`),
          '',
          '/assumptions approve N · reject N [reason] · revise N <text> · correct N · add <text>',
        ].join('\n'),
      }
    }

    case 'progress': {
      if (!cfg.planProgress) return disabled('Plan Progress')
      if (sub === 'reset') {
        await update($, progressState, () => ({ ...INITIAL_PROGRESS, stages: initialStages() }))
        return { text: 'Progress reset.' }
      }
      const stage = STAGE_NAMES.find(n => n.toLowerCase() === sub)
      if (stage !== undefined) {
        const word = pick(restWords[0] ?? '')
        const status: SuperSuiteStageStatus | 'auto' | undefined =
          word === 'done' || word === 'completed' ? 'completed' : word === 'skip' || word === 'skipped' ? 'skipped' : word === 'active' || word === 'pending' || word === 'blocked' || word === 'auto' ? word : undefined
        if (status === undefined) return { text: 'Status must be done, skip, active, blocked, pending or auto.' }
        await setStage($, stage as SuperSuiteStageName, status)
      }
      return { text: `Progress: ${progressLine(await read($, progressState))}` }
    }
  }
  return { text: `Unknown command ${command}.` }
}

export async function viewModel($: EngineInterface, cfg: SuiteConfig) {
  return {
    config: cfg,
    cache: await read($, cacheState),
    ctx: await read($, ctxState),
    safety: await read($, safetyState),
    progress: await read($, progressState),
    assumptions: await read($, assumptionsState),
    next: await read($, nextState),
    now: await $.clock.now(),
  }
}
