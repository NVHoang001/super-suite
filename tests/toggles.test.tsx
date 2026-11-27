import { describe, expect, test } from 'claude-code/testing'

import { applyOverrides, DEFAULTS, FEATURES, findFeature, suggestFeatures } from '../hooks/core/config'
import { projectSlug } from '../hooks/core/util'
import { cmd, DATA, startSession, tools, world } from './world'
import type { World } from './world'

const PANE = (bodyColumns: number) => ({
  component: 'Pane' as const,
  requestId: 'super-suite',
  props: { title: 'Super Suite', isFocused: true, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 60 }, view: {} },
})

const BAND = {
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
}

/** The suite's own all-projects settings file, parsed. */
function settingsFile(w: World): Record<string, unknown> | undefined {
  const file = w.files.get(`${DATA}/settings.json`)
  return file === undefined ? undefined : (JSON.parse(file.text) as Record<string, unknown>)
}

/** The project override file the suite keeps for /work/app, parsed. */
function projectFile(w: World): Record<string, unknown> | undefined {
  const found = [...w.files.entries()].find(([path]) => path.startsWith(`${DATA}/projects/`) && path.endsWith('.json'))
  return found === undefined ? undefined : (JSON.parse(found[1].text) as Record<string, unknown>)
}

describe('Feature switches — names and scopes', () => {
  test('every feature has a short name, a group and a one-sentence description', () => {
    expect(FEATURES.map(f => f.name)).toEqual(['blast', 'collision', 'cache', 'context', 'handoff', 'progress', 'next', 'sound', 'enhance', 'assumptions', 'critique'])
    for (const f of FEATURES) expect(f.about.split(/(?<=\.)\s/)).toHaveLength(1)
    expect(findFeature('Blast')?.key).toBe('blastRadius')
    expect(findFeature('blastRadius')?.key).toBe('blastRadius')
    expect(findFeature('blsat')).toBeUndefined()
    expect(suggestFeatures('blsat')).toContain('blast')
  })

  test('a project override wins over the all-projects value, and next maps to off/auto', () => {
    const cfg = applyOverrides({ ...DEFAULTS, nextSteps: 'always' }, { blastRadius: false, nextSteps: false })
    expect(cfg.blastRadius).toBe(false)
    expect(cfg.nextSteps).toBe('off')
    expect(applyOverrides({ ...DEFAULTS, blastRadius: false, nextSteps: 'off' }, { blastRadius: true, nextSteps: true })).toMatchObject({ blastRadius: true, nextSteps: 'auto' })
  })

  test('/suite off blast turns it off for all projects at once, in the suite’s own settings', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    const out = await $.command.run(cmd('suite', 'off blast'))
    expect(out.text).toMatch(/Blast Radius turned off for all projects/)
    expect(settingsFile(w)).toEqual({ blastRadius: false })
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toEqual(['Bash rm -rf build'])
    await $.command.run(cmd('suite', 'off next'))
    expect(settingsFile(w)).toEqual({ blastRadius: false, nextSteps: 'off' })
  })

  test('the all-projects settings are read back when a session starts, and a project setting still wins', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.files.set(`${DATA}/settings.json`, { text: '{"blastRadius":false,"collisionGuard":false,"bogus":1}', mtimeMs: 0 })
    w.files.set(`${DATA}/projects/${await projectSlug('/work/app')}.json`, { text: '{"collisionGuard":true}', mtimeMs: 0 })
    await startSession($, w)
    await $.tool.call({ tool: 'Bash', command: 'rm -rf dist' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toContain('Bash rm -rf dist')
    const text = (await $.command.run(cmd('suite', 'config'))).text ?? ''
    expect(text).toMatch(/^ {2}off blast/m)
    expect(text).toMatch(/^ {2}on  collision.*\(this project\)$/m)
  })

  test('/suite config set writes a checked value to the suite’s settings', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    expect((await $.command.run(cmd('suite', 'config set collisionWindowMinutes 45'))).text).toMatch(/collisionWindowMinutes set to 45/)
    expect((await $.command.run(cmd('suite', 'config set cacheTtl 2h'))).text).toMatch(/Not changed: cacheTtl takes auto, 5m or 1h/)
    expect((await $.command.run(cmd('suite', 'config set bulkWriteThreshold 500'))).text).toMatch(/Not changed: bulkWriteThreshold takes a number from 1 to 100/)
    expect(settingsFile(w)).toEqual({ collisionWindowMinutes: 45 })
    expect((await $.command.run(cmd('suite', 'config'))).text).toMatch(/^Collision window \(min\) \(collisionWindowMinutes\): 45 /m)
  })

  test('/suite off blast here turns it off for this project only, at once, and reset brings it back', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    const out = await $.command.run(cmd('suite', 'off blast here'))
    expect(out.text).toMatch(/Blast Radius turned off for this project \(\/work\/app\)/)
    expect(w.configSet).toEqual([])
    expect(projectFile(w)).toEqual({ blastRadius: false })
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toEqual(['Bash rm -rf build'])

    expect((await $.command.run(cmd('suite', 'reset blast'))).text).toMatch(/Blast Radius follows the all-projects setting again \(on\)/)
    expect(projectFile(w)).toEqual({})
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(1)
  })

  test('a project override is read back when a session starts in that project', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    w.files.set(`${DATA}/projects/${await projectSlug('/work/app')}.json`, { text: '{"blastRadius":false,"bogus":1}', mtimeMs: 0 })
    await startSession($, w)
    await $.tool.call({ tool: 'Bash', command: 'rm -rf dist' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toContain('Bash rm -rf dist')
  })

  test('a mistyped name suggests the right one, and all switches every feature', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    expect((await $.command.run(cmd('suite', 'off blsat'))).text).toMatch(/Unknown feature "blsat"\. Did you mean: blast/)
    await $.command.run(cmd('suite', 'off all'))
    expect(Object.keys(settingsFile(w) ?? {}).sort()).toEqual(FEATURES.filter(f => f.key !== 'completionSound').map(f => f.key).sort())
    expect(w.configSet).toEqual([])
  })

  test('/suite config lists the features by group with their state and scope', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.command.run(cmd('suite', 'off cache here'))
    const text = (await $.command.run(cmd('suite', 'config'))).text ?? ''
    expect(text).toMatch(/^Safety$/m)
    expect(text).toMatch(/^ {2}on {2}blast\s+Blast Radius — Asks before/m)
    expect(text).toMatch(/^ {2}off cache\s+Cache Keeper — .*\(this project\)$/m)
    expect(text).toMatch(/\/suite on\|off <name\|all> \[here\]/)
  })
})

describe('Feature switches — Auto Handoff', () => {
  test('turned off, the band drops the Handoff button and /autohandoff says how to turn it on', { options: { autoHandoff: false } }, async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const ui = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...BAND })
    expect(await ui.find({ key: 'handoff' })).toBeUndefined()
    expect(await ui.find({ key: 'enhance' })).toBeDefined()
    await ui.unmount()
    expect((await $.command.run(cmd('autohandoff'))).text).toMatch(/Auto Handoff is turned off\. Turn it on with \/suite on handoff/)
  })
})

describe('Feature switches — Settings view', () => {
  test('grouped rows with descriptions; This project scope writes an override, not the user config', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const ui = await $.ui.mount({ plugin: 'super-suite', surface: 'desktop', ...PANE(100) })
    await ui.press({ key: 'tab-settings' })
    expect(await ui.find({ key: 'g-Safety' })).toBeDefined()
    expect(await ui.find({ text: /Asks before destructive commands/ })).toBeDefined()
    await ui.press({ key: 'scope-project' })
    await ui.press({ key: 't-blastRadius' })
    expect(w.configSet).toEqual([])
    expect(projectFile(w)).toEqual({ blastRadius: false })
    expect(await ui.find({ key: 'r-blastRadius' })).toBeDefined()
    await ui.press({ key: 'r-blastRadius' })
    expect(projectFile(w)).toEqual({})
    await ui.press({ key: 'off-Safety' })
    expect(projectFile(w)).toEqual({ blastRadius: false, collisionGuard: false })
    await ui.press({ key: 'scope-user' })
    await ui.press({ key: 't-cacheKeeper' })
    expect(settingsFile(w)).toEqual({ cacheKeeper: false })
    expect(await ui.find({ text: /\[ \] Cache Keeper/ })).toBeDefined()
    await ui.unmount()
  })
})

describe('Feature switches — review round 1', () => {
  test('/suite reset here resets every project switch, like /suite reset', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.command.run(cmd('suite', 'off blast cache here'))
    const out = (await $.command.run(cmd('suite', 'reset here'))).text ?? ''
    expect(out).toMatch(/^Blast Radius \(on\), Collision Guard \(on\), .* follow the all-projects settings again\.$/)
    expect(projectFile(w)).toEqual({})
  })

  test('Options (all projects) shows the all-projects Next Steps, not this project’s', { options: { nextSteps: 'always' } }, async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.command.run(cmd('suite', 'off next here'))
    const text = (await $.command.run(cmd('suite', 'config'))).text ?? ''
    expect(text).toMatch(/^Next Steps \(nextSteps\): always/m)
    expect(text).toMatch(/^ {2}off next/m)
  })
})

describe('Feature switches — settings changed elsewhere (review 2026-11-20)', () => {
  test('/suite on blast acts on the settings file as it is now, not as this session last read it', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    // Another session turns Blast Radius off after this one started.
    w.files.set(`${DATA}/settings.json`, { text: '{"blastRadius":false}', mtimeMs: 1 })
    await $.command.run(cmd('suite', 'on blast'))
    expect(settingsFile(w)).toEqual({ blastRadius: true })
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(1)
  })

  test('a session already open follows a switch made in another one, before its next risky command', async ($, on) => {
    const w = world(on)
    const { ran } = tools(on, w)
    await startSession($, w)
    w.files.set(`${DATA}/settings.json`, { text: '{"blastRadius":false}', mtimeMs: 1 })
    await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
    expect(w.questions).toHaveLength(0)
    expect(ran).toEqual(['Bash rm -rf build'])
  })

  test('a settings file that does not parse is not overwritten, and the change says why', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const broken = '{"blastRadius":false,}'
    w.files.set(`${DATA}/settings.json`, { text: broken, mtimeMs: 1 })
    expect((await $.command.run(cmd('suite', 'off cache'))).text).toMatch(/Not changed: .*settings\.json is not valid JSON/)
    expect((await $.command.run(cmd('suite', 'config set collisionWindowMinutes 45'))).text).toMatch(/Not changed: .*settings\.json is not valid JSON/)
    expect(w.files.get(`${DATA}/settings.json`)?.text).toBe(broken)
  })
})

describe('Feature switches — a settings file that cannot be read (review round 2)', () => {
  test('is not overwritten, and the change says why', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    const path = `${DATA}/settings.json`
    w.files.set(path, { text: '{"blastRadius":false,"collisionGuard":false}', mtimeMs: 1 })
    w.unreadable = new Set([path])
    expect((await $.command.run(cmd('suite', 'off cache'))).text).toMatch(/Not changed: .*settings\.json could not be read/)
    expect(w.files.get(path)?.text).toBe('{"blastRadius":false,"collisionGuard":false}')
  })
})

describe('Feature switches — a file locked for a moment (review round 3)', () => {
  test('keeps the values last read from it, so a project "on" is not dropped', async ($, on) => {
    const w = world(on)
    tools(on, w)
    const project = `${DATA}/projects/${await projectSlug('/work/app')}.json`
    w.files.set(`${DATA}/settings.json`, { text: '{"blastRadius":false}', mtimeMs: 1 })
    w.files.set(project, { text: '{"blastRadius":true}', mtimeMs: 1 })
    await startSession($, w)
    w.unreadable = new Set([project])
    w.answers.push('Cancel')
    await $.tool.call({ tool: 'Bash', command: 'rm -rf b' })
    expect(w.questions).toHaveLength(1)
  })
})
