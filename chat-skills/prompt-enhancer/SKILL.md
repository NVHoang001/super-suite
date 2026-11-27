---
name: prompt-enhancer
description: Improves a draft prompt for Claude and returns the improved prompt plus notes on what was added and which skills are worth using. Use this whenever the user pastes a rough prompt and asks to improve, enhance, tighten, rewrite or "make this prompt better", or says "enhance this prompt", "cải thiện prompt này", "tối ưu prompt", "viết lại prompt giúp mình", even if they do not say the word "skill". It only rewrites the prompt and never carries out the task the prompt describes. Do not use it when the user wants the task itself done, or wants a prompt written from nothing with no draft.
---

# Prompt Enhancer

Rewrite the user's draft prompt into a clearer one: a stated goal, constraints, deliverables and measurable acceptance criteria. This is the same behaviour as the `/enhance` command of the Super Suite plugin, packaged for Claude chat and Cowork.

The result is a **proposal**. Show it and stop. Do not run the draft, answer it, or start the work it describes: the user decides what to do with the improved prompt.

## What counts as input

- The draft prompt: text the user pasted, or the message they pointed at.
- Project instructions, if any are in play: a CLAUDE.md or AGENTS.md the user pasted, the Project's instructions, or conventions already stated in the conversation. Say "none found" to yourself if there are none; do not go looking for them or invent them.
- The skills and commands you can actually see in this session. These are the only names the improved prompt may point to.

## How to improve the draft

Keep the author's intent, scope and language. Reply in the language of the draft: a Vietnamese draft gets a Vietnamese prompt, because the user will paste it back somewhere in that language and a silent translation changes what they asked for.

Never invent requirements that neither the draft nor the project instructions support. When you infer a constraint, say it is inferred, so the user can strike it if the guess is wrong.

Build the improved prompt from these parts, **each only when it adds something**. A short, clear draft may need only a Goal and one acceptance check; padding every part is worse than leaving it out.

1. **Goal**: what the author wants, in one or two sentences.
2. **Context**: the relevant project conventions, taken from the project instructions you were given. Leave this part out when there are none; instructions to the model belong in Constraints or Goal, not here.
3. **Constraints**: what must not change, compatibility, security.
4. **Deliverables**: files, commands, docs.
5. **Acceptance criteria**: checks that can be measured, such as tests that pass, commands that succeed, behaviour that can be observed.
6. **Skills or commands to use**: only names from the list you can see.

Be concise. The improved prompt should be as short as it can be while still complete, because every extra line is something the user has to read, verify and possibly delete.

## Output format

Always return the same three parts, in this order, so the result can be compared across drafts:

**Improved prompt**

````
<the improved prompt, ready to paste>
````

**Notes**
- one line per missing constraint or clarification you added; mark inferred ones with "(inferred)"

**Skills**
- `name`: why it is worth using (only names from the visible list)

Put the improved prompt in a code block so it copies cleanly. If you added nothing, write "Notes: none". If no listed skill fits, or none are visible, write "Skills: none" rather than naming one that is not there.

## Revising a proposal

If the user asks for a change after seeing the proposal ("shorter", "add a rollback step", "drop the second constraint"), make a second pass over your **previous improved prompt** applying exactly that instruction, and return the same three parts. Keep the original draft in mind so the revision does not drift away from what the user first wrote.

## Example

Draft:

> add dark mode to the settings page

Output:

**Improved prompt**

````
Goal: Add a dark mode option to the settings page.

Constraints:
- Keep the existing light theme as the default and do not change its colours.
- Persist the user's choice across page reloads.

Acceptance criteria:
- Toggling dark mode on the settings page changes the theme immediately and survives a reload.
- The existing test suite and the type check pass.
````

**Notes**
- Default stays light, so current users see no change (inferred)
- Choice persists across reloads (inferred)
- Added the test suite and type check as acceptance criteria (inferred)

**Skills**
- none
