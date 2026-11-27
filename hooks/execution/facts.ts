import type { SuperSuiteFacts } from '../../types'
import { isTypedPrompt, unique } from '../core/util'

/**
 * What a turn verifiably did, gathered from tool results as they return: the
 * files changed, the commands run, the checks that passed or failed. Next Steps,
 * Plan Progress and Auto Handoff all read these facts rather than guessing.
 */

const VERIFY =
  /\b(pytest|jest|vitest|mocha|ava|rspec|phpunit|ctest|tsc|eslint|ruff|mypy|pyright|flake8|clippy|go\s+(test|vet|build)|cargo\s+(test|check|clippy|build)|(npm|pnpm|yarn|bun)\s+(run\s+)?(test|tests|build|lint|typecheck|type-check|check|verify)|bun\s+test|dotnet\s+(test|build)|mvn\s+(test|verify|package)|gradlew?\s+(test|build|check)|make\s+(test|check|build)|deno\s+(test|check|lint)|claude(\.exe)?\s+plugin\s+(validate|test)|python3?\s+-m\s+(pytest|unittest))\b/i

export const isVerificationCommand = (command: string): boolean => VERIFY.test(command)

const READ_ONLY_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'LSP', 'NotebookRead'])
const RESEARCH_TOOLS = new Set(['WebSearch', 'WebFetch'])
export const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

export type ToolKind = 'read' | 'research' | 'write' | 'shell' | 'plan' | 'other'

export function toolKind(tool: string): ToolKind {
  if (READ_ONLY_TOOLS.has(tool)) return 'read'
  if (RESEARCH_TOOLS.has(tool) || /^mcp__.*(docs?|search|fetch|context7)/i.test(tool)) return 'research'
  if (WRITE_TOOLS.has(tool)) return 'write'
  if (tool === 'Bash' || tool === 'PowerShell') return 'shell'
  if (tool === 'TodoWrite' || tool === 'TaskCreate' || tool === 'TaskUpdate' || tool === 'EnterPlanMode' || tool === 'ExitPlanMode' || tool.endsWith('update_plan')) return 'plan'
  return 'other'
}

export const filePathOf = (input: Readonly<Record<string, unknown>>): string | undefined =>
  typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : undefined

export function startTurn(facts: SuperSuiteFacts, prompt: string, now: number): SuperSuiteFacts {
  const text = prompt.trim()
  return {
    ...facts,
    turnFiles: [],
    turnTools: 0,
    turnFailures: 0,
    turnCommands: [],
    turnStartedAt: now,
    objective: facts.objective === '' && isTypedPrompt(text) ? text.slice(0, 2000) : facts.objective,
    lastPrompt: isTypedPrompt(text) ? text.slice(0, 2000) : facts.lastPrompt,
    turns: facts.turns + (text !== '' ? 1 : 0),
  }
}

export function recordTool(
  facts: SuperSuiteFacts,
  update: { files?: readonly string[]; command?: string; failed?: boolean; verification?: { command: string; ok: boolean; at: number } },
): SuperSuiteFacts {
  const files = update.files ?? []
  return {
    ...facts,
    turnTools: facts.turnTools + 1,
    turnFailures: facts.turnFailures + (update.failed === true ? 1 : 0),
    turnFiles: unique([...facts.turnFiles, ...files]).slice(-200),
    files: unique([...facts.files, ...files]).slice(-400),
    turnCommands: update.command === undefined ? facts.turnCommands : [...facts.turnCommands, update.command].slice(-40),
    commands: update.command === undefined ? facts.commands : [...facts.commands, update.command].slice(-100),
    verifications: update.verification === undefined ? facts.verifications : [...facts.verifications, update.verification].slice(-40),
  }
}

/** The latest check of this turn, if one ran. */
export function turnVerification(facts: SuperSuiteFacts): { command: string; ok: boolean } | null {
  const since = facts.turnStartedAt ?? 0
  const checks = facts.verifications.filter(v => v.at >= since)
  return checks.at(-1) ?? null
}
