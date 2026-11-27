# Compatibility report — Super Suite 1.0.0

Machine: Windows 11, checked on 2026-10-19.

| Host | Engine on this machine | Validate | Automated tests | Loads the installed plugin |
| --- | --- | --- | --- | --- |
| Claude Desktop, Code tab (local sessions) | 2.1.299 (`%APPDATA%\Claude\claude-code\2.1.299\…\claude.exe`) | ✔ passed | ✔ 59/59 | ✔ confirmed: a real session with this engine ran the plugin's `session.start`/`session.end` and wrote its snapshot |
| VS Code, official Claude Code extension | 2.1.300 (`anthropic.claude-code-2.1.300`, bundled `claude.exe`) | ✔ passed | ✔ 59/59 | ✔ confirmed the same way, reading the same user-scope installation |
| Claude Code CLI (npm) | 2.1.296 | ✘ refused, see below | not run | not run |

## What "tested" means here

- **Automated (59 tests).** `claude plugin test` runs every hook against the engine's own dispatcher and the element validators of the surfaces. Below the plugin, an in-memory world stands in for the filesystem, git, the model, the question dialog and the prompt box. The UI tests mount the band and the pane on the `desktop`, `terminal`, `vscode` and `mobile` element tables, at 40, 80 and 140 columns. Every tree validated, and the presses reached real actions.
- **Live loading.** Both real engines started headless sessions with the installed plugin: its hooks ran and wrote files. Those runs could not reach the model, because the CLI's OAuth session on this machine has expired (`Failed to authenticate`). No live model turn, dialog or drawn band was therefore observed.
- **Not yet observed by eye:** the band and pane as drawn in the Desktop Code tab. This conversation started before the install, so the plugin is not loaded in it. Open a new Desktop session to see them. The checklist at the end takes about two minutes.

## Desktop (primary target)

- The engine raises `AbovePrompt` (the band) and `Pane` on the `desktop` surface. Its element table has `Box`, `Text`, `Button`, `Input`, `Select`, `Markdown`, `Code` and `Svg`, and the plugin uses only these.
- Native permission prompts and diffs are untouched. Blast Radius and Collision Guard ask through the engine's own AskUserQuestion dialog *before* the permission check, then pass the call on unchanged.
- The Desktop app already shows its own next-step box after each turn, through the model's wrap_up tool. The plugin detects that tool, and in `nextSteps: auto` it then shows no Next Steps block and makes no model call. The steps it derives from recorded facts stay available in the pane and through `/suite`.
- `/clear` from Clear & continue runs through `$.command.run`, outside the hook. If the Desktop session refuses it, the handoff stays armed and a toast says so; the next new session's first prompt then carries it.
- Completion sound: `$.audio.play` uses `afplay` and plays only on macOS. On Windows it plays nothing, so the option is off by default.

## VS Code (official extension)

- **Limitation, stated by the engine itself:** the VS Code extension "attaches no surface yet", so no `ui.render` names `vscode` today. Hooks, tools and slash commands all run there, but **the band and the pane are not drawn in the VS Code panel**. Every feature has a slash-command fallback that prints its result as command output. The pane has been validated against the `vscode` element table, so it will draw once the extension attaches a surface.
- **Blast Radius and Collision Guard in VS Code:** confirmations use the AskUserQuestion dialog, which the VS Code panel renders natively. If a host cannot ask, the plugin **holds the risky operation back** and does not run it (scenario 19). This fails safe, but it means the operation must then be run by hand.
- Prompt-box actions (Enhance → Replace draft, Use step N) report plainly when the surface has no prompt box. The text stays in the command output for you to copy.
- The plugin does not modify VS Code's global UI and needs no separate VS Code extension.

## CLI

The npm CLI here (2.1.296) predates the plugin API this build targets. Its validator refuses to follow `$` into imported modules, a rule that 2.1.299 and later relaxed. Run `claude update`. Both the Desktop and the VS Code engines already accept the plugin.

## Organization-managed installs

The validator notes that where an organization manages Claude Code, user-installed plugins do not receive `prompt.compose` or the `classic.*` events. In that case:

- the assumption-tracking system-prompt line is not added (the tool and `/assumptions` still work);
- the engine-reported cache TTL from model switches is not read (the config or an observed hit still sets it);
- TaskCreated/TaskCompleted are not mirrored (TodoWrite, TaskUpdate and the Desktop plan list still are).

This machine is not managed.

## Unsupported or partial capabilities, and the fallbacks used

| Wanted | Available API | Fallback shipped |
| --- | --- | --- |
| Live cache TTL from the API | Not exposed. The engine reports `cache_ttl` only on a model switch, and usage reports only token counts | The countdown appears only with a known TTL (engine report, config, or a cache hit observed after a gap of more than 5 minutes, trusted for 7 days). Otherwise the cache's measured age is shown. The 5-minute warning is labelled as assuming a 5-minute TTL |
| Native cache indicator to defer to | None on these hosts | The plugin's indicator, which can be turned off (`cacheKeeper`) |
| Collapse noisy tool rows | Transcript rows can be redrawn, but hiding them would hide failures and security messages | Original rows are left intact. The band footer shows the task, phase, % and blockers, alerts go to the status line, and the native collapsed/Focus view (ctrl+o) stays available |
| "0 opens Assumptions when the prompt is empty" | A Button `hotkey` fires while its band holds focus | The band's Assumptions button has hotkey `0` |
| Hidden model reasoning for assumptions | None, and none claimed | Claude records assumptions explicitly through the `record_assumption` tool, or you add them |
| Official `blast-radius` sample | Not present in the local official marketplace or the plugin directory cache | Rules written from the API and covered by 9 classifier tests and 9 integrated tests |

## Live checklist for a new Desktop session (about 2 minutes)

1. Open a new Code-tab session in any project. The band appears above the prompt.
2. Ask Claude to run `rm -rf some-scratch-folder`. The Blast Radius dialog shows the command, the folder's entries and the consequences. Choose Cancel: the folder remains.
3. Type a draft, click **Enhance**, then **Replace draft**. Your box now holds the improved prompt, and nothing has been sent.
4. Click **Assumptions** (or focus the band and press `0`). The pane opens on that view.
5. Run `/autohandoff`. The pane shows the saved path under `~/.claude/super-suite/handoffs/`.
