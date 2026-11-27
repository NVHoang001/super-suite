import { describe, expect, test } from 'claude-code/testing'

import { parseTrashOutput, pickOld, unixTrashCommand, WINDOWS_TRASH, windowsTrashCommand } from '../hooks/resource/cleanup'
import { cmd, DATA, startSession, world } from './world'
import type { World } from './world'

const DAY = 24 * 60 * 60_000

/** Seeds the suite's data folder: old and recent files, and the ones cleanup must keep. */
function seed(w: World): void {
  const old = w.clock.now() - 40 * DAY
  const recent = w.clock.now() - 2 * DAY
  const put = (path: string, mtimeMs: number, text = '{}') => w.files.set(`${DATA}/${path}`, { text, mtimeMs })
  put('sessions/old-session.json', old)
  put('sessions/recent-session.json', recent)
  put('sessions/session-a.json', old) // this session's own snapshot
  put('registry/old-other.json', old)
  put('registry/session-a.json', old)
  put('handoffs/app-1234/handoff-20260901-000000.md', old, '# old')
  put('handoffs/app-1234/handoff-20260902-000000.md', old, '# armed')
  put('handoffs/app-1234/latest.md', old, '# latest')
  put('handoffs/app-1234/armed.json', old, JSON.stringify({ path: `${DATA}/handoffs/app-1234/handoff-20260902-000000.md`, at: old, sourceSession: 'x', clearedAt: null, consumedBy: null }))
  put('projects/app-1234.json', old, '{"blastRadius":false}')
}

/** A `gio trash` that works: the file leaves its folder. */
const trashWorks = (w: World) => (argv: readonly string[]) => {
  if (argv[0] !== 'gio') return { exitCode: 1, stdout: '', stderr: '' }
  w.files.delete(String(argv[2]))
  return { exitCode: 0, stdout: '', stderr: '' }
}

const trashed = (w: World): string[] => w.processes.filter(p => p.argv[0] === 'gio').flatMap(p => p.argv.slice(2))

describe('Data cleanup', () => {
  test('picks files past the cutoff, never the kept ones', () => {
    const entries = [
      { path: '/d/a.json', mtimeMs: 10 },
      { path: '/d/b.json', mtimeMs: 500 },
      { path: '/d/c.json', mtimeMs: 10 },
    ]
    expect(pickOld(entries, 100, new Set(['/d/c.json']))).toEqual(['/d/a.json'])
  })

  test('Windows passes the paths outside the script and refuses when the Recycle Bin would not keep them', () => {
    const paths = ['C:\\Users\\a b\\x.json', "C:\\it's ’curly’.json"]
    const { argv, env } = windowsTrashCommand(paths)
    expect(argv.slice(0, 4)).toEqual(['powershell', '-NoProfile', '-NonInteractive', '-Command'])
    expect(env.SUPER_SUITE_TRASH).toBe(paths.join('\n'))
    for (const p of paths) expect(argv.join(' ')).not.toContain(p)
    expect(WINDOWS_TRASH).toMatch(/NukeOnDelete -eq 1/)
    expect(WINDOWS_TRASH).toMatch(/NoRecycleFiles -eq 1/)
    expect(WINDOWS_TRASH).toMatch(/DriveType\]::Fixed/)
    expect(WINDOWS_TRASH).toMatch(/SendToRecycleBin/)
  })

  test('the Windows report is read per file, by index', () => {
    expect(parseTrashOutput('OK 0\r\nFAIL 1\r\nOK 2\r\n', ['a', 'b', 'c'])).toEqual({ moved: ['a', 'c'], refused: null })
    expect(parseTrashOutput('REFUSED the Recycle Bin is off for C:\r\n', ['a'])).toEqual({ moved: [], refused: 'the Recycle Bin is off for C:' })
  })

  test('macOS gives every trashed file a name of its own and never replaces one', () => {
    const session = unixTrashCommand('mac', '/Users/a/.claude/super-suite/sessions/abc.json', 5)
    const registry = unixTrashCommand('mac', '/Users/a/.claude/super-suite/registry/abc.json', 5)
    expect(session.slice(0, 2)).toEqual(['mv', '-n'])
    expect(session[3]).toBe('/Users/a/.Trash/super-suite-sessions-5-abc.json')
    expect(registry[3]).toBe('/Users/a/.Trash/super-suite-registry-5-abc.json')
    expect(unixTrashCommand('linux', '/home/a/x.json', 5)).toEqual(['gio', 'trash', '/home/a/x.json'])
  })

  test('a file the trash command leaves in place is reported as kept, not moved', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    seed(w)
    // gio answers 0 for every file but moves only the session snapshot.
    w.processAnswer = argv => {
      if (argv[0] === 'gio' && String(argv[2]).includes('/sessions/')) w.files.delete(String(argv[2]))
      return argv[0] === 'gio' ? { exitCode: 0, stdout: '', stderr: '' } : { exitCode: 1, stdout: '', stderr: '' }
    }
    const out = (await $.command.run(cmd('suite', 'cleanup'))).text ?? ''
    expect(out).toMatch(/Moved 1 files older than 30 days to the trash \(1 session\)\. Could not move 2 old files to the trash; they were kept\./)
  })

  test('/suite cleanup moves old sessions, registry files and handoffs to the trash, keeping what is in use', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    seed(w)
    w.processAnswer = trashWorks(w)
    const out = (await $.command.run(cmd('suite', 'cleanup'))).text ?? ''
    expect(trashed(w).sort()).toEqual(
      [`${DATA}/sessions/old-session.json`, `${DATA}/registry/old-other.json`, `${DATA}/handoffs/app-1234/handoff-20260901-000000.md`].sort(),
    )
    expect(out).toMatch(/Moved 3 files older than 30 days to the trash \(1 session, 1 registry, 1 handoff\)/)
  })

  test('runs by itself shortly after a session starts, at most once a day', async ($, on) => {
    const w = world(on)
    seed(w)
    w.processAnswer = trashWorks(w)
    await startSession($, w)
    expect(trashed(w)).toEqual([])
    await w.clock.advance(15_000)
    expect(trashed(w)).toHaveLength(3)
    w.files.set(`${DATA}/sessions/another-old.json`, { text: '{}', mtimeMs: w.clock.now() - 40 * DAY })
    await startSession($, w)
    await w.clock.advance(15_000)
    expect(trashed(w)).toHaveLength(3)
  })

  test('a failed move keeps the files and says so', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    seed(w)
    const out = (await $.command.run(cmd('suite', 'cleanup'))).text ?? ''
    expect(out).toMatch(/Could not move 3 old files to the trash; they were kept/)
  })

  test('0 days keeps everything', { options: { dataRetentionDays: 0 } }, async ($, on) => {
    const w = world(on)
    await startSession($, w)
    seed(w)
    const out = (await $.command.run(cmd('suite', 'cleanup'))).text ?? ''
    expect(out).toMatch(/Data cleanup is off/)
    expect(w.processes.filter(p => p.argv[0] === 'gio')).toEqual([])
  })
})
