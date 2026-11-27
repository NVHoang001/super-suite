import type { EngineInterface } from 'claude-code'

import { dataDir } from '../core/paths'
import { baseName, clip, isWindowsPath, joinPath, oneLine } from '../core/util'

/**
 * Data cleanup: the suite's own files that only grow (session snapshots, the
 * Collision Guard registry, old handoffs) go to the system trash once they are
 * older than the retention. What is in use stays: this session's files, each
 * project's latest and armed handoff, and the project switches. Nothing is
 * deleted for good: where the trash would not keep a file (a Recycle Bin turned
 * off, a network drive, a file too big for it), the file is kept.
 */

export const DAY_MS = 24 * 60 * 60_000
const CHUNK = 40

type Entry = { path: string; mtimeMs: number }
type Kind = 'session' | 'registry' | 'handoff'
export type Platform = 'windows' | 'mac' | 'linux'

/** The files last changed before `cutoff`, leaving out the ones to keep. */
export function pickOld(entries: readonly Entry[], cutoff: number, keep: ReadonlySet<string>): string[] {
  return entries.filter(e => e.mtimeMs < cutoff && !keep.has(e.path)).map(e => e.path)
}

export function platformOf(path: string): Platform {
  return isWindowsPath(path) ? 'windows' : /^\/Users\/[^/]+\//.test(path) ? 'mac' : 'linux'
}

/**
 * The Windows mover. It reads the paths from SUPER_SUITE_TRASH (one per line, so
 * no path is ever parsed as script) and refuses the whole batch unless the
 * Recycle Bin will keep the files: a local fixed drive, the bin not set to
 * delete at once, no NoRecycleFiles policy. Known limit: the checks read the
 * path as written, so a junction or SUBST drive under the data folder that
 * leads to a drive whose bin is off is not seen. Each file is checked to be free first, so no shell dialog
 * appears, then moved; one line per file, by its index (no file name passes
 * through the console's code page), says what happened.
 */
export const WINDOWS_TRASH = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  '$paths = @($env:SUPER_SUITE_TRASH -split "`n" | Where-Object { $_ -ne "" })',
  'if ($paths.Count -eq 0) { exit 0 }',
  '$root = [System.IO.Path]::GetPathRoot($paths[0])',
  "if ($root -notmatch '^[A-Za-z]:\\\\$') { Write-Output \"REFUSED not a local drive: $root\"; exit 3 }",
  'if ((New-Object System.IO.DriveInfo($root)).DriveType -ne [System.IO.DriveType]::Fixed) { Write-Output "REFUSED not a fixed drive: $root"; exit 3 }',
  "$bin = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket'",
  "$letter = $root.Substring(0, 2)",
  '$volume = Get-CimInstance Win32_Volume | Where-Object { $_.DriveLetter -eq $letter } | Select-Object -First 1',
  "$guid = if ($volume) { ([regex]'\\{[0-9a-fA-F-]+\\}').Match($volume.DeviceID).Value } else { '' }",
  '$settings = if ($guid -ne "" -and (Test-Path "$bin\\Volume\\$guid")) { Get-ItemProperty "$bin\\Volume\\$guid" } elseif (Test-Path $bin) { Get-ItemProperty $bin } else { $null }',
  'if ($settings -and $settings.NukeOnDelete -eq 1) { Write-Output "REFUSED the Recycle Bin is off for $letter"; exit 3 }',
  "$policies = @('HKCU:', 'HKLM:') | ForEach-Object { Get-ItemProperty \"$_\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer\" -ErrorAction SilentlyContinue }",
  'if ($policies | Where-Object { $_.NoRecycleFiles -eq 1 }) { Write-Output "REFUSED a policy turns the Recycle Bin off"; exit 3 }',
  '$limit = if ($settings -and $settings.MaxCapacity) { [int64]$settings.MaxCapacity * 1MB } else { [int64]::MaxValue }',
  'for ($i = 0; $i -lt $paths.Count; $i++) {',
  '  $p = $paths[$i]',
  '  try {',
  '    $item = Get-Item -LiteralPath $p',
  '    if ($item.Length -ge $limit) { Write-Output "FAIL $i"; continue }',
  "    $stream = [System.IO.File]::Open($p, 'Open', 'ReadWrite', 'None'); $stream.Close()",
  "    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
  '    if (Test-Path -LiteralPath $p) { Write-Output "FAIL $i" } else { Write-Output "OK $i" }',
  '  } catch { Write-Output "FAIL $i" }',
  '}',
].join('\n')

export function windowsTrashCommand(paths: readonly string[]): { argv: string[]; env: Record<string, string> } {
  return { argv: ['powershell', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_TRASH], env: { SUPER_SUITE_TRASH: paths.join('\n') } }
}

/** What the Windows mover reported for a batch: the paths it moved, and a refusal of the whole batch, if any. */
export function parseTrashOutput(stdout: string, paths: readonly string[]): { moved: string[]; refused: string | null } {
  const lines = stdout.split(/\r?\n/).map(l => l.trim())
  const refused = lines.find(l => l.startsWith('REFUSED '))
  const moved = lines.flatMap(l => /^OK (\d+)$/.exec(l)?.[1] ?? []).flatMap(i => paths[Number(i)] ?? [])
  return { moved, refused: refused === undefined ? null : refused.slice(8) }
}

/**
 * The macOS or Linux command for one file. On macOS the file gets a name of its
 * own in ~/.Trash (`mv -n` never replaces one), since `sessions/<id>.json` and
 * `registry/<id>.json` share a name; Linux's `gio trash` names them itself.
 */
export function unixTrashCommand(platform: 'mac' | 'linux', path: string, now: number): string[] {
  if (platform === 'linux') return ['gio', 'trash', path]
  const home = /^\/Users\/[^/]+/.exec(path)?.[0] ?? '/Users'
  const parent = baseName(path.slice(0, path.length - baseName(path).length))
  return ['mv', '-n', path, `${home}/.Trash/super-suite-${parent}-${now}-${baseName(path)}`]
}

const failure = (error: unknown) => ({ exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) })

/** Moves files to the trash; returns the ones that left their folder, and why a batch was refused. */
async function moveToTrash($: EngineInterface, paths: readonly string[], now: number): Promise<{ moved: Set<string>; refused: string | null }> {
  const moved = new Set<string>()
  const platform = platformOf(paths[0] ?? '')
  if (platform === 'windows') {
    for (let i = 0; i < paths.length; i += CHUNK) {
      const chunk = paths.slice(i, i + CHUNK)
      const { argv, env } = windowsTrashCommand(chunk)
      const ran = await $.process.run(argv, { env, timeoutMs: 60_000 }).catch(failure)
      const out = parseTrashOutput(ran.stdout, chunk)
      for (const p of out.moved) moved.add(p)
      if (out.refused !== null) return { moved, refused: out.refused }
      if (ran.exitCode !== 0 && out.moved.length === 0) return { moved, refused: clip(oneLine(ran.stderr), 200) || `exit code ${ran.exitCode}` }
    }
    return { moved, refused: null }
  }
  for (const path of paths) {
    const ran = await $.process.run(unixTrashCommand(platform, path, now), { timeoutMs: 30_000 }).catch(failure)
    if (ran.exitCode === 0 && !(await $.fs.exists(path).catch(() => true))) moved.add(path)
  }
  return { moved, refused: null }
}

async function entries($: EngineInterface, dir: string, match: RegExp): Promise<Entry[]> {
  const listed = await $.fs.list(dir).catch(() => [])
  return listed.filter(e => e.kind === 'file' && match.test(e.name)).map(e => ({ path: joinPath(dir, e.name), mtimeMs: e.mtimeMs }))
}

/** The files cleanup would move now, by kind. */
async function plan($: EngineInterface, cutoff: number): Promise<{ path: string; kind: Kind }[]> {
  const data = await dataDir($)
  const sessionId = await $.session.id()
  const own = new Set([joinPath(data, 'sessions', `${sessionId}.json`), joinPath(data, 'registry', `${sessionId}.json`)])
  const found: { path: string; kind: Kind }[] = []
  for (const kind of ['session', 'registry'] as const) {
    const dir = joinPath(data, kind === 'session' ? 'sessions' : 'registry')
    for (const path of pickOld(await entries($, dir, /\.json$/), cutoff, own)) found.push({ path, kind })
  }
  const handoffs = joinPath(data, 'handoffs')
  for (const project of (await $.fs.list(handoffs).catch(() => [])).filter(e => e.kind === 'dir')) {
    const dir = joinPath(handoffs, project.name)
    const keep = new Set<string>()
    const armed = await $.fs.read(joinPath(dir, 'armed.json')).catch(() => undefined)
    try {
      const path = armed === undefined ? undefined : (JSON.parse(armed) as { path?: unknown }).path
      if (typeof path === 'string') keep.add(path)
    } catch {
      // an unreadable armed.json keeps nothing extra
    }
    for (const path of pickOld(await entries($, dir, /^handoff-.*\.md$/), cutoff, keep)) found.push({ path, kind: 'handoff' })
  }
  return found
}

const counted = (n: number, word: string): string => `${n} ${word}${n === 1 || word === 'registry' ? '' : 's'}`

/** Moves the suite's files older than `retentionDays` to the trash and says what happened. */
export async function cleanup($: EngineInterface, retentionDays: number): Promise<string> {
  if (retentionDays <= 0) return 'Data cleanup is off (keep data: 0 days). Turn it on with /suite config set dataRetentionDays 30.'
  const now = await $.clock.now()
  const found = await plan($, now - retentionDays * DAY_MS)
  if (found.length === 0) return `Nothing older than ${retentionDays} days to clean up.`
  const result = await moveToTrash($, found.map(f => f.path), now)
  const moved = found.filter(f => result.moved.has(f.path))
  const failed = found.length - moved.length
  const kinds = (['session', 'registry', 'handoff'] as const)
    .map(kind => [kind, moved.filter(f => f.kind === kind).length] as const)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => counted(n, kind))
  return [
    moved.length ? `Moved ${moved.length} files older than ${retentionDays} days to the trash (${kinds.join(', ')}).` : '',
    failed ? `Could not move ${failed} old files to the trash; they were kept${result.refused ? ` (${result.refused})` : ''}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** Cleans up at most once a day, a little after a session starts, never in its way. */
export function scheduleCleanup($: EngineInterface, retentionDays: number): void {
  if (retentionDays <= 0) return
  $.clock.after(10_000, async () => {
    try {
      const now = await $.clock.now()
      const last = await $.store.get('lastCleanupAt')
      if (typeof last === 'number' && now - last < DAY_MS) return
      await $.store.set('lastCleanupAt', now)
      $.ui.log(`super-suite: ${await cleanup($, retentionDays)}`, { to: 'debug' })
    } catch (error) {
      $.ui.log(`super-suite: cleanup: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
    }
  })
}
