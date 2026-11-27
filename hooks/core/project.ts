import { atom, update } from 'claude-code'
import type { EngineInterface, PluginOptions } from 'claude-code'

import { applyOverrides, cleanOverrides, cleanSettings, readConfig } from './config'
import type { OptionValue, SuiteConfig } from './config'
import { dataDir } from './paths'
import { joinPath, projectSlug } from './util'
import type { SuperSuiteFeatureKey, SuperSuiteOverrides } from '../../types'

/**
 * The suite's own settings, in two layers over the manifest's userConfig values:
 * all projects in `<data>/settings.json`, and one project's feature switches in
 * `<data>/projects/<project>.json`, which win. The engine lists no /config row
 * for a plugin installed from a marketplace, so `$.config.set` on its keys is
 * refused (measured 2026-11-20); the suite keeps them itself and applies a
 * change to the live config at once.
 */

const overridesState = atom({ plugin: 'super-suite', key: 'projectOverrides' } as const, {} as SuperSuiteOverrides)

// What this load was given and the object every engine reads; a settings change
// rewrites the latter in place, so each holder sees it on its next read.
let live: { options: PluginOptions; base: SuiteConfig; config: SuiteConfig } | null = null

export function bindConfig(options: PluginOptions, config: SuiteConfig): void {
  live = { options, base: readConfig(options), config }
}

async function settingsPath($: EngineInterface): Promise<string> {
  return joinPath(await dataDir($), 'settings.json')
}

async function overridesPath($: EngineInterface): Promise<string> {
  return joinPath(await dataDir($), 'projects', `${await projectSlug(await $.session.root())}.json`)
}

type Read = { value: unknown } | { problem: string }

/** A settings file's content: a missing file is empty; one that exists but cannot be read or parsed is a problem. */
async function readFile($: EngineInterface, path: string): Promise<Read> {
  const text = await $.fs.read(path).catch(() => undefined)
  if (text === undefined) return (await $.fs.exists(path).catch(() => true)) ? { problem: `${path} could not be read` } : { value: {} }
  try {
    return { value: JSON.parse(text) as unknown }
  } catch {
    return { problem: `${path} is not valid JSON; fix or remove it` }
  }
}

// The last content read from each file. A file locked for a moment (antivirus, a
// sync tool) keeps it, so a layer that turns Safety on is not dropped meanwhile.
const lastRead = new Map<string, unknown>()

/** For reading: a file with a problem keeps its last good content; never read, it is an empty layer. */
async function readJson($: EngineInterface, path: string): Promise<unknown> {
  const read = await readFile($, path)
  if ('value' in read) {
    lastRead.set(path, read.value)
    return read.value
  }
  return lastRead.get(path) ?? {}
}

/** For a change: a file with a problem is kept, never overwritten. */
async function readForChange($: EngineInterface, path: string): Promise<unknown> {
  const read = await readFile($, path)
  if ('problem' in read) throw new Error(read.problem)
  return read.value
}

/**
 * Reads both layers and applies them to the live config; returns this project's
 * switches. A missing file is an empty layer; one that cannot be read or parsed
 * keeps what was last read from it in this load.
 * Read again before each risky tool call and each prompt, so a change made in
 * another session takes effect here too.
 */
export async function loadProject($: EngineInterface): Promise<SuperSuiteOverrides> {
  const settings = cleanSettings(await readJson($, await settingsPath($)))
  const overrides = cleanOverrides(await readJson($, await overridesPath($)))
  if (live !== null) {
    live.base = readConfig({ ...(live.options as Record<string, unknown>), ...settings } as PluginOptions)
    Object.assign(live.config, applyOverrides(live.base, overrides))
  }
  // Written only on a change, so the re-read before each tool call redraws nothing.
  await update($, overridesState, old => (JSON.stringify(old) === JSON.stringify(overrides) ? old : overrides))
  return overrides
}

/** Writes checked all-projects values, then applies them. */
export async function setSettings($: EngineInterface, values: Readonly<Record<string, OptionValue>>): Promise<void> {
  const path = await settingsPath($)
  const settings = { ...cleanSettings(await readForChange($, path)), ...values }
  await $.fs.write(path, JSON.stringify(settings))
  await loadProject($)
}

/** Sets (true/false) or clears (undefined) this project's switch for each key, then applies them. */
export async function setProject($: EngineInterface, keys: readonly SuperSuiteFeatureKey[], on: boolean | undefined): Promise<SuperSuiteOverrides> {
  const path = await overridesPath($)
  const overrides = cleanOverrides(await readForChange($, path))
  for (const key of keys) {
    if (on === undefined) delete overrides[key]
    else overrides[key] = on
  }
  await $.fs.write(path, JSON.stringify(overrides))
  return loadProject($)
}

/** The all-projects config behind the live one, for messages and the Settings view. */
export function baseConfig(): SuiteConfig | null {
  return live?.base ?? null
}
