# Claude Super Suite (`super-suite`) v1.0.0

One Claude Code plugin that delivers nine productivity and safety mods through four engines that share a single event router, state layer, configuration and interface.

| Engine | Mods |
| --- | --- |
| A · Workspace Safety | Blast Radius, Collision Guard |
| B · Token & Context Guardian | Cache Keeper, Context Health, Auto Handoff |
| C · Execution & Progress | Plan Progress (with the compact execution footer), Next Steps |
| D · Cognitive Intelligence | Prompt Enhancer, Assumption Tracker, Self-Critique |

The plugin's id is `super-suite`. Claude Code reserves every plugin name that starts with `claude-` for Anthropic's own plugins and refuses the name `claude-super-suite`, so "Claude Super Suite" is its display name only.

Requirements: a Claude Code engine at version 2.1.299 or later. That covers the Desktop app's Code tab (2.1.299 on this machine) and the VS Code extension (2.1.300). The npm CLI installed here is 2.1.296, which is too old: run `claude update`.

## What you see

**The band above the prompt** (Desktop Code tab, and the terminal):

```
[Cache 54m] [Ctx 22%] [Safety OK] [Assumptions: 0]
[Enhance] [Handoff] [Critique] [Assumptions] [Panel]
[Audit ✓] [Research ✓] [Plan ●] [Build ○] — 50%  Implementing the router
```

Every value is measured, nothing is a placeholder. The cache entry shows a countdown only when the TTL is known (from the engine, your config, or an observed cache hit). Otherwise it shows the cache's age (`Cache 3m00s old`). The progress row appears only while a task is under way. Below 64 columns the labels shorten (`C 54m`, `Enh`, `Asm`). From 110 columns in compact mode, metrics and actions share one row. The band steps aside whenever a survey needs that space. Collapse it with the band's own `[-]`, or hide it with `/suite band off`.

Once the band has focus (click it, or press ctrl+x then tab), these hotkeys work: `e` Enhance, `h` Handoff, `c` Critique, `0` Assumptions, `p` Panel. The plugin binds no global shortcut, so Ctrl+X, Tab and your editor's own shortcuts behave as before.

**The Super Suite pane** (open it with `/suite panel` or the Panel button) has these views: Overview, Assumptions, Enhance, Critique, Handoff, Safety, Next steps and Settings.

**Dialogs.** Blast Radius and Collision Guard ask through the engine's own question dialog. After you answer, the engine's normal permission check still runs. The plugin never replaces that check and never answers it for you.

## Slash commands

These also work on surfaces that draw no plugin UI.

| Command | Does |
| --- | --- |
| `/suite` | Text dashboard: metrics, progress, pending assumptions, latest next steps |
| `/suite panel` | Opens the pane |
| `/suite config` | Lists every feature by group (on/off, short name, what it does, whether this project sets it) and every option. `/suite config set <option> <value>` changes one |
| `/suite on\|off <feature…\|all>` | Turns features on or off for all projects. Short names: blast, collision, cache, context, handoff, progress, next, sound, enhance, assumptions, critique |
| `/suite on\|off <feature…\|all> here` | The same for this project only: applied at once, kept for the next session here, and it wins over the all-projects value |
| `/suite cleanup` | Moves the suite's own files older than `dataRetentionDays` (default 30) to the trash now: session snapshots, Collision Guard records, old handoffs. It also runs by itself once a day; the latest and armed handoffs and project settings are kept |
| `/suite reset <feature…\|all>` | Drops this project's own setting, so the feature follows the all-projects value again |
| `/suite band on\|off` | Shows or hides the band |
| `/enhance [draft]` | Improves the prompt-box draft, or the text you pass, and shows a preview only |
| `/enhance apply` · `submit` · `revise <change>` · `discard` | Puts the proposal in the prompt box for editing · sends it · revises it · drops it |
| `/autohandoff go` | Writes a fresh handoff, then asks to clear and continue with it (the band's **Handoff & continue** button, shown once context passes the handoff threshold) |
| `/autohandoff` | Writes the executive handoff file and arms it: the next new session in this project starts with it. The first prompt there carries the full handoff plus its file path and the project root, and the system prompt keeps a short pointer to the file so it survives compaction |
| `/autohandoff clear` | Asks for confirmation, then clears the conversation and continues with the handoff attached |
| `/autohandoff arm` | Re-arms the latest handoff for the next new session (once, within 24 h); the first typed prompt carries it, even after a `/clear` or a slash command |
| `/autohandoff load [path]` | Loads a handoff (by default the latest for this project) into the current session |
| `/critique` · `/critique fix` · `/critique dismiss` | Critiques the latest substantive response · applies the approved Quick Fix · dismisses the critique |
| `/assumptions` | Lists tracked assumptions |
| `/assumptions approve N` · `reject N [reason]` · `revise N <text>` · `correct N` · `add <text>` | Reviews an assumption · sends a targeted correction · adds one of your own |
| `/progress` | Shows progress |
| `/progress <stage> done\|skip\|active\|blocked\|pending\|auto` · `/progress reset` | Overrides a stage by hand · resets progress |

## Prompt Enhancer as a skill for Claude chat and Cowork

The `/enhance` command only exists inside Claude Code. The same behaviour is also packaged as a standalone skill, [`chat-skills/prompt-enhancer`](chat-skills/prompt-enhancer/SKILL.md), for Claude chat and Cowork. It is a standard `SKILL.md` skill (frontmatter with `name` and `description`), so one package serves both. It is not part of the plugin: Claude Code never loads it, and installing or removing it does not touch the plugin.

**What it does.** You give it a draft prompt and it returns an improved one, built from the same parts as `/enhance` (Goal, Context, Constraints, Deliverables, Acceptance criteria, Skills or commands to use), each only when it adds something. It keeps your intent, scope and language, and says "(inferred)" next to any constraint it had to guess. The result is a proposal only: it never runs the draft. Ask for a change ("shorter", "drop the Deliverables part") and it revises its last proposal.

Differences from `/enhance`, because chat has no project folder to read: the project instructions are whatever you paste, your Project's instructions or the conversation already states, and "skills" means the skills visible in that session. With neither, those parts are left out rather than invented.

**Reply format.** Always three parts, matching the `prompt`, `notes` and `skills` fields of `/enhance`:

1. **Improved prompt**, in a code block ready to paste.
2. **Notes**, one line per constraint or clarification it added.
3. **Skills**, only names it can actually see, or `none`.

**Install in Claude chat.**

1. Use the packaged file [`chat-skills/prompt-enhancer.skill`](chat-skills/prompt-enhancer.skill). If you change `SKILL.md`, rebuild it with skill-creator's `package_skill` script.
2. In Claude, open Settings, then Capabilities, then Skills, and upload the `.skill` file. Menu names can differ slightly between app versions. Skills must be enabled for your plan or organization.
3. Switch the skill on. Start a new chat and paste a draft with a request such as "improve this prompt" or "cải thiện prompt này". The skill triggers from its description, so you do not have to name it.

**Install in Cowork.** Cowork uses the skills of the same Claude account, so the upload in the previous step is the install. Open Cowork, check that the skill is switched on in its skills list, and ask the same way. If your organization manages skills, ask an admin to add `prompt-enhancer.skill` to the organization's skills.

**Example.** Draft, with the project instructions pasted under it:

```
add rate limiting to the login endpoint

Project instructions (CLAUDE.md):
- Backend is Express + TypeScript in src/server
- Run `npm test` and `npm run typecheck` before finishing
- Never touch src/server/legacy/
```

Reply:

````
**Improved prompt**

Goal: Add rate limiting to the login endpoint in the Express + TypeScript backend (src/server) so repeated login attempts are throttled.

Constraints:
- Do not touch anything under src/server/legacy/.
- Apply the limit to the login endpoint only; leave other routes and the login success path unchanged.
- When the limit is exceeded, respond with HTTP 429 and a Retry-After header.
- Make the limit (attempts and window) configurable, not hard-coded inline.

Acceptance criteria:
- Tests cover both cases: requests under the limit succeed as before, and requests over the limit get 429.
- `npm test` and `npm run typecheck` both pass.

**Notes**
- Scope limited to src/server and excludes src/server/legacy/, from the project instructions
- `npm test` and `npm run typecheck` added as acceptance criteria, from the project instructions
- Only the login endpoint is limited, other routes unchanged (inferred)
- 429 with Retry-After on excess requests (inferred)
- Limit values are configurable, with no numbers chosen for you (inferred)
- Tests for under-limit and over-limit behaviour (inferred)

**Skills**
- `security-review`: rate limiting on a login route is security-sensitive, so it is worth running on the resulting change
````

(In the chat the improved prompt is shown in a code block; it is flattened here to keep the example short. The Skills line depends on which skills you have installed.)

## Install (already done on this machine)

```bash
claude plugin marketplace add "<folder that contains the marketplace and this plugin>"
```

```bash
claude plugin install super-suite@super-suite-local --scope user
```

The marketplace is this folder, and its entry is a relative path. The installed plugin is therefore **read straight from the `super-suite` folder inside it**: there is no copy to keep in sync. `claude plugin list` shows this as `Read from:`. Desktop, VS Code and the CLI all load this one user-scope installation.

## Reload, configure, update, disable, uninstall

- **Reload after editing the source:** run `/reload-plugins` in a terminal session, or start a new session in Desktop or VS Code. Every load runs `register` fresh, so handlers never pile up. Session state lives in the host and survives a reload.
- **Switch features:** the Settings view groups them (Safety, Context & cache, Progress, Assistants) with one line on what each does, an all on/off per group, and a choice between All projects and This project. Project settings live in `~/.claude/super-suite/projects/<project>.json`.
- **Configure:** use the Settings view in the pane, `/suite on|off`, or `/suite config set <option> <value>`. The suite keeps these values itself in `~/.claude/super-suite/settings.json` (all projects) and `~/.claude/super-suite/projects/` (one project), applied at once; Claude Code lists no `/config` row for a plugin installed from a marketplace, so the suite does not write your Claude `settings.json`. Values chosen at install time (`pluginConfigs`) are the starting point; an option set nowhere uses its default.
- **Update:** edit the source, optionally bump `version` in `.claude-plugin/plugin.json`, then reload. `claude plugin update super-suite@super-suite-local` reports that the plugin is read from its folder.
- **Disable / enable:**

  ```bash
  claude plugin disable super-suite@super-suite-local
  ```

  ```bash
  claude plugin enable super-suite@super-suite-local
  ```

- **Uninstall:**

  ```bash
  claude plugin uninstall super-suite@super-suite-local
  ```

  ```bash
  claude plugin marketplace remove super-suite-local
  ```

  The plugin's data stays in `~/.claude/super-suite/` until you delete that folder.

## Options (defaults)

`blastRadius` true · `collisionGuard` true · `collisionWindowMinutes` 30 · `bulkWriteThreshold` 5 · `cacheKeeper` true · `cacheTtl` auto (`auto`/`5m`/`1h`) · `cacheWarnMinutes1h` 5 · `cacheWarnSeconds5m` 60 · `contextHealth` true · `contextWarnPercent` 45 · `contextHandoffPercent` 50 · `planProgress` true · `nextSteps` auto (`auto`/`always`/`off`) · `promptEnhancer` true · `assumptionTracker` true · `selfCritique` true · `assistModel` sonnet · `modelCalls` balanced (`balanced`/`minimal`) · `uiMode` compact · `completionSound` false

## Where data lives

All plugin data is under `~/.claude/super-suite/`, never inside your projects:

- `registry/<sessionId>.json`: Collision Guard's record of the files each session wrote. Each session writes only its own file, so there are no locks and no contention. Readers skip files whose modification time falls outside the window.
- `sessions/<sessionId>.json`: the snapshot that restores a resumed session after the app restarts. Sessions that did nothing write none.
- `handoffs/<project>-<hash>/handoff-<time>.md`, `latest.md` and `armed.json`.

## Model calls

The plugin calls a model only when you ask for something or when it is clearly worth it:

- **Enhance:** one call per request, on `assistModel`.
- **Critique and Handoff:** one fork of the session's own transcript per request, served from the prompt cache.
- **Next Steps:** in `balanced` mode, one fork after a substantive turn, and only while the cache is warm. Otherwise, in `minimal` mode, and whenever the host already shows its own next-step box, the steps are derived from the recorded facts with no model call.
- **Metadata updates:** never call a model.

The Assumption Tracker adds a short system-prompt section and one tool schema, about 250 tokens, both cached.

## Layout

```
.claude-plugin/plugin.json   manifest + userConfig (the one configuration)
hooks/hooks.json             names the one hooks module
hooks/register.tsx           core router: each event registered once, routed to the engines
hooks/core/                  config, state keys and initial values, paths, persistence, utilities
hooks/safety/                Engine A: classify (pure rules), blast (confirmation), collision (registry)
hooks/resource/              Engine B: cache, context, handoff
hooks/execution/             Engine C: progress, facts, next steps
hooks/intelligence/          Engine D: enhance, assumptions, critique
hooks/actions.ts             every operation, shared by commands and buttons
hooks/commands.ts            slash commands (also the text fallback)
hooks/ui/                    band, pane, text renderers
chat-skills/                 the Prompt Enhancer skill for Claude chat and Cowork (not loaded by Claude Code), and chat-skills/prompt-enhancer-tests/ to check it in three environments
types/index.d.ts             the $.state contract
tests/                       60 tests run by `claude plugin test`
docs/COMPATIBILITY.md        Desktop / VS Code / CLI report
docs/VERIFICATION.md         feature matrix and scenario results
```

## Develop

```bash
claude plugin validate "<path to super-suite>"
```

```bash
claude plugin test "<path to super-suite>"
```

Run both with an engine at 2.1.299 or later; on this machine that is the Desktop app's bundled `claude.exe` until the npm CLI is updated.

Short form for the tests: `claude plugin test super-suite`.

Type-check: from the folder above the plugin, `npm install` once, then `npm run typecheck`. It checks the plugin against the plugin API of the Claude Code build on this machine (written when the plugin-authoring skill loads).
