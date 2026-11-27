import { describe, expect, test } from 'claude-code/testing'

import { pickCollisions } from '../hooks/safety/collision'
import type { RegistryRecord } from '../hooks/safety/collision'
import { DATA, startSession, tools, world } from './world'
import type { World } from './world'

/** Another session's registry file, as that session's own process would have written it. */
function otherSessionWrote(w: World, path: string, minutesAgo: number, session = 'session-other', cwd = '/work/app'): void {
  const at = w.clock.now() - minutesAgo * 60_000
  const record: RegistryRecord = { sessionId: session, cwd, updatedAt: at, files: { [path]: { path, at, hash: 'abc' } } }
  w.files.set(`${DATA}/registry/${session}.json`, { text: JSON.stringify(record), mtimeMs: at })
}

describe('Engine A — Collision Guard (integrated)', () => {
  test('4. a write over another session’s recent change asks, with review, worktree and abort', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.files.set('/work/app/src/a.ts', { text: 'their change', mtimeMs: 0 })
    otherSessionWrote(w, '/work/app/src/a.ts', 5)
    await startSession($, w)
    w.answers.push('Abort')
    const result = await $.tool.call({ tool: 'Edit', file_path: '/work/app/src/a.ts', old_string: 'their', new_string: 'my' })
    expect(ran).toEqual([])
    expect(result.deny ?? '').toMatch(/cancelled/)
    expect(w.questions[0]?.question).toMatch(/another Claude session changed this file 5 min ago/)
    expect(w.questions[0]?.question).toMatch(/^Where: \/work\/app\/src\/a.ts$/m)
    expect(w.questions[0]?.question).toMatch(/^Change: a.ts \(12 bytes\) → rewritten by this Edit$/m)
    expect(w.questions[0]?.options).toEqual(['Proceed anyway', 'Review diff', 'Use a worktree', 'Abort'])
  })

  test('4b. Review diff pauses the write and opens the diff', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.processAnswer = argv => (argv[1] === 'diff' ? { exitCode: 0, stdout: '@@ -1 +1 @@\n-a\n+their change\n', stderr: '' } : { exitCode: 1, stdout: '', stderr: '' })
    w.files.set('/work/app/src/a.ts', { text: 'their change', mtimeMs: 0 })
    otherSessionWrote(w, '/work/app/src/a.ts', 5)
    await startSession($, w)
    w.answers.push('Review diff')
    const result = await $.tool.call({ tool: 'Write', file_path: '/work/app/src/a.ts', content: 'mine' })
    expect(ran).toEqual([])
    expect(result.deny ?? '').toMatch(/reviewing changes another session made/)
    expect(w.opened).toContain('super-suite')
  })

  test('4c. Proceed anyway is remembered: the same collision is not asked twice', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.files.set('/work/app/src/a.ts', { text: 'x', mtimeMs: 0 })
    otherSessionWrote(w, '/work/app/src/a.ts', 5)
    await startSession($, w)
    w.answers.push('Proceed anyway')
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/a.ts', content: 'one' })
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/a.ts', content: 'two' })
    expect(w.questions).toHaveLength(1)
    expect(ran).toHaveLength(2)
    // This session's own write is now in its own registry file for other sessions to see.
    const mine = JSON.parse(w.files.get(`${DATA}/registry/session-a.json`)?.text ?? '{}') as RegistryRecord
    expect(Object.keys(mine.files)).toEqual(['/work/app/src/a.ts'])
  })

  test('5. no false collision across isolated worktrees', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    otherSessionWrote(w, '/work/app-wt/src/a.ts', 2, 'session-wt', '/work/app-wt')
    await startSession($, w)
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/a.ts', content: 'mine' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toEqual(['Write /work/app/src/a.ts'])
  })

  test('outside the window, or after reading their version, no warning', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.files.set('/work/app/src/old.ts', { text: 'x', mtimeMs: 0 })
    w.files.set('/work/app/src/seen.ts', { text: 'x', mtimeMs: 0 })
    otherSessionWrote(w, '/work/app/src/old.ts', 31, 'session-old')
    otherSessionWrote(w, '/work/app/src/seen.ts', 3, 'session-new')
    await startSession($, w)
    await $.tool.call({ tool: 'Edit', file_path: '/work/app/src/old.ts', old_string: 'x', new_string: 'y' })
    await $.tool.call({ tool: 'Read', file_path: '/work/app/src/seen.ts' })
    await $.tool.call({ tool: 'Edit', file_path: '/work/app/src/seen.ts', old_string: 'x', new_string: 'y' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toHaveLength(3)
  })

  test('pickCollisions: window, own session, seen and acknowledged', () => {
    const now = 10_000_000
    const rec = (sessionId: string, at: number): RegistryRecord => ({ sessionId, cwd: '/w', updatedAt: at, files: { '/w/a': { path: '/w/a', at, hash: null } } })
    const records = [rec('me', now - 1000), rec('other', now - 60_000), rec('stale', now - 40 * 60_000)]
    expect(pickCollisions(records, '/w/a', 'me', now, 30 * 60_000, undefined, []).map(c => c.sessionId)).toEqual(['other'])
    expect(pickCollisions(records, '/w/a', 'me', now, 30 * 60_000, now - 30_000, [])).toEqual([])
    expect(pickCollisions(records, '/w/a', 'me', now, 30 * 60_000, undefined, [`/w/a|other|${now - 60_000}`])).toEqual([])
  })
})
