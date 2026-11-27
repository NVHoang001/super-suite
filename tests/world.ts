import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'

/**
 * The world beneath the plugin in a test: an in-memory filesystem, a session
 * (id, cwd, root, turns, messages), git and other processes, the model, the
 * question dialog, and the prompt box. Every call the suite makes on `$` is
 * answered here and recorded, so a test asserts what the suite asked for.
 */

export type FileEntry = { text: string; mtimeMs: number }

export type World = {
  files: Map<string, FileEntry>
  session: { id: string; cwd: string; root: string; turns: number; model: string }
  /** Labels the question dialog answers with, in order; 'dismiss' rejects. */
  answers: string[]
  questions: { question: string; options: string[] }[]
  toasts: string[]
  logs: string[]
  statuses: (string | undefined)[]
  submitted: string[]
  /** The context each submitted prompt carried beneath the plugin. */
  contexts: string[][]
  filled: string[]
  suggested: string[]
  opened: string[]
  commandsRegistered: string[]
  toolsRegistered: string[]
  appended: string[]
  configSet: { key: string; value: unknown }[]
  ranCommands: string[]
  processes: { argv: readonly string[]; cwd?: string }[]
  processAnswer: (argv: readonly string[]) => { exitCode: number; stdout: string; stderr: string }
  /** What the model answers; undefined: not answered (api-error). */
  forkReply: (prompt: string) => string | undefined
  completeReply: (prompt: string) => string | undefined
  forks: string[]
  /** When set, the next fork waits for it (once), so a test can act while a fork is in flight. */
  forkGate?: Promise<void>
  /** Files that exist but cannot be read (locked, no permission). */
  unreadable?: Set<string>
  completions: string[]
  permission: (tool: string, input: unknown) => 'allow' | 'ask' | 'deny'
  messages: { role: 'user' | 'assistant'; text: string; toolUses: { tool: string; input: Record<string, unknown> }[] }[]
  promptBox: string
  /** False on a surface with no prompt box (fill refused). */
  canFill: boolean
  usage: { percent: number | undefined; tokens: number | undefined; window: number }
  tools: string[]
  clock: ReturnType<typeof mock.clock>
  trace: string[]
  debug: string[]
}

export const HOME = '/home/dev'
export const DATA = `${HOME}/.claude/super-suite`

const parentOf = (path: string): string => path.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/'

/** The engine hands paths over in the host's spelling (`C:\work\app` on Windows): fold them to POSIX. */
const normalize = (raw: string, cwd: string): string => {
  const path = raw.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '')
  const abs = path.startsWith('/') ? path : `${cwd}/${path}`
  const out: string[] = []
  for (const part of abs.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

export function world(on: On, overrides: Partial<Pick<World, 'session'>> = {}, start = 1_800_000_000_000): World {
  const clock = mock.clock(on, { now: start })
  mock.store(on)
  mock.env(on, { HOME })
  const w: World = {
    files: new Map(),
    session: { id: 'session-a', cwd: '/work/app', root: '/work/app', turns: 0, model: 'claude-test', ...overrides.session },
    answers: [],
    questions: [],
    toasts: [],
    logs: [],
    statuses: [],
    submitted: [],
    contexts: [],
    filled: [],
    suggested: [],
    opened: [],
    commandsRegistered: [],
    toolsRegistered: [],
    appended: [],
    configSet: [],
    ranCommands: [],
    processes: [],
    processAnswer: () => ({ exitCode: 1, stdout: '', stderr: 'not a git repository' }),
    forkReply: () => undefined,
    completeReply: () => undefined,
    forks: [],
    completions: [],
    permission: () => 'allow',
    messages: [],
    promptBox: '',
    canFill: true,
    usage: { percent: 10, tokens: 20_000, window: 200_000 },
    tools: ['Bash', 'Read', 'Write', 'Edit'],
    clock,
    trace: [],
    debug: [],
  }
  const dirs = (): Set<string> => {
    const set = new Set<string>(['/', HOME, w.session.cwd, w.session.root])
    for (const path of w.files.keys()) for (let p = parentOf(path); p !== '/'; p = parentOf(p)) set.add(p)
    for (const d of extraDirs) set.add(d)
    return set
  }
  const extraDirs = new Set<string>(['/work/app', '/work/app-wt', '/work/app/build'])

  on('session.id', () => ({ value: w.session.id }))
  on('session.cwd', () => ({ value: w.session.cwd }))
  on('session.root', () => ({ value: w.session.root }))
  on('session.turns', () => ({ value: w.session.turns }))
  on('session.model', () => ({ value: w.session.model }))
  on('session.messages', () => ({ value: w.messages.map(m => ({ role: m.role, text: m.text, toolUses: m.toolUses })) as never }))
  on('session.usage', () => ({
    value: { startedAt: start, context: { percent: w.usage.percent, tokens: w.usage.tokens, window: w.usage.window }, rateLimits: [] },
  }))
  on('session.append', ($, e) => {
    const block = (e.message.content as readonly { type: string; text?: string }[])[0]
    w.appended.push(block?.text ?? '')
    return { message: e.message, uuid: `row-${w.appended.length}` } as never
  })

  on('fs.read', ($, e) => {
    if (w.unreadable?.has(normalize(e.path, w.session.cwd))) return { deny: `EBUSY: ${e.path}` }
    const file = w.files.get(normalize(e.path, w.session.cwd))
    return file === undefined ? { deny: `ENOENT: ${e.path}` } : { value: file.text }
  })
  on('fs.write', ($, e) => {
    w.files.set(normalize(e.path, w.session.cwd), { text: e.text, mtimeMs: w.clock.now() })
    return { value: undefined }
  })
  on('fs.exists', ($, e) => {
    w.trace.push(`exists ${e.path}`)
    const path = normalize(e.path, w.session.cwd)
    return { value: w.files.has(path) || dirs().has(path) }
  })
  on('fs.stat', ($, e) => {
    const path = normalize(e.path, w.session.cwd)
    const file = w.files.get(path)
    if (file !== undefined) return { value: { kind: 'file' as const, size: file.text.length, mtimeMs: file.mtimeMs, isLink: false, ...(e.resolve ? { realPath: path } : {}) } }
    if (dirs().has(path)) return { value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false, ...(e.resolve ? { realPath: path } : {}) } }
    return { deny: `ENOENT: ${e.path}` }
  })
  on('fs.list', ($, e) => {
    const dir = normalize(e.path, w.session.cwd)
    const entries = [...w.files.entries()]
      .filter(([path]) => parentOf(path) === dir)
      .map(([path, f]) => ({ name: path.slice(dir.length + 1), kind: 'file' as const, size: f.text.length, mtimeMs: f.mtimeMs, isLink: false }))
    const subdirs = [...dirs()].filter(d => d !== dir && parentOf(d) === dir).map(d => ({ name: d.slice(dir.length + 1), kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false }))
    if (entries.length + subdirs.length === 0 && !dirs().has(dir)) return { deny: `ENOENT: ${e.path}` }
    return { value: [...subdirs, ...entries] }
  })
  on('fs.ancestors', () => ({ value: [{ dir: '/work/app', name: 'CLAUDE.md', content: 'Use pnpm. Tests: pnpm test.', parts: [] }] }))

  on('process.run', ($, e) => {
    w.processes.push({ argv: e.argv, cwd: e.init?.cwd })
    return { value: { ...w.processAnswer(e.argv), isStdoutTruncated: false, isStderrTruncated: false } }
  })

  on('model.fork', async ($, e) => {
    w.forks.push(e.prompt)
    const gate = w.forkGate
    w.forkGate = undefined
    if (gate !== undefined) await gate
    const text = w.forkReply(e.prompt)
    const usage = { input_tokens: 10, output_tokens: 50, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 }
    return text === undefined
      ? { value: { isAnswered: false as const, reason: 'api-error' as const, status: 529, error: 'overloaded_error' as never, usage } }
      : { value: { isAnswered: true as const, text, usage } }
  })
  on('model.complete', ($, e) => {
    w.completions.push(e.prompt)
    const text = w.completeReply(e.prompt)
    const usage = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    return text === undefined
      ? { value: { isAnswered: false as const, reason: 'api-error' as const, status: 529, error: 'overloaded_error' as never, usage } }
      : { value: { isAnswered: true as const, text, usage } }
  })

  on('tool.call', { tool: 'AskUserQuestion' }, ($, e) => {
    const q = e.questions[0]
    w.questions.push({ question: q?.question ?? '', options: (q?.options ?? []).map(o => o.label) })
    const answer = w.answers.shift() ?? 'dismiss'
    if (answer === 'dismiss') return { deny: 'The user dismissed the question.' }
    return { result: { questions: e.questions, answers: { [q?.question ?? '']: answer } } as never }
  })
  on('tool.check', ($, e) => {
    w.trace.push(`check ${e.tool}`)
    return { decision: w.permission(e.tool, e.input) }
  })
  on('tool.list', () => ({ value: w.tools.map(name => ({ name, description: name, mcp: name.startsWith('mcp__') })) as never }))
  on('tool.register', ($, e) => {
    w.toolsRegistered.push(e.name)
    return { value: { tool: `mcp__super-suite__${e.name}` } }
  })
  on('command.register', ($, e) => {
    w.commandsRegistered.push(e.name)
    return { value: { command: e.name } }
  })
  on('command.list', () => ({ value: [{ name: 'tdd', description: 'Test-driven development', source: 'plugin' as const }] as never }))
  on('command.run', { command: 'clear' }, () => {
    w.ranCommands.push('clear')
    return { text: '' }
  })
  // The real engine lists no /config row for a plugin installed from a marketplace
  // (measured 2026-11-20: $.config.list() had 43 rows, none of super-suite's), so a
  // $.config.set on a plugin key is refused there; the world answers the same.
  on('config.set', ($, e) => {
    w.configSet.push({ key: e.key, value: e.value })
    return { deny: `no config row ${e.key}` }
  })

  on('ui.toast', ($, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', ($, e) => {
    if (e.to !== 'debug') w.logs.push(e.text)
    else w.debug.push(e.text)
    return { value: undefined }
  })
  on('ui.status', ($, e) => {
    w.statuses.push(e.text)
    return { value: undefined }
  })
  on('ui.open', ($, e) => {
    w.opened.push(e.id)
    return { value: { isPlaced: true as const } as never }
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('prompt.read', () => ({ value: { text: w.promptBox, cursor: w.promptBox.length } }))
  on('prompt.fill', ($, e) => {
    if (!w.canFill) return { isFilled: false, refusal: 'no_composer' as const }
    w.filled.push(e.text)
    w.promptBox = e.text
    return { isFilled: true }
  })
  on('prompt.suggest', ($, e) => {
    w.suggested.push(e.text)
    return { isShown: true }
  })
  on('prompt.submit', ($, e) => {
    w.submitted.push(e.text)
    w.contexts.push([...(e.context ?? [])])
    return { text: e.text }
  })
  on('audio.play', () => ({ value: undefined }))
  // The engine's own drawing where the suite passes (`next(e)`): an empty box.
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  // The desktop app's plan tool, beneath the plugin.
  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'Plan shown.' }))
  // The engine's own answers for the lifecycle events the suite hooks.
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer, ...(e.usage ? { usage: e.usage } : {}) }))
  on('session.measure', ($, e) => ({ changed: [...e.changed] }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
  return w
}

/** The tool beneath the plugin: Bash, Write, Edit, Read answered as a session would. */
export function tools(on: On, w: World): { ran: string[] } {
  const ran: string[] = []
  on('tool.call', { tool: 'Bash' }, ($, e) => {
    ran.push(`Bash ${e.command}`)
    const failed = /\bfail\b/.test(e.command)
    return failed
      ? { isError: true as const, result: 'exit 1', text: 'exit 1' }
      : { result: { stdout: 'ok', stderr: '', interrupted: false } as never }
  })
  on('tool.call', { tool: 'Write' }, ($, e) => {
    ran.push(`Write ${e.file_path}`)
    w.files.set(e.file_path, { text: e.content, mtimeMs: w.clock.now() })
    return { result: { type: 'update', filePath: e.file_path, content: e.content } as never }
  })
  on('tool.call', { tool: 'Edit' }, ($, e) => {
    ran.push(`Edit ${e.file_path}`)
    const old = w.files.get(e.file_path)?.text ?? ''
    w.files.set(e.file_path, { text: old.replace(e.old_string, e.new_string), mtimeMs: w.clock.now() })
    return { result: { filePath: e.file_path } as never }
  })
  on('tool.call', { tool: 'Read' }, ($, e) => {
    ran.push(`Read ${e.file_path}`)
    return { result: { type: 'text', file: { filePath: e.file_path, content: w.files.get(e.file_path)?.text ?? '' } } as never }
  })
  return { ran }
}

/** Starts the session as the engine does: the suite registers and restores there. */
export async function startSession($: { session: { start: (e: never) => Promise<unknown> } }, w: World): Promise<void> {
  await $.session.start({ cwd: w.session.cwd, surface: 'desktop', isInteractive: true } as never)
}

/** A user prompt typed in the composer, as the engine raises it. */
export const typed = (text: string) => ({ text, wait: false, origin: { kind: 'composer' as const } }) as never

/** One main-loop turn's end, as the engine raises it. */
export const turnEnd = (answer: string, usage = { input_tokens: 200, output_tokens: 300, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 1_000 }) =>
  ({ answer, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer', usage: { ...usage, model: 'claude-test' } }) as never

/** A slash command the person typed, as the engine raises it. */
export const cmd = (command: string, args = '') =>
  ({ command, args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } }) as never
