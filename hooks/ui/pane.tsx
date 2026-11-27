import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import {
  applyEnhance,
  applyQuickFix,
  armHandoff,
  clearAndContinue,
  discardEnhance,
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
  switchFeatures,
} from '../actions'
import { CHOICES, FEATURES, GROUPS, isOn, NUMBERS, rawValue } from '../core/config'
import type { SuiteConfig } from '../core/config'
import { dataDir } from '../core/paths'
import { baseConfig } from '../core/project'
import { INITIAL_ASSUMPTIONS, INITIAL_CACHE, INITIAL_CRITIQUE, INITIAL_CTX, INITIAL_ENHANCE, INITIAL_HANDOFF, INITIAL_NEXT, INITIAL_PROGRESS, INITIAL_SAFETY, INITIAL_VIEW, PANE_ID } from '../core/state'
import { clip, formatDuration, joinPath, stamp } from '../core/util'
import { addAssumption } from '../intelligence/assumptions'
import { STAGE_MARK, percentOf } from '../execution/progress'
import { renderNextSteps } from '../execution/nextsteps'
import { cacheView, hitRatioText } from '../resource/cache'
import type { SuperSuiteFeatureKey, SuperSuiteOverrides, SuperSuiteScope, SuperSuiteView } from '../../types'

const assumptionsState = atom({ plugin: 'super-suite', key: 'assumptions' } as const, INITIAL_ASSUMPTIONS)
const cacheState = atom({ plugin: 'super-suite', key: 'cache' } as const, INITIAL_CACHE)
const critiqueState = atom({ plugin: 'super-suite', key: 'critique' } as const, INITIAL_CRITIQUE)
const ctxState = atom({ plugin: 'super-suite', key: 'ctx' } as const, INITIAL_CTX)
const enhanceState = atom({ plugin: 'super-suite', key: 'enhance' } as const, INITIAL_ENHANCE)
const handoffState = atom({ plugin: 'super-suite', key: 'handoff' } as const, INITIAL_HANDOFF)
const isBandHiddenState = atom({ plugin: 'super-suite', key: 'isBandHidden' } as const, false)
const overridesState = atom({ plugin: 'super-suite', key: 'projectOverrides' } as const, {} as SuperSuiteOverrides)
const scopeState = atom({ plugin: 'super-suite', key: 'settingsScope' } as const, 'user' as SuperSuiteScope)
const nextState = atom({ plugin: 'super-suite', key: 'next' } as const, INITIAL_NEXT)
const progressState = atom({ plugin: 'super-suite', key: 'progress' } as const, INITIAL_PROGRESS)
const safetyState = atom({ plugin: 'super-suite', key: 'safety' } as const, INITIAL_SAFETY)
const viewState = atom({ plugin: 'super-suite', key: 'view' } as const, INITIAL_VIEW)

/**
 * The suite's one pane: a row of views (dashboard, assumptions, enhance,
 * critique, handoff, safety, next steps, settings) over the shared state. Every
 * control calls the same action a slash command does.
 */

const VIEWS: readonly [SuperSuiteView, string][] = [
  ['dashboard', 'Overview'],
  ['assumptions', 'Assumptions'],
  ['enhance', 'Enhance'],
  ['critique', 'Critique'],
  ['handoff', 'Handoff'],
  ['safety', 'Safety'],
  ['next', 'Next steps'],
  ['settings', 'Settings'],
]

export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>, cfg: SuiteConfig): Promise<RenderElement> {
  const table = $.ui.resolve(e)
  const { Box, Text, Button, Markdown, Code } = table
  const Input = 'Input' in table ? table.Input : undefined
  const width = e.props.bodyColumns
  const current = await read($, viewState)
  const now = await $.clock.now()

  const tabs = (
    <Box key="tabs" flexDirection="row" flexWrap="wrap" gap={1}>
      {VIEWS.map(([id, label]) => (
        <Button key={`tab-${id}`} plain label={id === current ? `▸${label}` : label} dimColor={id !== current} onPress={() => void update($, viewState, () => id)} />
      ))}
    </Box>
  )

  const body: RenderElement[] = []
  const line = (key: string, text: string, dim = false) => <Text key={key} dimColor={dim} wrap="wrap">{text}</Text>

  if (current === 'dashboard') {
    const [cache, ctx, progress, assumptions] = await Promise.all([read($, cacheState), read($, ctxState), read($, progressState), read($, assumptionsState)])
    const view = cacheView(cache, now)
    body.push(line('h-cache', `Cache Keeper — ${view.label}`))
    body.push(
      line(
        'cache-detail',
        cache.lastRequestAt === null
          ? 'No model request measured yet this session.'
          : `Last request ${formatDuration(now - cache.lastRequestAt)} ago · TTL ${cache.ttlMs === null ? 'unknown (age shown, no countdown)' : formatDuration(cache.ttlMs)} from ${cache.ttlSource} · last-turn hit ratio ${hitRatioText(view.hitRatio)} (read ${cache.lastRead}, written ${cache.lastWrite}, uncached ${cache.lastUncached})`,
        true,
      ),
    )
    body.push(line('h-ctx', `Context Health — ${ctx.percent ?? '?'}% of ${ctx.window ?? '?'} tokens`))
    body.push(line('ctx-detail', `Early warning at ${cfg.contextWarnPercent}%, handoff recommended at ${cfg.contextHandoffPercent}%. Nothing is compacted or cleared automatically.`, true))
    body.push(line('h-prog', `Plan Progress — ${percentOf(progress)}%`))
    for (const stage of progress.stages) {
      body.push(line(`st-${stage.name}`, `  ${STAGE_MARK[stage.status]} ${stage.name} (${stage.status}${stage.isManual ? ', set by you' : ''})${stage.evidence ? ` — ${clip(stage.evidence, width - 30)}` : ''}`, stage.status === 'pending' || stage.status === 'skipped'))
    }
    for (const item of progress.host?.items ?? []) {
      body.push(line(`it-${item.id}`, `  ${item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '●' : '○'} ${item.content}`, item.status === 'completed'))
    }
    if (progress.blocker) body.push(<Text key="blocker" color="error">Blocked: {progress.blocker}</Text>)
    body.push(line('h-asm', `Assumptions — ${assumptions.filter(a => a.status === 'pending').length} pending of ${assumptions.length}`))
  }

  if (current === 'assumptions') {
    const list = await read($, assumptionsState)
    if (list.length === 0) body.push(line('none', 'No assumptions recorded. Claude records meaningful unconfirmed assumptions here; you can add one below.', true))
    for (const a of list.slice(-15)) {
      const color = a.status === 'pending' ? 'warning' : a.status === 'approved' ? 'success' : a.status === 'rejected' ? 'error' : 'suggestion'
      body.push(
        <Box key={`a-${a.id}`} flexDirection="column" marginBottom={1}>
          <Text color={color} wrap="wrap">#{a.id} [{a.status}] {a.status === 'revised' ? `${a.revision} (was: ${a.description})` : a.description}</Text>
          <Text dimColor wrap="wrap">Evidence: {a.evidence} · Confidence: {a.confidence} · Affects: {a.affects} · {a.source === 'model' ? 'stated by Claude' : 'added by you'}</Text>
          {a.note !== null && <Text dimColor wrap="wrap">Reason: {a.note}</Text>}
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            {a.status !== 'approved' && <Button key={`ap-${a.id}`} label="Approve" onPress={() => void reviewAction($, a.id, { action: 'approve' })} />}
            {a.status !== 'rejected' && <Button key={`rj-${a.id}`} label="Reject" onPress={() => void reviewAction($, a.id, { action: 'reject' })} />}
            {(a.status === 'rejected' || a.status === 'revised') && !a.isCommunicated && (
              <Button key={`cx-${a.id}`} variant="primary" label="Send correction" onPress={() => void sendCorrection($, a.id)} />
            )}
          </Box>
          {Input !== undefined && a.status !== 'approved' && (
            <Input key={`rv-${a.id}`} placeholder="Revise: type the correct assumption, Enter to save" submitLabel="Revise" onSubmit={text => void reviewAction($, a.id, { action: 'revise', text })} />
          )}
        </Box>,
      )
    }
    if (Input !== undefined) {
      body.push(
        <Input
          key="add-assumption"
          label="Add"
          placeholder="An assumption you want tracked"
          submitLabel="Add"
          onSubmit={text => void $.clock.now().then(now => update($, assumptionsState, l => addAssumption(l, { description: text, confidence: 'high', affects: 'stated by you' }, now, 'user').list))}
        />,
      )
    }
  }

  if (current === 'enhance') {
    const en = await read($, enhanceState)
    if (en.status === 'idle') {
      body.push(line('idle', 'Type a draft in the prompt box, then press Enhance. The improved prompt is shown here; nothing replaces your draft or is sent until you choose.', true))
      body.push(<Button key="go" variant="primary" label="Enhance current draft" onPress={() => void runEnhance($, cfg)} />)
    } else if (en.status === 'working') {
      body.push(line('working', 'Enhancing your draft…'))
    } else if (en.status === 'error') {
      body.push(<Text key="err" color="error">{en.error ?? 'Enhancement failed.'}</Text>)
      body.push(<Button key="retry" label="Try again" onPress={() => void runEnhance($, cfg)} />)
    } else {
      body.push(line('orig', `Draft: ${clip(en.original, 300)}`, true))
      body.push(<Markdown key="proposal" text={en.enhanced} />)
      if (en.notes.length) body.push(line('notes', `Added: ${en.notes.join(' · ')}`, true))
      if (en.skills.length) body.push(line('skills', `Useful skills: ${en.skills.map(s => `/${s.replace(/^\//, '')}`).join(', ')}`, true))
      if (en.error) body.push(<Text key="rev-err" color="error">{en.error}</Text>)
      body.push(
        <Box key="en-actions" flexDirection="row" gap={1} flexWrap="wrap">
          <Button key="replace" variant="primary" label="Replace draft (edit before sending)" onPress={press => void applyEnhance($, 'replace').then(t => $.ui.toast(t))} />
          <Button key="submit" label="Submit as is" onPress={() => void applyEnhance($, 'submit')} />
          <Button key="copy" label="Copy" onPress={press => void $.ui.copy({ text: en.enhanced, surface: press.surface })} />
          <Button key="discard" role="dismiss" label="Discard" onPress={() => void discardEnhance($)} />
        </Box>,
      )
      if (Input !== undefined) {
        body.push(<Input key="revise" placeholder="Ask for a change (e.g. shorter, add a performance criterion)" submitLabel="Revise" onSubmit={text => void reviseEnhance($, cfg, text)} />)
      }
    }
  }

  if (current === 'critique') {
    const cr = await read($, critiqueState)
    if (cr.status === 'idle') {
      body.push(line('idle', 'Critique evaluates the latest substantive response for correctness, missing requirements, risks and maintainability. It runs once, on request.', true))
      body.push(<Button key="go" variant="primary" label="Critique latest response" onPress={() => void runCritique($)} />)
    } else if (cr.status === 'working') {
      body.push(line('working', `Critiquing: ${cr.target}`))
    } else if (cr.status === 'error') {
      body.push(<Text key="err" color="error">{cr.error ?? 'Critique failed.'}</Text>)
      body.push(<Button key="retry" label="Try again" onPress={() => void runCritique($)} />)
    } else if (cr.report !== null) {
      const r = cr.report
      const section = (key: string, title: string, items: readonly string[], color?: string): RenderElement | false =>
        items.length === 0 ? false : (
          <Box key={key} flexDirection="column">
            <Text bold color={color}>{title}</Text>
            {items.map((item, i) => <Text key={`${key}-${i}`} wrap="wrap">  • {item}</Text>)}
          </Box>
        )
      body.push(line('target', `Reviewed: ${cr.target}`, true))
      for (const el of [
        section('str', 'Strengths', r.strengths, 'success'),
        section('weak', 'Weaknesses', r.weaknesses, 'warning'),
        r.correctness ? line('corr', `Correctness: ${r.correctness}`) : false,
        section('miss', 'Missing requirements', r.missing, 'warning'),
        section('risk', 'Security and edge-case risks', r.risks, 'error'),
        r.maintainability ? line('maint', `Maintainability: ${r.maintainability}`) : false,
        section('impr', 'Suggested improvements', r.improvements),
      ]) {
        if (el !== false && el !== true) body.push(el as RenderElement)
      }
      if (r.quickFix !== null) {
        body.push(
          <Box key="qf" flexDirection="column" borderStyle="round" borderColor="suggestion" paddingX={1}>
            <Text bold>Quick Fix (proposed — nothing changes until you apply it)</Text>
            <Text wrap="wrap">{r.quickFix.summary}</Text>
            {r.quickFix.steps.map((s, i) => <Text key={`qs-${i}`} wrap="wrap">{i + 1}. {s}</Text>)}
            <Text dimColor wrap="wrap">Files: {r.quickFix.files.length ? r.quickFix.files.join(', ') : 'only what the steps require'}</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="apply" variant="primary" label={cr.isFixing ? 'Sent' : 'Apply Quick Fix'} onPress={() => void (cr.isFixing ? undefined : applyQuickFix($))} />
              <Button key="dismiss" label="Dismiss" onPress={() => void update($, critiqueState, () => INITIAL_CRITIQUE)} />
            </Box>
          </Box>,
        )
      } else {
        body.push(<Button key="dismiss" label="Dismiss" onPress={() => void update($, critiqueState, () => INITIAL_CRITIQUE)} />)
      }
    }
  }

  if (current === 'handoff') {
    const ho = await read($, handoffState)
    if (ho.status === 'working') body.push(line('working', 'Writing the handoff…'))
    if (ho.status === 'error') body.push(<Text key="err" color="error">{ho.error ?? 'Handoff failed.'}</Text>)
    if (ho.path !== null) {
      body.push(line('path', `Saved: ${ho.path} (${ho.source === 'model' ? 'written by the session model' : 'built from tracked facts'})${ho.isArmed ? ' · armed for the next session' : ''}`, true))
      body.push(<Markdown key="doc" text={clip(ho.text, 6000)} />)
    } else if (ho.status !== 'working') {
      body.push(line('idle', 'A handoff captures the objective, completed work, files changed, decisions, assumptions, risks, remaining tasks and the exact next action, saved to a reusable file.', true))
    }
    body.push(
      <Box key="ho-actions" flexDirection="row" gap={1} flexWrap="wrap">
        <Button key="gen" variant={ho.path === null ? 'primary' : 'secondary'} label={ho.path === null ? 'Generate handoff' : 'Regenerate'} onPress={() => void runHandoff($).catch(() => undefined)} />
        {ho.path !== null && <Button key="arm" label="Arm for next session" onPress={() => void armHandoff($).then(t => $.ui.toast(t))} />}
        {ho.path !== null && <Button key="clear" variant="primary" label="Clear & continue…" onPress={() => void clearAndContinue($).then(t => $.ui.toast(t))} />}
        {ho.path !== null && <Button key="copy" label="Copy path" onPress={press => void $.ui.copy({ text: ho.path ?? '', surface: press.surface })} />}
        <Button key="load" label="Load latest here" onPress={() => void loadHandoff($).then(t => $.ui.toast(t))} />
      </Box>,
    )
  }

  if (current === 'safety') {
    const sf = await read($, safetyState)
    if (sf.review !== null) {
      body.push(line('rv-h', `Review: ${sf.review.path}`))
      body.push(line('rv-note', sf.review.note, true))
      if (sf.review.diff !== '') body.push(<Code key="rv-diff" source={sf.review.diff} format="diff" path={sf.review.path} wrap="truncate-end" />)
      body.push(<Button key="rv-done" label="Done reviewing" onPress={() => void update($, safetyState, s => ({ ...s, review: null }))} />)
    }
    if (sf.events.length === 0) body.push(line('none', 'No safety events this session. Blast Radius and Collision Guard ask before risky operations; your permission rules still apply after.', true))
    for (const ev of [...sf.events].reverse().slice(0, 20)) {
      const color = ev.outcome === 'confirmed' ? 'warning' : ev.outcome === 'cancelled' || ev.outcome === 'unconfirmed' || ev.outcome === 'denied' ? 'error' : 'suggestion'
      body.push(<Text key={`ev-${ev.at}-${ev.kind}`} color={color} wrap="wrap">{stamp(ev.at).slice(11)} {ev.outcome}: {ev.title} — {clip(ev.detail, width - 30)}</Text>)
    }
  }

  if (current === 'next') {
    const nx = await read($, nextState)
    if (nx === null) body.push(line('none', 'Next steps appear here after a substantive turn (files changed, several tool calls, or a long answer).', true))
    else {
      body.push(<Markdown key="next" text={renderNextSteps(nx).replace(/\n/g, '\n\n')} />)
      body.push(line('src', nx.source === 'model' ? 'Written by the session model from this turn’s recorded facts.' : 'Derived from this turn’s recorded facts (no model call).', true))
      body.push(
        <Box key="use" flexDirection="row" gap={1} flexWrap="wrap">
          {nx.steps.map((step, i) => <Button key={`use-${i}`} label={`Use ${i + 1}`} onPress={() => void $.prompt.fill({ text: step, mode: 'replace' })} />)}
        </Box>,
      )
    }
  }

  if (current === 'settings') {
    const [scope, overrides] = await Promise.all([read($, scopeState), read($, overridesState)])
    const base = baseConfig() ?? cfg
    const toast = (text: string) => $.ui.toast(text)
    const switchTo = (keys: readonly SuperSuiteFeatureKey[], on: boolean) => void switchFeatures($, cfg, keys, on, scope).then(toast)
    body.push(
      <Box key="scope" flexDirection="row" gap={1}>
        <Text>Change for:</Text>
        <Button key="scope-user" plain label={scope === 'user' ? '▸All projects' : 'All projects'} dimColor={scope !== 'user'} onPress={() => void update($, scopeState, () => 'user' as const)} />
        <Button key="scope-project" plain label={scope === 'project' ? '▸This project' : 'This project'} dimColor={scope !== 'project'} onPress={() => void update($, scopeState, () => 'project' as const)} />
      </Box>,
    )
    body.push(
      line(
        'where',
        scope === 'user'
          ? `All projects: saved in the suite’s own settings (${await dataDir($).then(d => joinPath(d, 'settings.json')).catch(() => '~/.claude/super-suite/settings.json')}) and applied at once. A project setting wins over it.`
          : 'This project only: applied at once and kept for the next session here. A project setting wins over the all-projects value.',
        true,
      ),
    )
    for (const group of GROUPS) {
      const keys = FEATURES.filter(f => f.group === group).map(f => f.key)
      body.push(
        <Box key={`g-${group}`} flexDirection="row" gap={1}>
          <Text bold>{group}</Text>
          <Button key={`on-${group}`} plain label="all on" onPress={() => switchTo(keys, true)} />
          <Button key={`off-${group}`} plain label="all off" onPress={() => switchTo(keys, false)} />
        </Box>,
      )
      for (const f of FEATURES.filter(x => x.group === group)) {
        const on = scope === 'user' ? isOn(base, f.key) : isOn(cfg, f.key)
        const isPinned = typeof overrides[f.key] === 'boolean'
        body.push(
          <Box key={`row-${f.key}`} flexDirection="row" gap={1}>
            <Button key={`t-${f.key}`} plain label={`[${on ? 'x' : ' '}] ${f.label}`} onPress={() => switchTo([f.key], !on)} />
            {isPinned && <Text key={`pin-${f.key}`} color="warning">this project: {overrides[f.key] ? 'on' : 'off'}</Text>}
            {isPinned && <Button key={`r-${f.key}`} plain label="↺ follow all projects" onPress={() => void resetFeatures($, cfg, [f.key]).then(toast)} />}
          </Box>,
        )
        body.push(<Text key={`about-${f.key}`} dimColor wrap="wrap">{`    ${f.about}`}</Text>)
      }
    }
    body.push(line('h-options', 'Options (all projects)'))
    for (const [key, label, values] of CHOICES) {
      const value = String(rawValue(base, key))
      const following = values[(values.indexOf(value as never) + 1) % values.length] as string
      body.push(<Button key={`c-${key}`} plain label={`${label}: ${value} ›`} onPress={() => void setOption($, key, following).then(t => $.ui.toast(t))} />)
    }
    for (const [key, label, min, max] of NUMBERS) {
      const value = Number(rawValue(base, key))
      const step = key === 'collisionWindowMinutes' || key === 'dataRetentionDays' ? 5 : key === 'cacheWarnSeconds5m' ? 10 : 1
      body.push(
        <Box key={`n-${key}`} flexDirection="row" gap={1}>
          <Button key={`dec-${key}`} plain label="−" onPress={() => void setOption($, key, Math.max(min, value - step)).then(t => $.ui.toast(t))} />
          <Text>{label}: {value}</Text>
          <Button key={`inc-${key}`} plain label="+" onPress={() => void setOption($, key, Math.min(max, value + step)).then(t => $.ui.toast(t))} />
        </Box>,
      )
    }
    body.push(<Button key="show-band" plain label="Show the band above the prompt" onPress={() => void update($, isBandHiddenState, () => false)} />)
  }

  return (
    <Box flexDirection="column" gap={1}>
      {tabs}
      <Box flexDirection="column">{body}</Box>
      <Box flexDirection="row" gap={1}>
        <Button key="close" role="dismiss" plain label="Close" onPress={() => void $.ui.close({ id: PANE_ID })} />
        <Button key="refresh" plain label="Refresh" onPress={() => void openView($, current)} />
      </Box>
    </Box>
  )
}
