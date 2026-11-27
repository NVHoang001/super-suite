import { describe, expect, test } from 'claude-code/testing'

import { cmd, DATA, startSession, tools, turnEnd, typed, world } from './world'

const BAND = (bodyColumns: number) => ({
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 10 }, view: {} },
})

const PANE = (bodyColumns: number) => ({
  component: 'Pane' as const,
  requestId: 'super-suite',
  props: { title: 'Super Suite', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 40 }, view: {} },
})

describe('Unified UI', () => {
  test('15. the band draws on desktop and terminal, wide and narrow, with real actions', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    for (const surface of ['desktop', 'terminal'] as const) {
      for (const width of [140, 80, 40]) {
        const ui = await $.ui.mount({ plugin: 'super-suite', surface, ...BAND(width) })
        for (const key of ['enhance', 'handoff', 'critique', 'assumptions', 'panel']) expect(await ui.find({ key })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /Ctx 10%/ })).toBeDefined()
        if (width === 40) expect((await ui.find({ key: 'enhance' }))?.text).toMatch(/Enh/)
        await ui.unmount()
      }
    }
    const ui = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...BAND(100) })
    expect((await ui.find({ key: 'assumptions' }))?.props.hotkey).toBe('0')
    await ui.press({ key: 'assumptions' })
    expect(w.opened).toContain('super-suite')
    await ui.unmount()
  })

  test('15b. the band yields to a survey, and can be hidden', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const surveyed = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', component: 'AbovePrompt', props: { ...BAND(100).props, hasSurvey: true, isCollapsed: false } })
    expect(await surveyed.find({ key: 'enhance' })).toBeUndefined()
    await surveyed.unmount()
    await $.command.run(cmd('suite', 'band off'))
    const hidden = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...BAND(100) })
    expect(await hidden.find({ key: 'enhance' })).toBeUndefined()
  })

  test('the pane draws every view on desktop, VS Code and mobile', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
      const ui = await $.ui.mount({ plugin: 'super-suite', surface, ...PANE(60) })
      for (const view of ['dashboard', 'assumptions', 'enhance', 'critique', 'handoff', 'safety', 'next', 'settings']) {
        await ui.press({ key: `tab-${view}` })
        expect(await ui.find({ key: 'close' })).toBeDefined()
      }
      await ui.unmount()
    }
  })

  test('settings change the suite’s own all-projects settings, shown at once', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const ui = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...PANE(80) })
    await ui.press({ key: 'tab-settings' })
    await ui.press({ key: 't-blastRadius' })
    await ui.press({ key: 'inc-contextWarnPercent' })
    await ui.press({ key: 'c-nextSteps' })
    expect(JSON.parse(w.files.get(`${DATA}/settings.json`)?.text ?? '{}')).toEqual({ blastRadius: false, contextWarnPercent: 46, nextSteps: 'always' })
    expect(await ui.find({ text: /\[ \] Blast Radius/ })).toBeDefined()
    expect(w.configSet).toEqual([])
    const text = await $.command.run(cmd('suite', 'config set collisionWindowMinutes 45'))
    expect(text.text).toMatch(/collisionWindowMinutes set to 45/)
  })
})

describe('Platform behaviour', () => {
  test('14. a repeated start (as on hot reload) leaves one handler per event and command', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    await startSession($, w)
    expect(new Set(w.commandsRegistered).size).toBe(6)
    expect(w.commandsRegistered.length).toBe(12) // re-registering a name replaces it
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(1)
  })

  test('16. a resumed session after an app restart gets its state back', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    await $.prompt.submit(typed('build it'))
    await $.tool.call({ tool: 'mcp__super-suite__record_assumption', description: 'Postgres 16', confidence: 'high', affects: 'db' } as never)
    await $.tool.call({ tool: 'Write', file_path: '/work/app/db.ts', content: 'x' })
    await $.turn.complete(turnEnd('done'))
    const snapshot = w.files.get(`${DATA}/sessions/session-a.json`)
    expect(snapshot).toBeDefined()
    expect(JSON.parse(snapshot?.text ?? '{}')).toMatchObject({ version: 1, assumptions: [{ description: 'Postgres 16' }], facts: { files: ['/work/app/db.ts'] } })
  })

  test('16c. an idle session leaves no snapshot file', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.session.end({ reason: 'other', sessionId: 'session-a', resume: {} } as never)
    expect(w.files.has(`${DATA}/sessions/session-a.json`)).toBe(false)
  })

  test('16b. restore reads that snapshot when the same session starts again', async ($, on) => {
    const w = world(on)
    const snapshot = {
      version: 1,
      savedAt: 1,
      assumptions: [{ id: 4, description: 'Postgres 16', evidence: 'x', confidence: 'high', affects: 'db', status: 'pending', revision: null, note: null, source: 'model', at: 1, isCommunicated: true }],
      progress: { stages: [{ name: 'Audit', status: 'completed', evidence: null, isManual: false }, { name: 'Research', status: 'skipped', evidence: null, isManual: false }, { name: 'Plan', status: 'skipped', evidence: null, isManual: false }, { name: 'Build', status: 'active', evidence: 'x', isManual: false }], host: null, activeTask: null, blocker: null, isTaskDone: false },
      next: null,
      facts: { files: ['/work/app/db.ts'] },
      handoff: { path: null, text: '', source: null, isArmed: false },
      events: [],
      ctx: { warnedLevel: 45 },
      cache: { lastRequestAt: null, warnedFor: null, expiredFor: null, totalRead: 0, totalWrite: 0, totalUncached: 0, lastContextTokens: 0 },
    }
    w.files.set(`${DATA}/sessions/session-a.json`, { text: JSON.stringify(snapshot), mtimeMs: 0 })
    await startSession($, w)
    expect((await $.command.run(cmd('assumptions'))).text).toMatch(/#4 \[pending\] Postgres 16/)
    expect((await $.command.run(cmd('progress'))).text).toMatch(/Audit ✓ .*Build ● — 50%/)
  })

  test('19b. surfaces with no prompt box or dialog get a clear fallback, never a broken action', async ($, on) => {
    const w = world(on)
    w.canFill = false
    w.completeReply = () => JSON.stringify({ prompt: 'better', notes: [], skills: [] })
    await startSession($, w)
    await $.command.run(cmd('enhance', 'draft'))
    expect((await $.command.run(cmd('enhance', 'apply'))).text).toMatch(/could not take the text here/)
  })
})
