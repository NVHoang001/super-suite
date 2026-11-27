import { describe, expect, test } from 'claude-code/testing'

import { HANDOFF_SECTIONS } from '../hooks/resource/handoff'
import { cmd, DATA, startSession, tools, world } from './world'

const MODEL_HANDOFF = HANDOFF_SECTIONS.map(s => `## ${s}\n- detail for ${s}`).join('\n')

const BAND = {
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
}

const measure = ($: { session: { measure: (e: never) => Promise<unknown> } }, percent: number) =>
  $.session.measure({ context: { percent, tokens: percent * 2000, window: 200_000 }, rateLimits: [], changed: ['context'] } as never)

describe('Handoff in one press', () => {
  test('past the handoff threshold the band offers Handoff & continue, which writes, asks, then clears', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = () => MODEL_HANDOFF
    await startSession($, w)
    const ui = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...BAND })
    expect(await ui.find({ key: 'handoff-go' })).toBeUndefined()
    await measure($, 55)
    expect(w.toasts.at(-1)).toMatch(/A handoff is recommended: press Handoff & continue/)
    expect(await ui.find({ key: 'handoff-go' })).toBeDefined()
    w.answers.push('Clear and continue')
    await ui.press({ key: 'handoff-go' })
    await w.clock.advance(1)
    expect([...w.files.keys()].some(p => p.startsWith(`${DATA}/handoffs/`) && p.endsWith('latest.md'))).toBe(true)
    expect(w.ranCommands).toEqual(['clear'])
    await ui.unmount()
  })

  test('/autohandoff go keeps the session when the person says so, with the handoff saved and armed', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = () => MODEL_HANDOFF
    await startSession($, w)
    w.answers.push('Keep this session')
    const out = (await $.command.run(cmd('autohandoff', 'go'))).text ?? ''
    expect(out).toMatch(/Handoff saved to .*handoff-\d{8}-\d{6}\.md\. Kept the current session\./)
    await w.clock.advance(1)
    expect(w.ranCommands).toEqual([])
  })

  test('with Auto Handoff off, the band offers no handoff past the threshold', { options: { autoHandoff: false } }, async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const ui = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...BAND })
    await measure($, 55)
    expect(await ui.find({ key: 'handoff-go' })).toBeUndefined()
    expect(w.toasts.at(-1)).toMatch(/Consider continuing in a clean session/)
    await ui.unmount()
  })
})

describe('Handoff in one press — while one is being written', () => {
  test('a second press does not clear onto the previous handoff', async ($, on) => {
    const w = world(on)
    tools(on, w)
    let release: () => void = () => undefined
    w.forkReply = () => MODEL_HANDOFF
    await startSession($, w)
    await $.command.run(cmd('autohandoff'))
    const before = w.forks.length
    // Hold the next fork open, so the first press is still writing at the second.
    const held = new Promise<void>(resolve => (release = resolve))
    w.forkGate = held
    const first = $.command.run(cmd('autohandoff', 'go'))
    const second = (await $.command.run(cmd('autohandoff', 'go'))).text ?? ''
    expect(second).toBe('A handoff is already being written; wait for it to finish.')
    expect(w.ranCommands).toEqual([])
    w.answers.push('Keep this session')
    release()
    await first
    expect(w.forks.length).toBe(before + 1)
  })
})
