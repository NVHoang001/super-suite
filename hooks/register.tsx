import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer, ToolCallResult } from 'claude-code'

import { openView } from './actions'
import { DESCRIBE, runCommand } from './commands'
import { DEFAULTS, readConfig } from './core/config'
import type { SuiteConfig } from './core/config'
import { canonicalPath } from './core/paths'
import { restoreSnapshot, saveSnapshot } from './core/persist'
import { bindConfig, loadProject } from './core/project'
import { ASSUMPTION_TOOL_FULL, INITIAL_ASSUMPTIONS, INITIAL_CACHE, INITIAL_CRITIQUE, INITIAL_CTX, INITIAL_FACTS, INITIAL_NEXT, INITIAL_PROGRESS, INITIAL_SAFETY, PANE_ID, PLUGIN } from './core/state'
import { clip, oneLine } from './core/util'
import { filePathOf, isVerificationCommand, recordTool, startTurn, toolKind, WRITE_TOOLS } from './execution/facts'
import {
  heuristicSteps,
  isSubstantive,
  nextStepsPrompt,
  parseNextSteps,
  pendingCount,
  renderNextSteps,
  summarizeFromFacts,
  verificationText,
} from './execution/nextsteps'
import { applyHostPlan, applySignal } from './execution/progress'
import type { ProgressSignal } from './execution/progress'
import { addAssumption, ASSUMPTION_SECTION, ASSUMPTION_TOOL_SPEC, decisionNotes, markCommunicated } from './intelligence/assumptions'
import { cacheView, foldTurnUsage, resolveTtl, warnDelay, warningText } from './resource/cache'
import type { TtlFacts } from './resource/cache'
import { contextAlert } from './resource/context'
import { scheduleCleanup } from './resource/cleanup'
import { handoffContext, handoffPointer, promptCount, readArmed, shouldAttach, writeArmed } from './resource/handoff'
import { ALLOW, confirm, logSafety } from './safety/blast'
import type { Verdict } from './safety/blast'
import { bulkOverwriteRisk, classifyShell, classifyWrite } from './safety/classify'
import { ackKey, findCollisions, markSeen, recordWrite, reviewDiff } from './safety/collision'
import { renderBand } from './ui/band'
import { renderPane } from './ui/pane'
import type { SuperSuiteFacts, SuperSuiteNextSteps } from '../types'

const assumptionsState = atom({ plugin: 'super-suite', key: 'assumptions' } as const, INITIAL_ASSUMPTIONS)
const cacheState = atom({ plugin: 'super-suite', key: 'cache' } as const, INITIAL_CACHE)
const critiqueState = atom({ plugin: 'super-suite', key: 'critique' } as const, INITIAL_CRITIQUE)
const ctxState = atom({ plugin: 'super-suite', key: 'ctx' } as const, INITIAL_CTX)
const factsState = atom({ plugin: 'super-suite', key: 'facts' } as const, INITIAL_FACTS)
const isNativeWrapUpState = atom({ plugin: 'super-suite', key: 'isNativeWrapUp' } as const, false)
const nextState = atom({ plugin: 'super-suite', key: 'next' } as const, INITIAL_NEXT)
const progressState = atom({ plugin: 'super-suite', key: 'progress' } as const, INITIAL_PROGRESS)
const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)

/**
 * Claude Super Suite: the one hooks module. Each event is registered exactly
 * once here and routed to the engines (Safety, Resource, Execution,
 * Intelligence), which share one state layer (`core/state`) and one config
 * (`core/config`). A hot reload runs `register` again in a fresh environment:
 * the old hooks and timers go with the old environment, `$.state` stays.
 */

const SHELLS = new Set(['Bash', 'PowerShell'])

type Input = Readonly<Record<string, unknown>>

const isFailure = (ran: ToolCallResult): boolean => ran.deny !== undefined || ran.isError === true

/** What the engine ran, in the shape every engine reads. */
function changedByShell(ran: ToolCallResult): string[] {
  if (ran.deny !== undefined || ran.isError === true) return []
  const result = ran.result as { bashEditDiff?: { changedFiles?: string[]; files?: { filePath: string }[] } } | undefined
  const diff = result?.bashEditDiff
  return diff?.changedFiles ?? diff?.files?.map(f => f.filePath) ?? []
}


// Module state starts over with each load, as the engine runs `register` again
// on a hot reload: the config the load was given, and this load's timers.
let cfg: SuiteConfig = DEFAULTS
let cacheTimers: Timer[] = []
let redraw: Timer | null = null

// ── Shared helpers ───────────────────────────────────────────────────────

/** Prompts typed in this session so far, command rows left out (see promptCount). */
async function promptsSoFar($: EngineInterface): Promise<number> {
  const messages = await $.session.messages().catch(() => undefined)
  return Array.isArray(messages) ? promptCount(messages) : $.session.turns()
}

async function ttlFacts($: EngineInterface): Promise<TtlFacts> {
  const engine = (await $.store.get('engineTtl')) as { ttl?: '5m' | '1h' } | undefined
  const observed = (await $.store.get('observedTtl')) as { ttl?: '1h'; at?: number } | undefined
  // An observation is evidence about the account's setting; trust it for a week.
  const isFresh = observed?.at !== undefined && (await $.clock.now()) - observed.at < 7 * 24 * 60 * 60_000
  const off = (await $.env.get('DISABLE_PROMPT_CACHING')) ?? ''
  return { engine: engine?.ttl, observed: isFresh ? observed?.ttl : undefined, isDisabled: off !== '' && off !== '0' && off.toLowerCase() !== 'false' }
}

async function syncTtl($: EngineInterface): Promise<void> {
  const facts = await ttlFacts($)
  const { ttlMs, source } = resolveTtl(cfg, facts)
  await update($, cacheState, c => ({ ...c, ttlMs, ttlSource: source, isDisabled: facts.isDisabled }))
}

function setAlert(text: string | null, $: EngineInterface): void {
  $.ui.status(text === null ? undefined : `Super Suite: ${clip(text, 160)}`)
}

/** Arms the one warning and the expiry mark for the current cache entry; never polls. */
async function armCache($: EngineInterface): Promise<void> {
  for (const timer of cacheTimers) timer.cancel()
  cacheTimers = []
  if (!cfg.cacheKeeper) return
  const cache = await read($, cacheState)
  const at = cache.lastRequestAt
  if (at === null || cache.isDisabled) return
  const now = await $.clock.now()
  const delay = warnDelay(cache, cfg)
  if (delay !== null && cache.warnedFor !== at && at + delay > now) {
    cacheTimers.push(
      $.clock.after(at + delay - now, () => {
        void (async () => {
          const live = await read($, cacheState)
          if (live.lastRequestAt !== at || live.warnedFor === at) return
          await update($, cacheState, c => ({ ...c, warnedFor: at }))
          const text = warningText(live, await $.clock.now())
          $.ui.toast(text, { timeoutMs: 10_000 })
          setAlert(text, $)
        })()
      }),
    )
  }
  if (cache.ttlMs !== null && cache.expiredFor !== at && at + cache.ttlMs > now) {
    cacheTimers.push(
      $.clock.after(at + cache.ttlMs - now + 500, () => {
        void (async () => {
          const live = await read($, cacheState)
          if (live.lastRequestAt !== at) return
          await update($, cacheState, c => ({ ...c, expiredFor: at }))
          setAlert('prompt cache expired; the next prompt re-caches the conversation.', $)
          $.ui.invalidate('ui.render')
        })()
      }),
    )
  }
  // The band's countdown moves with time, not with state: redraw it twice a minute while warm.
  if (redraw === null) {
    redraw = $.clock.every(30_000, () => {
      void (async () => {
        const view = cacheView(await read($, cacheState), await $.clock.now())
        if (view.status === 'warm' || view.status === 'unknown') $.ui.invalidate('ui.render')
        else if (redraw !== null) {
          redraw.cancel()
          redraw = null
        }
      })()
    })
  }
}

async function markRequest($: EngineInterface, at: number): Promise<void> {
  await update($, cacheState, c => (c.lastRequestAt !== null && c.lastRequestAt >= at ? c : { ...c, lastRequestAt: at }))
}

async function signal($: EngineInterface, s: ProgressSignal): Promise<void> {
  if (cfg.planProgress) await update($, progressState, p => applySignal(p, s))
}

async function composeNextSteps($: EngineInterface, facts: SuperSuiteFacts, answer: string): Promise<void> {
  const verification = verificationText(facts)
  const native = await read($, isNativeWrapUpState)
  const isShown = cfg.nextSteps === 'always' || (cfg.nextSteps === 'auto' && !native)
  const cache = await read($, cacheState)
  const view = cacheView(cache, await $.clock.now())
  const isWarm = view.status === 'warm' || (view.status === 'unknown' && (view.ageMs ?? Infinity) < 4 * 60_000)
  let result: SuperSuiteNextSteps | null = null
  const now = await $.clock.now()

  // A model call only when it is shown, allowed, and served from a warm cache.
  if (isShown && cfg.modelCalls === 'balanced' && isWarm) {
    const reply = await $.model.fork({ prompt: nextStepsPrompt(facts, answer, verification) })
    if (reply.isAnswered) {
      if (reply.usage.cache_read_input_tokens > 0) await markRequest($, now)
      const parsed = parseNextSteps(reply.text)
      if (parsed !== undefined) result = { ...parsed, verification, at: now, source: 'model' as const }
    }
  }
  if (result === null) {
    const ctx = await read($, ctxState)
    result = {
      summary: summarizeFromFacts(facts, answer),
      changed: facts.turnFiles.slice(0, 10),
      verification,
      steps: heuristicSteps(facts, {
        pendingAssumptions: pendingCount(await read($, assumptionsState)),
        contextPercent: ctx.percent,
        handoffPercent: cfg.autoHandoff ? cfg.contextHandoffPercent : Number.POSITIVE_INFINITY,
      }),
      at: now,
      source: 'heuristic' as const,
    }
  }
  await update($, nextState, () => result)
  if (isShown) {
    $.ui.log(renderNextSteps(result))
    void $.prompt.suggest({ text: result.steps[0] ?? '' }).catch(() => undefined)
  }
}

async function guard($: EngineInterface, tool: string, input: Input, isMain: boolean): Promise<Verdict> {
  // A switch made in another session counts here too: read the settings before deciding.
  if (SHELLS.has(tool) || WRITE_TOOLS.has(tool)) await loadProject($).catch(() => undefined)
  if (SHELLS.has(tool) && cfg.blastRadius && typeof input.command === 'string') {
    const risks = classifyShell(input.command)
    const found = risks[0]
    if (found !== undefined) {
      // Existing permission rules come first: a call they deny never reaches the person.
      const check = await $.tool.check({ tool, input }).catch(() => undefined)
      if (check?.decision === 'deny') return ALLOW
      const titled = risks.length > 1 ? { ...found, title: `${found.title} (+${risks.length - 1} more: ${risks.slice(1).map(r => r.title).join('; ')})` } : found
      return (await confirm($, titled, input.command, await $.session.cwd())).verdict
    }
    return ALLOW
  }

  if (!WRITE_TOOLS.has(tool)) return ALLOW
  const path = filePathOf(input)
  if (path === undefined) return ALLOW
  const real = cfg.collisionGuard || cfg.blastRadius ? await canonicalPath($, path) : undefined

  if (cfg.collisionGuard && real !== undefined) {
    const sessionId = await $.session.id()
    const hits = await findCollisions($, sessionId, real, cfg.collisionWindowMs)
    const hit = hits[0]
    if (hit !== undefined) {
      const minutes = Math.max(1, Math.round(((await $.clock.now()) - hit.at) / 60_000))
      const canWorktree = (await $.tool.list().catch(() => [])).some(t => t.name === 'EnterWorktree')
      const asked = await confirm(
        $,
        {
          kind: 'important-overwrite',
          title: `Collision: another Claude session changed this file ${minutes} min ago`,
          consequences: `Session ${hit.sessionId.slice(0, 8)} (in ${hit.cwd}) wrote it, and this session has not read it since.`,
          targets: [real],
          segment: `${tool} ${path}`,
          after: `rewritten by this ${tool}`,
        },
        `${tool} ${path}`,
        await $.session.cwd(),
        { proceed: 'Proceed anyway', cancel: 'Abort', extra: ['Review diff', 'Use a worktree'] },
      )
      if (asked.answer === 'Proceed anyway') {
        await update($, safetyState, s => ({ ...s, acks: [...s.acks, ...hits.map(h => ackKey(h.path, h.sessionId, h.at))].slice(-200) }))
      } else if (asked.answer === 'Review diff') {
        const review = await reviewDiff($, real)
        await update($, safetyState, s => ({ ...s, review: { path: real, ...review } }))
        await logSafety($, { kind: 'collision', title: 'Collision held for review', detail: real, outcome: 'review' })
        const placed = await openView($, 'safety', true)
        return {
          isAllowed: false,
          reason: `Paused by Super Suite Collision Guard: the user is reviewing changes another session made to ${path}${placed ? '' : ` (diff: ${review.diff === '' ? review.note : clip(review.diff, 1500)})`}. Do not retry this write until the user says to.`,
        }
      } else if (asked.answer === 'Use a worktree') {
        await logSafety($, { kind: 'collision', title: 'Collision: moved to a worktree', detail: real, outcome: 'worktree' })
        return {
          isAllowed: false,
          reason: `The user chose to isolate this work from the other session editing ${path}. ${canWorktree ? 'Use the EnterWorktree tool to create a git worktree, then re-apply this change there.' : 'Create a git worktree (git worktree add ../<name> -b <branch>) and continue the change there.'}`,
        }
      } else {
        return asked.verdict
      }
    }
  }

  if (cfg.blastRadius && tool === 'Write') {
    const exists = await $.fs.exists(path).catch(() => false)
    const important = classifyWrite(path, exists)[0]
    if (important !== undefined) {
      const check = await $.tool.check({ tool, input }).catch(() => undefined)
      if (check?.decision !== 'deny') {
        const asked = await confirm($, important, `Write ${path} (${typeof input.content === 'string' ? input.content.length : 0} characters, replacing the whole file)`, await $.session.cwd())
        if (!asked.verdict.isAllowed) return asked.verdict
      }
    }
    if (exists && isMain) {
      const sf = await update($, safetyState, s => ({ ...s, turnOverwrites: [...new Set([...s.turnOverwrites, real ?? path])] }))
      if (sf.turnOverwrites.length > cfg.bulkWriteThreshold && !sf.bulkAcked) {
        const asked = await confirm($, bulkOverwriteRisk(sf.turnOverwrites), `Write ${path} (overwrite #${sf.turnOverwrites.length} this turn)`, await $.session.cwd())
        if (!asked.verdict.isAllowed) return asked.verdict
        await update($, safetyState, s => ({ ...s, bulkAcked: true }))
      }
    }
  }
  return ALLOW
}

async function observe($: EngineInterface, tool: string, input: Input, ran: ToolCallResult, agentId: string | undefined): Promise<void> {
  const now = await $.clock.now()
  const isMain = agentId === undefined
  if (isMain && cfg.cacheKeeper) await markRequest($, now)
  const failed = isFailure(ran)
  const kind = toolKind(tool)
  let files: string[] = []
  let command: string | undefined
  let verification: { command: string; ok: boolean; at: number } | undefined

  if (kind === 'write' && !failed) {
    const path = filePathOf(input)
    if (path !== undefined) {
      const real = (await canonicalPath($, path)) ?? path
      files = [real]
      if (cfg.collisionGuard) await recordWrite($, await $.session.id(), real)
    }
  }
  if (tool === 'Read' && !failed && cfg.collisionGuard) {
    const path = filePathOf(input)
    const real = path === undefined ? undefined : await canonicalPath($, path)
    if (real !== undefined) await markSeen($, real)
  }
  if (kind === 'shell' && typeof input.command === 'string') {
    command = clip(oneLine(input.command), 300)
    files = changedByShell(ran)
    if (files.length && cfg.collisionGuard) {
      const sessionId = await $.session.id()
      for (const file of files.slice(0, 20)) await recordWrite($, sessionId, file).catch(() => undefined)
    }
    if (ran.deny === undefined && isVerificationCommand(input.command)) verification = { command, ok: ran.isError !== true, at: now }
  }
  if (isMain) await update($, factsState, f => recordTool(f, { files, command, failed, verification }))

  if (!cfg.planProgress || failed) {
    if (verification !== undefined && !verification.ok) await signal($, { kind: 'verify', ok: false, evidence: verification.command })
    return
  }
  if (kind === 'read' || (kind === 'shell' && ran.isReadOnly === true && files.length === 0 && verification === undefined)) {
    await signal($, { kind: 'audit', evidence: `${tool} ${clip(String(filePathOf(input) ?? input.pattern ?? input.command ?? ''), 60)}`.trim() })
  }
  if (kind === 'research') await signal($, { kind: 'research', evidence: `${tool} ${clip(String(input.query ?? input.url ?? ''), 60)}`.trim() })
  if (kind === 'plan') {
    if (tool === 'ExitPlanMode') await signal($, { kind: 'plan-approved', evidence: 'plan approved' })
    else if (tool !== 'TaskCreate') {
      await update($, progressState, p => {
        const host = applyHostPlan(p.host, tool, input)
        const planned = tool === 'EnterPlanMode' || (host !== undefined && host !== null && host.items.length > 0 && p.host === null)
        const withSignal = planned ? applySignal(p, { kind: 'plan', evidence: tool === 'EnterPlanMode' ? 'plan mode' : 'task list created' }) : p
        return host === undefined ? withSignal : { ...withSignal, host }
      })
    }
  }
  if (files.length > 0) await signal($, { kind: 'build', evidence: `changed ${files.length === 1 ? (files[0] ?? '') : `${files.length} files`}` })
  if (verification !== undefined) await signal($, { kind: 'verify', ok: verification.ok, evidence: verification.command })
}

function fallbackGuard(e: Input): string | null {
  const tool = String(e.tool)
  if (!cfg.blastRadius || !SHELLS.has(tool) || typeof e.command !== 'string') return null
  const risk = classifyShell(e.command)[0]
  return risk === undefined ? null : `Super Suite could not run its safety confirmation for: ${risk.title}. Held back; the user can run it themselves if intended.`
}


export const register: Register = (on, options) => {
  const base = readConfig(options)
  cfg = { ...base }
  bindConfig(options, cfg)

  // ── Session lifecycle ────────────────────────────────────────────────────

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'suite', description: DESCRIBE.suite[0], argumentHint: DESCRIBE.suite[1] })
    await $.command.register({ name: 'enhance', description: DESCRIBE.enhance[0], argumentHint: DESCRIBE.enhance[1] })
    await $.command.register({ name: 'autohandoff', description: DESCRIBE.autohandoff[0], argumentHint: DESCRIBE.autohandoff[1] })
    await $.command.register({ name: 'critique', description: DESCRIBE.critique[0], argumentHint: DESCRIBE.critique[1] })
    await $.command.register({ name: 'assumptions', description: DESCRIBE.assumptions[0], argumentHint: DESCRIBE.assumptions[1] })
    await $.command.register({ name: 'progress', description: DESCRIBE.progress[0], argumentHint: DESCRIBE.progress[1] })
    // This project's own switches first: everything below reads the config they give.
    await loadProject($).catch(() => undefined)
    scheduleCleanup($, cfg.dataRetentionDays)
    if (cfg.assumptionTracker) await $.tool.register(ASSUMPTION_TOOL_SPEC).catch(() => undefined)
    try {
      const restored = await restoreSnapshot($)
      const tools = await $.tool.list().catch(() => [])
      await update($, isNativeWrapUpState, () => tools.some(t => t.name === 'mcp__ccd_turn__wrap_up'))
      await syncTtl($)
      await armCache($)
      if (cfg.contextHealth) {
        const usage = await $.session.usage().catch(() => undefined)
        if (usage !== undefined) await update($, ctxState, c => ({ ...c, percent: usage.context.percent ?? null, tokens: usage.context.tokens ?? null, window: usage.context.window }))
      }
      const armed = await readArmed($, await $.session.root()).catch(() => null)
      if (shouldAttach(armed, await $.session.id(), await promptsSoFar($), await $.clock.now())) {
        $.ui.toast('A handoff from a previous session is armed: your first prompt here will carry it as context.', { timeoutMs: 8000 })
      }
      if (restored) $.ui.log('Super Suite restored this session’s progress, assumptions and handoff state.', { to: 'debug' })
    } catch (error) {
      $.ui.log(`super-suite: start: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
    }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    try {
      if (e.reason === 'clear') {
        const root = await $.session.root()
        const armed = await readArmed($, root)
        if (armed !== null && armed.consumedBy === null) await writeArmed($, root, { ...armed, clearedAt: await $.clock.now() })
      }
      await saveSnapshot($)
      if (e.reason === 'clear') {
        // The process goes on as a new conversation: what this one did is in its snapshot and handoff.
        await update($, factsState, () => INITIAL_FACTS)
        await update($, progressState, () => INITIAL_PROGRESS)
        await update($, nextState, () => INITIAL_NEXT)
      }
    } catch {
      // ending regardless
    }
    return next(e)
  })

  // ── Prompts: new task, decisions Claude has not heard, an armed handoff ──

  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined || e.isMeta === true) return next(e)
    const extra: string[] = []
    try {
      await loadProject($).catch(() => undefined)
      const now = await $.clock.now()
      await signal($, { kind: 'new-task' })
      await update($, factsState, f => startTurn(f, e.text, now))
      await update($, safetyState, s => ({ ...s, turnOverwrites: [], bulkAcked: false }))
      setAlert(null, $)

      if (cfg.assumptionTracker) {
        const notes = decisionNotes(await read($, assumptionsState))
        if (notes.length) {
          extra.push(`Assumption review (Super Suite):\n${notes.join('\n')}`)
          await update($, assumptionsState, markCommunicated)
        }
      }
      const isOurs = e.origin.kind === 'plugin' && e.origin.name === PLUGIN
      if (!isOurs) await update($, critiqueState, c => (c.isFixing ? { ...c, isFixing: false } : c))

      const root = await $.session.root()
      const armed = await readArmed($, root).catch(() => null)
      const sessionId = await $.session.id()
      if (armed !== null && shouldAttach(armed, sessionId, await promptsSoFar($), now)) {
        const text = await $.fs.read(armed.path).catch(() => undefined)
        if (text !== undefined) {
          extra.push(handoffContext(text, armed.path, root))
          await writeArmed($, root, { ...armed, consumedBy: sessionId })
          $.ui.toast('Attached the armed handoff to this prompt.')
        }
      }
    } catch (error) {
      $.ui.log(`super-suite: prompt: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
    }
    return extra.length ? next({ ...e, context: [...(e.context ?? []), ...extra] }) : next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const sections = [...composed.sections]
    if (cfg.assumptionTracker && e.tools.includes(ASSUMPTION_TOOL_FULL)) sections.push({ id: 'super-suite:assumptions', text: ASSUMPTION_SECTION, scope: 'session' as const })
    // A session that took a handoff keeps its path in the system prompt, so it survives compaction.
    try {
      const root = await $.session.root()
      const armed = await readArmed($, root)
      if (armed !== null && armed.consumedBy === (await $.session.id())) sections.push({ id: 'super-suite:handoff', text: handoffPointer(armed.path, root), scope: 'session' as const })
    } catch {
      // no pointer; the first prompt already carried the handoff
    }
    return { sections }
  })

  // ── Turns: cache timing, usage, next steps ───────────────────────────────

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && cfg.cacheKeeper) {
      try {
        await update($, cacheState, c => ({ ...c, previousRequestAt: c.lastRequestAt }))
        await markRequest($, await $.clock.now())
      } catch {
        // timing is best effort
      }
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    try {
      const facts = await read($, factsState)
      if (cfg.cacheKeeper && e.usage !== undefined) {
        const before = await read($, cacheState)
        const turnStart = facts.turnStartedAt ?? before.lastRequestAt ?? 0
        const folded = foldTurnUsage(before, e.usage, turnStart, before.previousRequestAt)
        await update($, cacheState, () => folded.cache)
        if (folded.observed1h) await $.store.set('observedTtl', { ttl: '1h', at: await $.clock.now() })
        await syncTtl($)
        await armCache($)
      }
      const substantive = !e.isAborted && isSubstantive(facts, e.answer)
      if (substantive && cfg.nextSteps !== 'off') {
        $.clock.after(0, () => void composeNextSteps($, facts, e.answer).catch(() => undefined))
      }
      if (substantive && cfg.completionSound) void $.audio.play({ asset: 'assets/done.wav' }).catch(() => undefined)
      await saveSnapshot($)
    } catch (error) {
      $.ui.log(`super-suite: turn: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
    }
    return done
  })

  // ── Context Health ───────────────────────────────────────────────────────

  on('session.measure', async ($, e, next) => {
    if (cfg.contextHealth && e.changed.includes('context')) {
      try {
        const current = await read($, ctxState)
        const percent = e.context.percent ?? null
        const { alert, warnedLevel } = contextAlert(percent, current.warnedLevel, cfg)
        await update($, ctxState, c => ({ ...c, percent, tokens: e.context.tokens ?? null, window: e.context.window, warnedLevel }))
        if (alert !== null) {
          $.ui.toast(alert.text, { timeoutMs: 10_000 })
          setAlert(alert.text, $)
        }
      } catch {
        // measurement only
      }
    }
    return next(e)
  })

  // ── Engine-reported cache TTL, host task list ────────────────────────────

  on('classic.PreModelSwitch', async ($, e, next) => {
    await $.store.set('engineTtl', { ttl: e.cache_ttl, at: await $.clock.now() }).catch(() => undefined)
    return next(e)
  })

  on('classic.PostModelSwitch', async ($, e, next) => {
    try {
      await $.store.set('engineTtl', { ttl: e.cache_ttl, at: await $.clock.now() })
      await syncTtl($)
      await armCache($)
    } catch {
      // keep the previous TTL
    }
    return next(e)
  })

  on('classic.TaskCreated', async ($, e, next) => {
    if (cfg.planProgress) {
      await update($, progressState, p => {
        const host = applyHostPlan(p.host, 'TaskCreate', { subject: e.task_subject }, e.task_id)
        return host === undefined ? p : { ...applySignal(p, { kind: 'plan', evidence: 'task list created' }), host }
      }).catch(() => undefined)
    }
    return next(e)
  })

  on('classic.TaskCompleted', async ($, e, next) => {
    if (cfg.planProgress) {
      await update($, progressState, p => {
        const host = applyHostPlan(p.host, 'TaskUpdate', { taskId: e.task_id, status: 'completed' })
        return host === undefined ? p : { ...p, host }
      }).catch(() => undefined)
    }
    return next(e)
  })

  // ── Tool calls: the safety gate, then the record of what ran ─────────────

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const input = e as unknown as Input

    if (tool === ASSUMPTION_TOOL_FULL) {
      if (!cfg.assumptionTracker) return { result: 'Assumption tracking is turned off; nothing was recorded.' }
      const now = await $.clock.now()
      let note = ''
      await update($, assumptionsState, list => {
        const added = addAssumption(list, input, now, 'model')
        note = added.added !== null ? `Recorded assumption #${added.added.id}; the user will review it.` : added.duplicateOf !== null ? `Already recorded as #${added.duplicateOf}.` : 'Nothing recorded: the description was empty.'
        return added.list
      })
      return { result: note }
    }

    let verdict: Verdict
    try {
      verdict = await guard($, tool, input, e.agentId === undefined)
    } catch (error) {
      // A guard that cannot finish holds back what it would have asked about, and lets the rest through.
      $.ui.log(`super-suite: guard ${tool}: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
      const held = fallbackGuard(input)
      verdict = held === null ? ALLOW : { isAllowed: false, reason: held }
    }
    if (!verdict.isAllowed) return { deny: verdict.reason }
    const ran = await next(e)
    try {
      await observe($, tool, input, ran, e.agentId)
    } catch (error) {
      $.ui.log(`super-suite: observe ${tool}: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
    }
    return ran
  }).catch(($, e, next) => {
    if (next.called) return next(e)
    const held = fallbackGuard(e as unknown as Input)
    return held === null ? next(e) : { deny: held }
  })

  // ── Commands ─────────────────────────────────────────────────────────────

  on('command.run', { command: 'suite' }, async ($, e) => runCommand($, cfg, 'suite', e.args))
  on('command.run', { command: 'enhance' }, async ($, e) => runCommand($, cfg, 'enhance', e.args))
  on('command.run', { command: 'autohandoff' }, async ($, e) => runCommand($, cfg, 'autohandoff', e.args))
  on('command.run', { command: 'critique' }, async ($, e) => runCommand($, cfg, 'critique', e.args))
  on('command.run', { command: 'assumptions' }, async ($, e) => runCommand($, cfg, 'assumptions', e.args))
  on('command.run', { command: 'progress' }, async ($, e) => runCommand($, cfg, 'progress', e.args))

  // ── Drawing ──────────────────────────────────────────────────────────────

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const tree = await renderBand($, e, cfg)
    return tree ?? next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => renderPane($, e, cfg))
}

export type { SuiteConfig }
