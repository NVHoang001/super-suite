import { describe, expect, test } from 'claude-code/testing'

import { parseCritique } from '../hooks/intelligence/critique'
import { parseEnhance } from '../hooks/intelligence/enhance'
import { cmd, startSession, tools, typed, world } from './world'

const ENHANCED = JSON.stringify({
  prompt: 'Goal: add a login page.\nAcceptance criteria: `pnpm test` passes; invalid passwords show an error.',
  notes: ['Added measurable acceptance criteria', 'Inferred: use pnpm (CLAUDE.md)'],
  skills: ['tdd'],
})

describe('Engine D — Prompt Enhancer', () => {
  test('11. the enhanced prompt is a preview until the person approves it', async ($, on) => {
    const w = world(on)
    w.promptBox = 'add login'
    w.completeReply = () => ENHANCED
    await startSession($, w)
    const preview = await $.command.run(cmd('enhance'))
    expect(preview.text).toMatch(/preview — not sent/)
    expect(preview.text).toMatch(/Acceptance criteria/)
    expect(preview.text).toMatch(/Useful skills: tdd/)
    expect(w.filled).toEqual([])
    expect(w.submitted).toEqual([])
    // It read the draft, the project's instructions and the installed skills.
    const asked = JSON.stringify(w.completions.at(-1))
    expect(asked).toMatch(/add login/)
    expect(asked).toMatch(/Use pnpm/)
    expect(asked).toMatch(/\/tdd/)
    const applied = await $.command.run(cmd('enhance', 'apply'))
    expect(applied.text).toMatch(/replaced your draft/)
    expect(w.filled).toHaveLength(1)
    expect(w.submitted).toEqual([])
  })

  test('11b. submit sends it; an empty box says so; a failed call is reported', async ($, on) => {
    const w = world(on)
    w.completeReply = () => ENHANCED
    await startSession($, w)
    expect((await $.command.run(cmd('enhance'))).text).toMatch(/Nothing to enhance/)
    await $.command.run(cmd('enhance', 'fix the bug in parser'))
    await $.command.run(cmd('enhance', 'submit'))
    await w.clock.advance(1)
    expect(w.submitted.at(-1)).toMatch(/^Goal: add a login page/)
    w.completeReply = () => undefined
    expect((await $.command.run(cmd('enhance', 'x'))).text).toMatch(/Enhancement failed: API error 529/)
    expect(parseEnhance('no json')).toBeUndefined()
  })
})

describe('Engine D — Assumption Tracker', () => {
  test('12. a rejected assumption reaches Claude and a targeted correction is offered', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    expect(w.toolsRegistered).toEqual(['record_assumption'])
    const recorded = await $.tool.call({ tool: 'mcp__super-suite__record_assumption', description: 'The API uses JWT auth', evidence: 'auth.ts imports jsonwebtoken', confidence: 'medium', affects: 'src/auth/*' } as never)
    expect(String(recorded.result)).toMatch(/Recorded assumption #1/)
    const dup = await $.tool.call({ tool: 'mcp__super-suite__record_assumption', description: 'the api uses jwt auth', confidence: 'high', affects: 'x' } as never)
    expect(String(dup.result)).toMatch(/Already recorded as #1/)
    expect((await $.command.run(cmd('suite'))).text).toMatch(/Assumptions 1/)

    expect((await $.command.run(cmd('assumptions', 'reject 1 we use session cookies'))).text).toMatch(/#1: rejected/)
    await $.prompt.submit(typed('continue'))
    expect(w.contexts.at(-1)?.join('\n')).toMatch(/REJECTED assumption #1: "The API uses JWT auth" \(reason: we use session cookies\)/)
    await $.prompt.submit(typed('and more'))
    expect(w.contexts.at(-1)?.join('\n') ?? '').not.toMatch(/REJECTED/)

    await $.command.run(cmd('assumptions', 'correct 1'))
    await w.clock.advance(1)
    expect(w.submitted.at(-1)).toMatch(/I rejected assumption #1.*Revisit only the work that depended on it \(src\/auth\/\*\)/)
  })

  test('12b. revise and approve; the system prompt asks Claude to record assumptions', async ($, on) => {
    const w = world(on)
    tools(on, w)
    await startSession($, w)
    await $.tool.call({ tool: 'mcp__super-suite__record_assumption', description: 'Node 18', confidence: 'low', affects: 'build' } as never)
    await $.command.run(cmd('assumptions', 'revise 1 Node 22'))
    await $.prompt.submit(typed('go'))
    expect(w.contexts.at(-1)?.join('\n')).toMatch(/REVISED assumption #1: "Node 18" is now "Node 22"/)
    const composed = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: ['mcp__super-suite__record_assumption'], outputStyle: null, traits: [] } as never)
    expect(composed.sections.map(s => s.id)).toContain('super-suite:assumptions')
    const without = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)
    expect(without.sections.map(s => s.id)).not.toContain('super-suite:assumptions')
  })
})

describe('Engine D — Self-Critique', () => {
  const REPORT = JSON.stringify({
    strengths: ['Clear structure'],
    weaknesses: ['No input validation'],
    correctness: 'Mostly correct.',
    missing: ['Rate limiting'],
    risks: ['SQL built by string concatenation'],
    maintainability: 'Fine.',
    improvements: ['Use parameterized queries'],
    quickFix: { summary: 'Parameterize the query', files: ['src/db.ts'], steps: ['Replace the string concat with $1 params', 'Add a test'] },
  })

  test('13. critique reviews the latest substantive response; Quick Fix waits for approval', async ($, on) => {
    const w = world(on)
    w.messages = [
      { role: 'user', text: 'Write the user lookup', toolUses: [] },
      { role: 'assistant', text: 'I wrote getUser in src/db.ts. '.repeat(10), toolUses: [{ tool: 'Write', input: { file_path: 'src/db.ts' } }] },
      { role: 'user', text: 'thanks', toolUses: [] },
      { role: 'assistant', text: 'You are welcome.', toolUses: [] },
    ]
    w.forkReply = prompt => (prompt.includes('self-critique') ? REPORT : undefined)
    await startSession($, w)
    const out = await $.command.run(cmd('critique'))
    expect(out.text).toMatch(/Strengths:\n {2}- Clear structure/)
    expect(out.text).toMatch(/Security and edge-case risks:\n {2}- SQL built/)
    expect(out.text).toMatch(/Approve the Quick Fix with \/critique fix/)
    expect(w.forks.at(-1)).toMatch(/I wrote getUser/)
    expect(w.forks.at(-1)).toMatch(/Write the user lookup/)
    expect(w.submitted).toEqual([])
    expect((await $.command.run(cmd('critique', 'fix'))).text).toMatch(/approved and sent/)
    await w.clock.advance(1)
    expect(w.submitted.at(-1)).toMatch(/Apply this approved Quick Fix from the self-critique: Parameterize the query/)
    expect(w.submitted.at(-1)).toMatch(/Touch only these files: src\/db.ts/)
  })

  test('13b. nothing to critique, or an unreadable reply, is said plainly', async ($, on) => {
    const w = world(on)
    await startSession($, w)
    expect((await $.command.run(cmd('critique'))).text).toMatch(/No substantive response/)
    expect(parseCritique('not json')).toBeUndefined()
  })
})
