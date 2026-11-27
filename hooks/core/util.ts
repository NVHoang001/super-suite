/** Pure helpers shared by every engine. No `$` here, so each is unit-testable. */

export const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export const unique = <T>(items: readonly T[]): T[] => [...new Set(items)]

/**
 * Whether a prompt is something a person typed: not empty, and not a block the
 * host injects as a user row (`<command-name>`, `<local-command-caveat>`,
 * `<browser_instruction>`, `<system-reminder>`…).
 */
export const isTypedPrompt = (text: string): boolean => {
  const t = text.trim()
  return t !== '' && !/^<[A-Za-z][\w-]*[\s>]/.test(t)
}

/** `54m`, `3m 05s`, `40s`: a duration for the compact band. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s >= 3600) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
  if (s >= 600) return `${Math.floor(s / 60)}m`
  if (s >= 60) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
  return `${s}s`
}

/** `2026-10-19 14:03:22` in UTC, for file names and headers. */
export function stamp(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
}

export function fileStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
}

/**
 * The first JSON object in a model reply: inside a ```json fence if there is
 * one, else the outermost braces. Undefined when nothing parses.
 */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const candidates = fenced?.[1] !== undefined ? [fenced[1], text] : [text]
  for (const candidate of candidates) {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start < 0 || end <= start) continue
    try {
      return JSON.parse(candidate.slice(start, end + 1))
    } catch {
      // try the next candidate
    }
  }
  return undefined
}

export const asStrings = (value: unknown, max = 12): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map(v => v.trim()).slice(0, max)
    : []

export const asString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value.trim() : fallback

export async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export const isWindowsPath = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')

/** The form two spellings of one file share: forward slashes, and lower case on Windows. */
export function pathKey(path: string): string {
  const slashed = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return isWindowsPath(path) ? slashed.toLowerCase() : slashed
}

export const baseName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path

export function joinPath(dir: string, ...parts: string[]): string {
  const sep = isWindowsPath(dir) ? '\\' : '/'
  return [dir.replace(/[\\/]+$/, ''), ...parts.map(p => p.replace(/^[\\/]+|[\\/]+$/g, ''))].join(sep)
}

/** A file-name-safe slug for a project directory, unique by a hash suffix. */
export async function projectSlug(root: string): Promise<string> {
  const name = baseName(root).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'project'
  return `${name}-${(await sha256(pathKey(root))).slice(0, 8)}`
}
