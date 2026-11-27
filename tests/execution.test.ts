import { describe, expect, test } from 'claude-code/testing'

import { INITIAL_FACTS, INITIAL_PROGRESS } from '../hooks/core/state'
import { heuristicSteps, isSubstantive, parseNextSteps } from '../hooks/execution/nextsteps'
import { applyHostPlan, applySignal, percentOf, setManual } from '../hooks/execution/progress'
import type { SuperSuiteProgress } from '../types'
import { cmd, startSession, tools, turnEnd, typed, world } from './world'

const run = (p: SuperSuiteProgress, ...signals: Parameters<typeof applySignal>[1][]) => signals.reduce(applySignal, p)

describe('Engine C — Plan Progress', () => {
  test('stages move on verified milestones, earlier untouched ones are skipped', () => {
    let p = run(INITIAL_PROGRESS, { kind: 'audit', evidence: 'Read a.ts' })
    expect(p.stages.map(s => s.status)).toEqual(['active', 'pending', 'pending', 'pending'])
    p = run(p, { kind: 'plan', evidence: 'task list' })
    expect(p.stages.map(s => s.status)).toEqual(['completed', 'skipped', 'active', 'pending'])
    expect(percentOf(p)).toBe(33)
    p = run(p, { kind: 'build', evidence: 'changed a.ts' })
    expect(p.stages.map(s => s.status)).toEqual(['completed', 'skipped', 'completed', 'active'])
    p = run(p, { kind: 'verify', ok: false, evidence: 'npm test' })
    expect(p.stages[3]?.status).toBe('blocked')
    expect(p.blocker).toBe('npm test')
    p = run(p, { kind: 'build', evidence: 'fix' }, { kind: 'verify', ok: true, evidence: 'npm test' })
    expect(p.stages[3]?.status).toBe('completed')
    expect(percentOf(p)).toBe(100)
    expect(p.isTaskDone).toBe(true)
    // A read during a later stage never moves it backwards.
    expect(run(p, { kind: 'audit', evidence: 'x' }).stages).toEqual(p.stages)
    // The next prompt after a finished task starts over.
    expect(run(p, { kind: 'new-task' }).stages.every(s => s.status === 'pending')).toBe(true)
  })

  test('a simple task can be Build alone; the example footer computes 50%', () => {
    const simple = run(INITIAL_PROGRESS, { kind: 'build', evidence: 'x' }, { kind: 'verify', ok: true, evidence: 'tsc' })
    expect(simple.stages.map(s => s.status)).toEqual(['skipped', 'skipped', 'skipped', 'completed'])
    expect(percentOf(simple)).toBe(100)
    const example = run(INITIAL_PROGRESS, { kind: 'audit', evidence: 'a' }, { kind: 'research', evidence: 'r' }, { kind: 'plan', evidence: 'p' })
    expect(example.stages.map(s => s.status)).toEqual(['completed', 'completed', 'active', 'pending'])
    expect(percentOf(example)).toBe(50)
    expect(setManual(example, 'Plan', 'completed').stages[2]).toMatchObject({ status: 'completed', isManual: true })
  })

  test('9. the host plan is mirrored: TodoWrite, the desktop plan list, tasks', () => {
    const todo = applyHostPlan(null, 'TodoWrite', { todos: [{ content: 'a', status: 'completed', activeForm: 'A' }, { content: 'b', status: 'in_progress', activeForm: 'B' }] })
    expect(percentOf({ ...INITIAL_PROGRESS, host: todo ?? null })).toBe(50)
    let plan = applyHostPlan(null, 'mcp__ccd_turn__update_plan', { items: [{ content: 'one', status: 'in_progress' }, { content: 'two', status: 'pending' }, { content: 'three', status: 'pending' }] })
    plan = applyHostPlan(plan ?? null, 'mcp__ccd_turn__update_plan', { advance: true })
    expect(plan?.items.map(i => i.status)).toEqual(['completed', 'in_progress', 'pending'])
    plan = applyHostPlan(plan ?? null, 'mcp__ccd_turn__update_plan', { done: [2], start: 3 })
    expect(plan?.items.map(i => i.status)).toEqual(['completed', 'completed', 'in_progress'])
    let tasks = applyHostPlan(null, 'TaskCreate', { subject: 'write tests' }, '7')
    tasks = applyHostPlan(tasks ?? null, 'TaskUpdate', { taskId: '7', status: 'completed' })
    expect(tasks?.items).toEqual([{ id: '7', content: 'write tests', status: 'completed' }])
  })

  test('9b. progress state stays in sync with the session’s real tool calls', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    await $.prompt.submit(typed('add a feature'))
    await $.tool.call({ tool: 'Read', file_path: '/work/app/src/a.ts' })
    await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Edit a.ts', status: 'in_progress' }, { content: 'Run tests', status: 'pending' }] } as never)
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/a.ts', content: 'x' })
    await $.tool.call({ tool: 'Bash', command: 'npm test' })
    const out = await $.command.run(cmd('progress'))
    expect(out.text).toMatch(/Audit ✓ {2}Research – {2}Plan ✓ {2}Build ✓/)
    expect(out.text).toMatch(/0\/2 tasks/)
    const set = await $.command.run(cmd('progress', 'research done'))
    expect(set.text).toMatch(/Research ✓/)
  })
})

describe('Engine C — Next Steps', () => {
  test('10. a substantive turn ends with a summary, changes, verification and exactly three steps', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.forkReply = prompt =>
      prompt.includes('end-of-turn report')
        ? JSON.stringify({ summary: 'Added the login form.', changed: ['src/login.ts'], steps: ['Add a test for empty passwords', 'Wire the form into the router', 'Commit the change'] })
        : undefined
    await startSession($, w)
    await $.prompt.submit(typed('add a login form'))
    await $.turn.start({ text: 'add a login form', turnId: 't1' })
    await $.tool.call({ tool: 'Write', file_path: '/work/app/src/login.ts', content: 'x' })
    await $.tool.call({ tool: 'Bash', command: 'npm test' })
    await $.turn.complete(turnEnd('Done: the login form is added and tests pass.'))
    await w.clock.advance(1)
    const block = w.logs.find(l => l.startsWith('Next steps'))
    expect(block).toMatch(/Next steps · Added the login form\./)
    expect(block).toMatch(/Verification: passed: npm test/)
    expect(block?.split('\n').filter(l => /^\d\. /.test(l))).toHaveLength(3)
    expect(w.suggested).toEqual(['Add a test for empty passwords'])
    expect(w.forks.at(-1)).toMatch(/files changed: \/work\/app\/src\/login.ts/)
  })

  test('10b. a trivial turn costs nothing: no model call, no block', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    await $.prompt.submit(typed('what is 2+2?'))
    await $.turn.complete(turnEnd('4'))
    await w.clock.advance(1)
    expect(w.forks).toEqual([])
    expect(w.logs.filter(l => l.startsWith('Next steps'))).toEqual([])
  })

  test('10c. with the host’s own next-step box present, nothing duplicates it and no model is called', async ($, on) => {
    const w = world(on)
    tools(on, w)
    w.tools = [...w.tools, 'mcp__ccd_turn__wrap_up']
    w.forkReply = () => '{}'
    await startSession($, w)
    await $.prompt.submit(typed('edit'))
    await $.tool.call({ tool: 'Write', file_path: '/work/app/a.ts', content: 'x' })
    await $.turn.complete(turnEnd('edited'))
    await w.clock.advance(1)
    expect(w.forks).toEqual([])
    expect(w.logs.filter(l => l.startsWith('Next steps'))).toEqual([])
    expect((await $.command.run(cmd('suite'))).text).toMatch(/Next steps · /)
  })

  test('heuristic steps are grounded in the facts and always three', () => {
    const facts = { ...INITIAL_FACTS, turnFiles: ['/a/x.ts'], turnStartedAt: 0, verifications: [{ command: 'npm test', ok: false, at: 1 }] }
    const steps = heuristicSteps(facts, { pendingAssumptions: 2, contextPercent: 10, handoffPercent: 50 })
    expect(steps).toHaveLength(3)
    expect(steps[0]).toMatch(/Fix the failing check/)
    expect(steps[1]).toMatch(/2 pending assumptions/)
    expect(heuristicSteps(INITIAL_FACTS, { pendingAssumptions: 0, contextPercent: null, handoffPercent: 50 })).toHaveLength(3)
    expect(isSubstantive(INITIAL_FACTS, 'short')).toBe(false)
    expect(parseNextSteps('{"summary":"s","steps":["a","b"]}')).toBeUndefined()
  })
})
