import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { handoffAndContinue, openView, runCritique, runEnhance, runHandoff } from '../actions'
import type { SuiteConfig } from '../core/config'
import { INITIAL_ASSUMPTIONS, INITIAL_CACHE, INITIAL_CRITIQUE, INITIAL_CTX, INITIAL_ENHANCE, INITIAL_HANDOFF, INITIAL_PROGRESS, INITIAL_SAFETY } from '../core/state'
import { clip } from '../core/util'
import { activeTaskOf, percentOf, STAGE_MARK } from '../execution/progress'
import { cacheView } from '../resource/cache'
import { contextLabel } from '../resource/context'
import { safetyLabel } from './text'

const assumptionsState = atom({ plugin: 'super-suite', key: 'assumptions' } as const, INITIAL_ASSUMPTIONS)
const cacheState = atom({ plugin: 'super-suite', key: 'cache' } as const, INITIAL_CACHE)
const critiqueState = atom({ plugin: 'super-suite', key: 'critique' } as const, INITIAL_CRITIQUE)
const ctxState = atom({ plugin: 'super-suite', key: 'ctx' } as const, INITIAL_CTX)
const enhanceState = atom({ plugin: 'super-suite', key: 'enhance' } as const, INITIAL_ENHANCE)
const handoffState = atom({ plugin: 'super-suite', key: 'handoff' } as const, INITIAL_HANDOFF)
const isBandHiddenState = atom({ plugin: 'super-suite', key: 'isBandHidden' } as const, false)
const progressState = atom({ plugin: 'super-suite', key: 'progress' } as const, INITIAL_PROGRESS)
const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)

/**
 * The compact band above the prompt (desktop Code tab and terminal): one line
 * of live metrics, one of actions, and the execution footer while a task is
 * under way. It narrows its labels to the band's width and yields to surveys.
 */

const LEVEL_COLOR = { ok: 'success', warn: 'warning', blocked: 'error' } as const

export async function renderBand(
  $: EngineInterface,
  e: RenderInput<'AbovePrompt'>,
  cfg: SuiteConfig,
): Promise<RenderElement | null> {
  if (e.props.hasSurvey || (await read($, isBandHiddenState))) return null
  const { Box, Text, Button } = $.ui.resolve(e)
  const width = e.props.bodyColumns
  const isNarrow = width < 64
  const now = await $.clock.now()

  const [cache, ctx, safety, progress, assumptions, enhance, critique, handoff] = await Promise.all([
    read($, cacheState),
    read($, ctxState),
    read($, safetyState),
    read($, progressState),
    read($, assumptionsState),
    read($, enhanceState),
    read($, critiqueState),
    read($, handoffState),
  ])

  const tokens: RenderElement[] = []
  if (cfg.cacheKeeper) {
    const view = cacheView(cache, now)
    const color = view.status === 'cold' ? 'warning' : view.status === 'warm' && (view.remainingMs ?? 0) < (cache.ttlMs ?? 0) * 0.15 ? 'warning' : 'subtle'
    tokens.push(<Text key="cache" color={color}>[{isNarrow ? view.label.replace('Cache ', 'C ') : view.label}]</Text>)
  }
  if (cfg.contextHealth) {
    const pct = ctx.percent ?? 0
    const color = pct >= cfg.contextHandoffPercent ? 'error' : pct >= cfg.contextWarnPercent ? 'warning' : 'subtle'
    tokens.push(<Text key="ctx" color={color}>[{contextLabel(ctx.percent)}]</Text>)
  }
  if (cfg.blastRadius || cfg.collisionGuard) {
    const label = safetyLabel(safety, now)
    tokens.push(<Text key="safety" color={label.level === 'ok' ? 'subtle' : LEVEL_COLOR[label.level]}>[{isNarrow ? label.text.replace('Safety ', 'S ') : label.text}]</Text>)
  }
  if (cfg.assumptionTracker) {
    const pending = assumptions.filter(a => a.status === 'pending').length
    tokens.push(<Text key="asm" color={pending > 0 ? 'warning' : 'subtle'}>[{isNarrow ? `A ${pending}` : `Assumptions: ${pending}`}]</Text>)
  }

  const busy = (status: string, label: string): string => (status === 'working' ? `${label}…` : label)
  const buttons: RenderElement[] = []
  if (cfg.promptEnhancer) {
    buttons.push(
      <Button key="enhance" hotkey="e" label={busy(enhance.status, isNarrow ? 'Enh' : 'Enhance')} onPress={() => void runEnhance($, cfg)} />,
    )
  }
  if (cfg.autoHandoff) {
    const isDue = cfg.contextHealth && (ctx.percent ?? 0) >= cfg.contextHandoffPercent
    if (isDue) {
      buttons.push(
        <Button
          key="handoff-go"
          variant="primary"
          label={busy(handoff.status, isNarrow ? 'Hand+' : 'Handoff & continue')}
          onPress={() => void handoffAndContinue($).then(t => $.ui.toast(t)).catch(() => undefined)}
        />,
      )
    }
    buttons.push(
      <Button
        key="handoff"
        hotkey="h"
        variant="secondary"
        label={busy(handoff.status, isNarrow ? 'Hand' : 'Handoff')}
        onPress={() => void (handoff.status === 'ready' ? openView($, 'handoff', true) : runHandoff($).catch(() => undefined))}
      />,
    )
  }
  if (cfg.selfCritique) {
    buttons.push(
      <Button key="critique" hotkey="c" label={busy(critique.status, isNarrow ? 'Crit' : 'Critique')} onPress={() => void (critique.status === 'ready' ? openView($, 'critique', true) : runCritique($))} />,
    )
  }
  if (cfg.assumptionTracker) {
    buttons.push(<Button key="assumptions" hotkey="0" label={isNarrow ? 'Asm' : 'Assumptions'} onPress={() => void openView($, 'assumptions', true)} />)
  }
  buttons.push(<Button key="panel" hotkey="p" label={isNarrow ? '⋯' : 'Panel'} onPress={() => void openView($, 'dashboard', true)} />)

  const rows: RenderElement[] = []
  const fitsOneRow = !isNarrow && cfg.uiMode === 'compact' && width >= 110
  if (fitsOneRow) {
    rows.push(
      <Box key="top" flexDirection="row" gap={1} flexWrap="wrap">
        {tokens}
        <Text dimColor>│</Text>
        {buttons}
      </Box>,
    )
  } else {
    rows.push(<Box key="metrics" flexDirection="row" gap={1} flexWrap="wrap">{tokens}</Box>)
    rows.push(<Box key="actions" flexDirection="row" gap={1} flexWrap="wrap">{buttons}</Box>)
  }

  const isUnderway = progress.stages.some(s => s.status !== 'pending') || (progress.host?.items.length ?? 0) > 0
  if (cfg.planProgress && isUnderway) {
    const pct = percentOf(progress)
    const task = activeTaskOf(progress)
    const stages = progress.stages.map(s => (
      <Text key={`st-${s.name}`} color={s.status === 'completed' ? 'success' : s.status === 'active' ? 'claude' : s.status === 'blocked' ? 'error' : 'subtle'}>
        [{isNarrow ? s.name.slice(0, 1) : s.name} {STAGE_MARK[s.status]}]
      </Text>
    ))
    const tail = progress.blocker ? `blocked: ${progress.blocker}` : task ?? ''
    rows.push(
      <Box key="progress" flexDirection="row" gap={1}>
        {stages}
        <Text bold>— {pct}%</Text>
        {tail !== '' && <Text dimColor wrap="truncate-end">{clip(tail, Math.max(8, width - 40))}</Text>}
      </Box>,
    )
  }

  return <Box flexDirection="column">{rows}</Box>
}
