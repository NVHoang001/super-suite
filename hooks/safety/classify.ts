/**
 * Blast Radius's classifier: which shell commands and file writes are high risk,
 * and why. Pure: no `$`, so every rule is covered by unit tests.
 */

export type RiskKind =
  | 'recursive-delete'
  | 'bulk-delete'
  | 'force-push'
  | 'git-destructive'
  | 'disk'
  | 'remote-exec'
  | 'permissions'
  | 'database'
  | 'important-overwrite'
  | 'bulk-overwrite'
  | 'system'

export type Risk = {
  kind: RiskKind
  title: string
  consequences: string
  /** The paths, refs or objects the operation reaches, as the command names them. */
  targets: string[]
  /** The part of the command the rule matched. */
  segment: string
  /** What the operation leaves behind, where the kind's own wording does not fit (the question's before → after). */
  after?: string
}

/** Why the question is asked, in one short sentence each. */
const CONSEQUENCES: Record<RiskKind, string> = {
  'recursive-delete': 'Deleted this way, files skip the recycle bin and cannot be restored.',
  'bulk-delete': 'Every match goes at once, and the pattern may catch more than intended.',
  'force-push': 'Commits that exist only on the remote are lost for everyone.',
  'git-destructive': 'Git cannot bring this work back.',
  disk: 'Data on that device is destroyed.',
  'remote-exec': 'Nobody has reviewed what it will do.',
  permissions: 'This can break the project or expose private files.',
  database: 'The data is gone unless there is a backup.',
  'important-overwrite': 'Anything in it that the new content lacks is lost.',
  'bulk-overwrite': 'Many files change in one go.',
  system: 'Unsaved work anywhere on the machine may be lost.',
}

const risk = (kind: RiskKind, title: string, targets: string[], segment: string): Risk => ({
  kind,
  title,
  consequences: CONSEQUENCES[kind],
  targets,
  segment,
})

/**
 * Files whose wholesale replacement deserves a confirmation: secrets,
 * manifests and lockfiles, CI and container definitions, Claude settings, git internals.
 */
const IMPORTANT = [
  /(^|\/)\.env(\.[^/]*)?$/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i,
  /(^|\/)(cargo\.(toml|lock)|go\.(mod|sum)|pyproject\.toml|poetry\.lock|pipfile(\.lock)?|requirements[^/]*\.txt|uv\.lock)$/i,
  /(^|\/)(gemfile(\.lock)?|composer\.(json|lock)|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?)$/i,
  /(^|\/)[^/]*\.(csproj|sln|fsproj|vbproj)$/i,
  /(^|\/)(dockerfile|docker-compose[^/]*\.ya?ml|compose\.ya?ml|makefile)$/i,
  /(^|\/)\.github\/workflows\//i,
  /(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|jenkinsfile|\.circleci\/config\.yml)$/i,
  /(^|\/)(tsconfig[^/]*\.json|\.npmrc|\.pypirc|\.netrc)$/i,
  /(^|\/)\.claude\/settings(\.local)?\.json$/i,
  /(^|\/)(claude|agents)\.md$/i,
  /(^|\/)(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /(^|\/)(\.gitignore|\.gitattributes)$/i,
]

export function isImportantFile(path: string): boolean {
  const normal = path.replace(/\\/g, '/').replace(/^["']|["']$/g, '')
  return IMPORTANT.some(re => re.test(normal))
}

/** Splits a command line into the simple commands it runs, outside quotes. */
export function splitSegments(command: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] as string
    if (quote !== null) {
      current += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    const two = command.slice(i, i + 2)
    if (two === '&&' || two === '||') {
      segments.push(current)
      current = ''
      i += 1
      continue
    }
    if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && command[i + 1] !== '>' && command[i - 1] !== '>')) {
      segments.push(current)
      current = ''
      continue
    }
    current += ch
  }
  segments.push(current)
  return segments.map(s => s.trim()).filter(s => s !== '')
}

/** Splits one simple command into words, quotes removed. */
export function tokenize(segment: string): string[] {
  const words: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(segment)) !== null) words.push(m[1] ?? m[2] ?? m[3] ?? '')
  return words
}

const WRAPPERS = new Set(['sudo', 'command', 'builtin', 'exec', 'nohup', 'time', 'doas', 'env'])

/** Drops wrappers and leading `VAR=value` assignments: what actually runs. */
function stripWrappers(words: string[]): string[] {
  let i = 0
  while (i < words.length) {
    const w = words[i] as string
    if (WRAPPERS.has(w.toLowerCase()) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) i += 1
    else if (w === '-u' && words[i - 1] === 'sudo') i += 2
    else break
  }
  return words.slice(i)
}

const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1
const bare = (w: string): string => w.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()
const hasGlob = (w: string): boolean => /[*?]/.test(w)

/** PowerShell switch matching: `-r`, `-Rec`, `-Recurse` all mean -Recurse. */
const psSwitch = (w: string, name: string): boolean => {
  const m = /^-([A-Za-z]+)(:.*)?$/.exec(w)
  return m !== null && name.toLowerCase().startsWith((m[1] as string).toLowerCase())
}

function gitRisks(words: string[], segment: string): Risk[] {
  let i = 1
  while (i < words.length) {
    const w = words[i] as string
    if (w === '-C' || w === '-c' || w === '--git-dir' || w === '--work-tree' || w === '--namespace') i += 2
    else if (w.startsWith('-')) i += 1
    else break
  }
  const sub = (words[i] ?? '').toLowerCase()
  const args = words.slice(i + 1)
  const flags = args.filter(isFlag)
  const positional = args.filter(a => !isFlag(a))

  switch (sub) {
    case 'push': {
      const isDelete = flags.some(f => f === '--delete' || f === '-d') || positional.some(p => p.startsWith(':'))
      const isForce =
        flags.some(f => f === '--force' || f === '--mirror' || f.startsWith('--force-with-lease') || f === '--force-if-includes' || /^-[a-zA-Z]*f/.test(f)) ||
        positional.some(p => p.startsWith('+'))
      if (isDelete) return [risk('force-push', 'git push deletes a remote branch or tag', positional, segment)]
      if (isForce) return [risk('force-push', 'git force-push rewrites remote history', positional, segment)]
      return []
    }
    case 'reset':
      return flags.includes('--hard') || flags.includes('--merge') || flags.includes('--keep')
        ? [risk('git-destructive', 'git reset --hard discards uncommitted changes', positional, segment)]
        : []
    case 'clean':
      return flags.some(f => /^-[a-zA-Z]*f/.test(f) || f === '--force')
        ? [risk('git-destructive', 'git clean deletes untracked files', positional.length ? positional : ['(working tree)'], segment)]
        : []
    case 'checkout': {
      const dashdash = args.indexOf('--')
      const paths = dashdash >= 0 ? args.slice(dashdash + 1) : positional.filter(p => p === '.' || hasGlob(p))
      const isForce = flags.some(f => f === '-f' || f === '--force')
      return paths.length > 0 || isForce
        ? [risk('git-destructive', 'git checkout overwrites uncommitted changes', paths.length ? paths : ['(working tree)'], segment)]
        : []
    }
    case 'restore': {
      const stagedOnly = flags.some(f => f === '--staged' || f === '-S') && !flags.some(f => f === '--worktree' || f === '-W')
      return !stagedOnly && positional.length > 0
        ? [risk('git-destructive', 'git restore discards uncommitted changes', positional, segment)]
        : []
    }
    case 'branch':
      return flags.some(f => f === '-D' || (f === '--delete' && flags.some(g => g === '--force' || g === '-f')))
        ? [risk('git-destructive', 'git branch -D deletes a branch even if unmerged', positional, segment)]
        : []
    case 'stash':
      return ['drop', 'clear'].includes((positional[0] ?? '').toLowerCase())
        ? [risk('git-destructive', `git stash ${positional[0]} discards stashed work`, positional.slice(1), segment)]
        : []
    case 'filter-branch':
    case 'filter-repo':
      return [risk('git-destructive', `git ${sub} rewrites the repository's history`, positional, segment)]
    case 'reflog':
      return (positional[0] ?? '') === 'expire' ? [risk('git-destructive', 'git reflog expire drops recovery points', [], segment)] : []
    case 'gc':
      return flags.some(f => f.startsWith('--prune=now')) ? [risk('git-destructive', 'git gc --prune=now removes unreachable commits', [], segment)] : []
    case 'update-ref':
      return flags.includes('-d') ? [risk('git-destructive', 'git update-ref -d deletes a ref', positional, segment)] : []
    default:
      return []
  }
}

function deleteRisks(words: string[], segment: string, isMulti: boolean): Risk[] {
  const cmd = bare(words[0] ?? '')
  const args = words.slice(1)
  const flags = args.filter(isFlag)
  const slashFlags = args.filter(a => /^\/[a-z]$/i.test(a)).map(a => a.toLowerCase())
  const targets = args.filter(a => !isFlag(a) && !/^\/[a-z]$/i.test(a))

  // POSIX rm (also the PowerShell alias, which takes -r / -Recurse).
  if (cmd === 'rm' || cmd === 'unlink') {
    const isRecursive = flags.some(f => /^-[a-zA-Z]*[rR]/.test(f) || f === '--recursive' || psSwitch(f, 'Recurse'))
    if (isRecursive) return [risk('recursive-delete', `Recursive delete: ${cmd} ${flags.join(' ')}`.trim(), targets, segment)]
    if (targets.some(hasGlob) || isMulti) return [risk('bulk-delete', 'Wildcard or multi-file delete', targets, segment)]
    return []
  }
  if (cmd === 'remove-item' || cmd === 'ri' || cmd === 'del' || cmd === 'erase' || cmd === 'rd' || cmd === 'rmdir') {
    const isRecursive = flags.some(f => psSwitch(f, 'Recurse')) || slashFlags.includes('/s')
    if (isRecursive) return [risk('recursive-delete', `Recursive delete: ${words[0]} ${[...flags, ...slashFlags].join(' ')}`.trim(), targets, segment)]
    if (targets.some(hasGlob) || isMulti) return [risk('bulk-delete', 'Wildcard or multi-file delete', targets, segment)]
    return []
  }
  if (cmd === 'find' && (args.includes('-delete') || args.some((a, i) => a === '-exec' && /^(rm|unlink)$/.test(bare(args[i + 1] ?? ''))))) {
    return [risk('recursive-delete', 'find deletes every match beneath its paths', targets.filter(t => !t.startsWith('{')).slice(0, 3), segment)]
  }
  return []
}

function overwriteRisks(words: string[], segment: string, isMulti: boolean): Risk[] {
  const cmd = bare(words[0] ?? '')
  const args = words.slice(1)
  const out: Risk[] = []

  // In-place editors over globs or a file list: many files rewritten at once.
  if ((cmd === 'sed' && args.some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) || (cmd === 'perl' && args.some(a => /^-[a-zA-Z]*i/.test(a)))) {
    const files = args.filter(a => !isFlag(a)).slice(1)
    if (isMulti || files.some(hasGlob) || files.length > 3) out.push(risk('bulk-overwrite', `${cmd} -i rewrites many files in place`, files, segment))
  }

  // cp / mv / Copy-Item / Move-Item / tee / Set-Content / Out-File onto an important file.
  const isCopy = ['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item', 'cpi', 'mi', 'xcopy', 'robocopy'].includes(cmd)
  const isWriter = ['tee', 'set-content', 'sc', 'out-file'].includes(cmd)
  if (isCopy) {
    const positional = args.filter(a => !isFlag(a) && !/^\/[a-z]+$/i.test(a))
    const dest = positional.at(-1)
    if (dest !== undefined && positional.length >= 2 && isImportantFile(dest)) {
      out.push(risk('important-overwrite', `${words[0]} replaces an important file`, [dest], segment))
    }
  }
  if (isWriter) {
    const isAppend = args.some(a => a === '-a' || a === '--append' || psSwitch(a, 'Append'))
    const named = args.filter(a => !isFlag(a))
    const pathArg = args.findIndex(a => psSwitch(a, 'Path') || psSwitch(a, 'FilePath'))
    const dests = pathArg >= 0 ? [args[pathArg + 1] ?? ''] : cmd === 'tee' ? named : named.slice(0, 1)
    const important = dests.filter(isImportantFile)
    if (!isAppend && important.length > 0) out.push(risk('important-overwrite', `${words[0]} replaces an important file`, important, segment))
  }

  // `> file` (not `>>`, not `2>`, not `>&`) onto an important file.
  const redirect = /(?:^|[^0-9&>])>(?!>|&)\s*("([^"]+)"|'([^']+)'|([^\s|&;<>]+))/g
  let m: RegExpExecArray | null
  while ((m = redirect.exec(segment)) !== null) {
    const target = m[2] ?? m[3] ?? m[4] ?? ''
    if (target !== '' && !/^\/dev\//.test(target) && target.toLowerCase() !== 'nul' && target !== '$null' && isImportantFile(target)) {
      out.push(risk('important-overwrite', 'Shell redirect replaces an important file', [target], segment))
    }
  }
  return out
}

function systemRisks(words: string[], segment: string): Risk[] {
  const cmd = bare(words[0] ?? '')
  const args = words.slice(1)
  if (cmd === 'dd' && args.some(a => a.startsWith('of='))) return [risk('disk', 'dd writes a device or file directly', args.filter(a => a.startsWith('of=')), segment)]
  if (/^mkfs(\.|$)/.test(cmd) || ['fdisk', 'sfdisk', 'parted', 'diskpart', 'format-volume', 'clear-disk', 'initialize-disk', 'wipefs'].includes(cmd)) {
    return [risk('disk', `${words[0]} changes disks or partitions`, args.filter(a => !isFlag(a)), segment)]
  }
  if (cmd === 'format' && args.some(a => /^[a-z]:$/i.test(a))) return [risk('disk', 'format erases a drive', args.filter(a => /^[a-z]:$/i.test(a)), segment)]
  if ((cmd === 'chmod' || cmd === 'chown' || cmd === 'chgrp') && args.some(a => /^-[a-zA-Z]*R/.test(a) || a === '--recursive')) {
    return [risk('permissions', `${cmd} -R changes a whole tree`, args.filter(a => !isFlag(a)).slice(1), segment)]
  }
  if (cmd === 'icacls' && args.some(a => /^\/t$/i.test(a)) && args.some(a => /^\/(grant|reset|setowner|remove)/i.test(a))) {
    return [risk('permissions', 'icacls /T changes permissions for a whole tree', args.slice(0, 1), segment)]
  }
  if (['shutdown', 'reboot', 'halt', 'poweroff', 'stop-computer', 'restart-computer'].includes(cmd)) {
    return [risk('system', `${words[0]} stops or restarts the machine`, [], segment)]
  }
  return []
}

/** The high-risk operations a shell command line performs, in order; empty when none. */
export function classifyShell(command: string): Risk[] {
  const risks: Risk[] = []
  const segments = splitSegments(command)

  for (const segment of segments) {
    let words = stripWrappers(tokenize(segment))
    let isMulti = false
    // `xargs <cmd>` runs <cmd> over a list: treat it as a multi-file operation.
    if (bare(words[0] ?? '') === 'xargs') {
      let i = 1
      while (i < words.length && isFlag(words[i] as string)) i += /^-[IinLPd]$/.test(words[i] as string) ? 2 : 1
      words = words.slice(i)
      isMulti = true
    }
    if (words.length === 0) continue
    const cmd = bare(words[0] as string)
    if (cmd === 'git') risks.push(...gitRisks(words, segment))
    risks.push(...deleteRisks(words, segment, isMulti), ...overwriteRisks(words, segment, isMulti), ...systemRisks(words, segment))
  }

  if (/\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|dash|ksh|python3?|node|perl|ruby|pwsh|powershell|iex|invoke-expression)\b/i.test(command) ||
      /\b(iex|invoke-expression)\b[\s\S]*\b(iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring)\b/i.test(command)) {
    risks.push(risk('remote-exec', 'Downloaded script piped straight into an interpreter', [], command))
  }
  if (/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i.test(command)) {
    risks.push(risk('database', 'SQL drops or empties data', [], command))
  }
  if (/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(command)) {
    risks.push(risk('system', 'Fork bomb', [], command))
  }
  return risks
}

/** A whole-file Write over an existing important file. */
export function classifyWrite(filePath: string, isExisting: boolean): Risk[] {
  return isExisting && isImportantFile(filePath)
    ? [risk('important-overwrite', 'Write replaces an important project file', [filePath], `Write ${filePath}`)]
    : []
}

export function bulkOverwriteRisk(files: readonly string[]): Risk {
  return risk('bulk-overwrite', `Overwriting ${files.length} existing files in one turn`, [...files], `Write × ${files.length}`)
}
