import type { EngineInterface } from 'claude-code'

import { joinPath, pathKey } from './util'

/**
 * The suite's own data folder, beside the user's Claude Code configuration:
 * `<config dir>/super-suite`. User-level, never inside a project.
 */
export async function dataDir($: EngineInterface): Promise<string> {
  const configured = await $.env.get('CLAUDE_CONFIG_DIR')
  if (configured !== undefined && configured !== '') return joinPath(configured, 'super-suite')
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (home === undefined || home === '') throw new Error('no home directory in the environment')
  return joinPath(home, '.claude', 'super-suite')
}

/**
 * Where a path a tool names lands: every link and `..` resolved. For a file not
 * there yet, its folder resolved plus its name. Undefined when it cannot be placed.
 */
export async function canonicalPath($: EngineInterface, path: string): Promise<string | undefined> {
  const own = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
  if (own?.realPath !== undefined) return own.realPath
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (cut < 0) {
    const cwd = await $.session.cwd()
    const dir = await $.fs.stat(cwd, { resolve: true }).catch(() => undefined)
    return dir?.realPath === undefined ? undefined : joinPath(dir.realPath, path)
  }
  const folder = path.slice(0, cut + 1)
  const name = path.slice(cut + 1)
  if (name === '' || name === '.' || name === '..') return undefined
  const dir = await $.fs.stat(folder, { resolve: true }).catch(() => undefined)
  return dir?.realPath === undefined ? undefined : joinPath(dir.realPath, name)
}

export { pathKey }
