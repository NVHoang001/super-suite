import { describe, expect, test } from 'claude-code/testing'

import { DEFAULTS } from '../hooks/core/config'
import { INITIAL_CACHE } from '../hooks/core/state'
import { cacheView, FIVE_MIN, foldTurnUsage, ONE_HOUR, resolveTtl, warnDelay } from '../hooks/resource/cache'
import { contextAlert } from '../hooks/resource/context'
import { hasAllSections, HANDOFF_SECTIONS, promptCount, shouldAttach } from '../hooks/resource/handoff'
import { cmd, DATA, startSession, tools, turnEnd, typed, world } from './world'

const MIN = 60_000

describe('Engine B — Cache Keeper', () => {
  test('6. one-hour TTL: warns once at five minutes left, then marks expiry without repeating', { options: { cacheTtl: '1h' } }, async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.prompt.submit(typed('hi'))
    await $.turn.start({ text: 'hi', turnId: 't1' })
    await $.turn.complete(turnEnd('hello'))
    await w.clock.advance(54 * MIN)
    expect(w.toasts.filter(t => /cache/i.test(t))).toEqual([])
    await w.clock.advance(1 * MIN + 1000)
    expect(w.toasts.filter(t => /cache/i.test(t))).toHaveLength(1)
    expect(w.toasts.find(t => /cache/i.test(t))).toMatch(/expires in 5m00s/)
    await w.clock.advance(10 * MIN)
    expect(w.toasts.filter(t => /cache/i.test(t))).toHaveLength(1)
    expect(w.statuses.at(-1)).toMatch(/expired/)
  })

  test('6b. five-minute TTL warns near expiry, not immediately', { options: { cacheTtl: '5m' } }, async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.turn.start({ text: 'hi', turnId: 't1' })
    await $.turn.complete(turnEnd('hello'))
    await w.clock.advance(3 * MIN + 50_000)
    expect(w.toasts.filter(t => /cache/i.test(t))).toEqual([])
    await w.clock.advance(15_000)
    expect(w.toasts.filter(t => /cache/i.test(t))).toHaveLength(1)
  })

  test('6c. with no known TTL the band shows age, never a countdown', () => {
    const now = 1_000_000
    const cache = { ...INITIAL_CACHE, lastRequestAt: now - 3 * MIN, lastRead: 900, lastWrite: 50, lastUncached: 50 }
    const view = cacheView(cache, now)
    expect(view.status).toBe('unknown')
    expect(view.remainingMs).toBeNull()
    expect(view.label).toBe('Cache 3m00s old')
    expect(view.hitRatio).toBe(0.9)
    expect(warnDelay(cache, DEFAULTS)).toBe(FIVE_MIN - 60_000)
  })

  test('6d. TTL sources: config, engine report, observed hit; cold after expiry', () => {
    expect(resolveTtl({ ...DEFAULTS, cacheTtl: '1h' }, { isDisabled: false })).toEqual({ ttlMs: ONE_HOUR, source: 'config' })
    expect(resolveTtl(DEFAULTS, { engine: '5m', isDisabled: false })).toEqual({ ttlMs: FIVE_MIN, source: 'engine' })
    expect(resolveTtl(DEFAULTS, { observed: '1h', isDisabled: false })).toEqual({ ttlMs: ONE_HOUR, source: 'observed' })
    expect(resolveTtl(DEFAULTS, { isDisabled: false })).toEqual({ ttlMs: null, source: 'unknown' })
    const cold = cacheView({ ...INITIAL_CACHE, lastRequestAt: 0, ttlMs: FIVE_MIN, ttlSource: 'config' }, FIVE_MIN + 1)
    expect(cold.label).toBe('Cache cold')
    // A hit after a 20-minute gap proves a one-hour TTL.
    const seen = foldTurnUsage({ ...INITIAL_CACHE, lastContextTokens: 50_000 }, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 800 }, 20 * MIN, 0)
    expect(seen.observed1h).toBe(true)
    const miss = foldTurnUsage({ ...INITIAL_CACHE, lastContextTokens: 50_000 }, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 50_000 }, 20 * MIN, 0)
    expect(miss.observed1h).toBe(false)
  })

  test('6f. a cache hit after a 20-minute gap is recorded as an observed one-hour TTL', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.turn.start({ text: 'a', turnId: 't1' })
    await $.turn.complete(turnEnd('one', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 60_000 }))
    expect((await $.command.run(cmd('suite'))).text).toMatch(/TTL source unknown/)
    await w.clock.advance(20 * MIN)
    await $.prompt.submit(typed('b'))
    await $.turn.start({ text: 'b', turnId: 't2' })
    await $.turn.complete(turnEnd('two', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 60_000, cache_creation_input_tokens: 500 }))
    expect((await $.command.run(cmd('suite'))).text).toMatch(/TTL source observed/)
  })

  test('6e. the engine’s reported TTL is taken from a model switch', async ($, on) => {
    const w = world(on)
    on('classic.PostModelSwitch', () => ({}) as never)
    await startSession($, w)
    await $.classic.PostModelSwitch({ from_model: 'a', to_model: 'b', requested_model: null, source: 'command', context_tokens: 0, prompt_cache_warm: true, cache_ttl: '1h', estimated_cache_write_usd: 0, pricing: 'catalog' })
    await $.turn.start({ text: 'x', turnId: 't2' })
    await $.turn.complete(turnEnd('ok'))
    const out = await $.command.run(cmd('suite'))
    expect(out.text).toMatch(/TTL source engine/)
  })
})

describe('Engine B — Context Health', () => {
  test('7. warns at 45%, recommends a handoff at 50%, once per crossing', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const measure = (percent: number) => $.session.measure({ context: { percent, tokens: percent * 2000, window: 200_000 }, rateLimits: [], changed: ['context'] })
    await measure(30)
    expect(w.toasts).toEqual([])
    await measure(46)
    expect(w.toasts.at(-1)).toMatch(/Context 46% full \(early warning at 45%\)/)
    await measure(47)
    expect(w.toasts).toHaveLength(1)
    await measure(51)
    expect(w.toasts.at(-1)).toMatch(/handoff is recommended/)
    await measure(55)
    expect(w.toasts).toHaveLength(2)
    await measure(20) // after /compact
    await measure(46)
    expect(w.toasts).toHaveLength(3)
  })

  test('7b. thresholds are configurable and never auto-compact', () => {
    const cfg = { ...DEFAULTS, contextWarnPercent: 60, contextHandoffPercent: 70 }
    expect(contextAlert(50, 0, cfg).alert).toBeNull()
    expect(contextAlert(65, 0, cfg).alert?.level).toBe(60)
    expect(contextAlert(75, 60, cfg).alert?.level).toBe(70)
  })
})

describe('Engine B — Auto Handoff', () => {
  const MODEL_HANDOFF = HANDOFF_SECTIONS.map(s => `## ${s}\n- detail for ${s}`).join('\n')

  test('8. /autohandoff writes an executive handoff with every section to a reusable file', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = prompt => (prompt.includes('executive handoff') ? MODEL_HANDOFF : undefined)
    await startSession($, w)
    await $.prompt.submit(typed('Build the login page'))
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/login.ts', content: 'x' })
    const out = await $.command.run(cmd('autohandoff'))
    expect(out.text).toMatch(/Handoff saved to .*handoffs.*handoff-\d{8}-\d{6}\.md/)
    expect(w.forks.at(-1)).toMatch(/Files changed \(recorded\): \/work\/app\/src\/login.ts/)
    const saved = [...w.files.entries()].find(([path]) => path.startsWith(`${DATA}/handoffs/`) && path.endsWith('latest.md'))
    expect(saved).toBeDefined()
    expect(hasAllSections(saved?.[1].text ?? '')).toBe(true)
    expect(saved?.[1].text).toMatch(/written by the session model/)
  })

  test('8b. with no model reply, the handoff is built from tracked facts, still complete', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    await $.prompt.submit(typed('Fix the parser'))
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/parser.ts', content: 'x' })
    await $.tool.call({ tool: 'Bash', command: 'npm test -- fail' })
    const out = await $.command.run(cmd('autohandoff'))
    expect(out.text).toMatch(/built from tracked facts/)
    expect(out.text).toMatch(/## Exact next recommended action\n- Fix the failing check/)
    expect(out.text).toMatch(/\/work\/app\/src\/parser.ts/)
  })

  test('8c. Clear & continue asks first; the next session’s first prompt carries the handoff once', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = () => MODEL_HANDOFF
    await startSession($, w)
    await $.prompt.submit(typed('Ship it'))
    await $.command.run(cmd('autohandoff'))
    w.answers.push('Keep this session')
    expect((await $.command.run(cmd('autohandoff', 'clear'))).text).toBe('Kept the current session.')
    expect(w.ranCommands).toEqual([])
    w.answers.push('Clear and continue')
    const cleared = await $.command.run(cmd('autohandoff', 'clear'))
    expect(cleared.text).toBe('Clearing the conversation. Your next prompt carries the handoff.')
    await w.clock.advance(1)
    expect(w.ranCommands).toEqual(['clear'])
    await $.session.end({ reason: 'clear', sessionId: 'session-a', resume: {} } as never)
    // The cleared conversation starts over as a new session, whose transcript
    // already holds the /clear command row (the engine counts it as a turn).
    w.session.id = 'session-b'
    w.session.turns = 1
    w.messages = [
      { role: 'user', text: '<local-command-caveat>The command below was run directly in Claude Code.</local-command-caveat>', toolUses: [] },
      { role: 'user', text: '<command-name>/clear</command-name>\n<command-message>clear</command-message>', toolUses: [] },
    ]
    await $.prompt.submit(typed('continue'))
    expect(w.contexts.at(-1)?.join('\n')).toMatch(/Handoff from a previous session/)
    w.session.turns = 2
    w.messages.push({ role: 'user', text: 'continue', toolUses: [] })
    await $.prompt.submit(typed('and then'))
    expect(w.contexts.at(-1)?.join('\n') ?? '').not.toMatch(/Handoff from a previous session/)
  })

  test('shouldAttach: once, within a day, only at a new session’s start or after a clear', () => {
    const armed = { path: '/h.md', at: 1000, sourceSession: 'a', clearedAt: null, consumedBy: null }
    expect(shouldAttach(armed, 'b', 0, 2000)).toBe(true)
    expect(shouldAttach(armed, 'b', 3, 2000)).toBe(false)
    expect(shouldAttach(armed, 'a', 0, 2000)).toBe(false)
    expect(shouldAttach({ ...armed, clearedAt: 1500 }, 'a', 0, 2000)).toBe(true)
    expect(shouldAttach({ ...armed, consumedBy: 'b' }, 'c', 0, 2000)).toBe(false)
    expect(shouldAttach(armed, 'b', 0, 1000 + 25 * 60 * MIN)).toBe(false)
  })

  test('8d. a new session that opens with a slash command still gets the armed handoff on its first typed prompt', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = () => MODEL_HANDOFF
    await startSession($, w)
    await $.prompt.submit(typed('Ship it'))
    await $.command.run(cmd('autohandoff'))
    await $.command.run(cmd('autohandoff', 'arm'))
    w.session.id = 'session-c'
    w.session.turns = 1
    w.messages = [{ role: 'user', text: '<command-name>/model</command-name>', toolUses: [] }]
    await $.prompt.submit(typed('tiếp tục'))
    expect(w.contexts.at(-1)?.join('\n')).toMatch(/Handoff from a previous session/)
  })

  test('8e. the continued session is given the handoff path, the project root and the recorded facts', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = () => MODEL_HANDOFF
    await startSession($, w)
    await $.prompt.submit(typed('Ship it'))
    await $.command.run(cmd('autohandoff'))
    const entry = [...w.files.entries()].find(([p]) => /handoff-\d{8}-\d{6}\.md$/.test(p))
    const saved = entry === undefined ? undefined : ([entry[0], (entry[1] as { text: string }).text] as const)
    expect(saved?.[1]).toMatch(/## Where things are/)
    expect(saved?.[1]).toContain(`This handoff file: ${saved?.[0]}`)
    expect(saved?.[1]).toMatch(/## Recorded by the plugin \(exact\)/)
    w.session.id = 'session-d'
    w.session.turns = 0
    w.messages = []
    await $.prompt.submit(typed('tiếp tục'))
    const ctx = w.contexts.at(-1)?.join('\n') ?? ''
    expect(ctx).toContain(`Handoff file: ${saved?.[0]}`)
    expect(ctx).toContain(`Project root: ${w.session.root}`)
  })

  test('promptCount leaves out command rows, reminders and tool results', () => {
    expect(
      promptCount([
        { role: 'user', text: '<command-name>/clear</command-name>' },
        { role: 'user', text: '<local-command-caveat>x</local-command-caveat>' },
        { role: 'user', text: '' },
        { role: 'assistant', text: 'hi' },
        { role: 'user', text: 'Fix the parser' },
      ]),
    ).toBe(1)
  })

  test('the objective is the first typed prompt, not an injected block', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    await $.prompt.submit(typed('<browser_instruction># Claude in Chrome browser automation</browser_instruction>'))
    await $.prompt.submit(typed('Fix the parser'))
    const out = await $.command.run(cmd('autohandoff'))
    expect(out.text).toMatch(/## Current objective\n- Fix the parser/)
  })
})
