# Approval prompts

Two moments of the pipeline are the user's alone: accepting a prototype and freezing the spec set. Each is a command the agent types, with the user's name in `--approved-by`:

```bash
node specs/.sdd/scripts/sdd.cjs transition --completed 02 --approved-by "<user>"
node specs/.sdd/scripts/sdd.cjs freeze --reason "<why>" --approved-by "<user>"
```

This folder holds, per agent, the settings that make the agent ask the user before it runs either one. With them the approval is the user's own click on a prompt that shows the command, and no longer a line the agent wrote on the user's word. They are optional: no gate reads them, and a project without them runs as before.

## Install

```bash
node specs/.sdd/scripts/sdd.cjs approvals --install claude-code
```

It adds the entries of `claude-code/settings.json` (this folder) to the project's `.claude/settings.json`, and creates that file when there is none. Entries are added: nothing the file holds is changed, moved or removed, and it keeps its indentation and line endings. A file that is not valid JSON is left as it is, and the lines to add by hand are printed.

- The rules belong to the settings of the folder the agent is started in. `--install` writes under the project root (`--root`); an agent started in a parent folder needs the same entries in that folder's settings.
- `sdd.cjs approvals` says whether the rules are in place. `sdd.cjs status` says it in one line when the agent runs the shell and an approval is still ahead (an acceptance or a freeze to come, a re-freeze due, a change request open).
- To remove them, delete the entries. Nothing else refers to them. A session that is open may go on asking until it is started again (seen in the trial below).

Installing them changes how the agent is allowed to act, so it is the user's call: an agent that sees `status` report they are not set says so once and leaves the decision to the user.

## Claude Code

`claude-code/settings.json` is four `ask` rules, two for each of its shell tools (Bash and PowerShell):

| Rule | Matches |
|---|---|
| `*sdd.cjs*freeze *` | a command whose text holds `sdd.cjs`, then `freeze` with something after it |
| `*sdd.cjs*transition --completed 02*` | a command whose text holds `sdd.cjs`, then `transition --completed 02` |

What its documentation states about such a rule (read on 2026-12-12; [permissions](https://code.claude.com/docs/en/permissions), [permission modes](https://code.claude.com/docs/en/permission-modes), [settings](https://code.claude.com/docs/en/settings), [headless](https://code.claude.com/docs/en/headless)):

- A matching `ask` rule prompts in every permission mode that can prompt, `bypassPermissions` included. Rules are read deny, then ask, then allow, so no `allow` rule outranks it, in any settings file: answering "don't ask again" does not silence it.
- A compound command is split and each part is matched, so `cd <dir> && node specs/.sdd/scripts/sdd.cjs freeze …` asks too. Subagents run under the same rules.
- Where nobody can answer, a matching command is refused, not run: `dontAsk` mode, and a run without a person (`claude -p`). An approval cannot be given there.
- A `*` matches any text, spaces included. Whether it can match nothing is not documented, so each `*` above stands where at least one character always is.

**Tried once, by hand** (2026-12-12): Claude Code 2.1.345 in the Claude desktop app on Windows 11, in auto mode, with the four rules in the project's `.claude/settings.local.json`.

- Each rule asked. In Bash: an `echo` of the freeze words, then the freeze and the acceptance as the stage contracts write them, each after a `cd <dir> &&`. In PowerShell: an `echo` of the words of each.
- `sdd.cjs verify`, `sdd.cjs transition --completed 03` and an `echo` without the words ran without a question.
- The session's own record gives a rule of the local settings as the reason for each question, and auto mode's own judgement for the commands that ran without one.
- The session took up the rules file when it was created, with no restart, and still asked a minute after the file was removed.

Not tried, and standing as the documentation states them: `bypassPermissions` and `dontAsk` modes, a run without a person, the terminal CLI, macOS and Linux, subagents, an `allow` rule or "don't ask again" against the question. The template's tests hold the rules against the texts of the two commands as the documentation reads a rule (`tests/approvals.test.cjs`); they cannot run the agent.

**Try it once** in your own setup after installing, in a session started in the project folder: ask the agent to run

```bash
echo sdd.cjs freeze test
```

It must ask before running it, and either answer is harmless: the command only prints its own words.

## Other agents

Rules are shipped for Claude Code only. For these four, this is what each one's documentation offers (read on 2026-12-12), for a team that sets it up by hand. None of it was tried, and the tool does not look for it: `sdd.cjs approvals` says nothing about rules for these agents.

| Agent | What its documentation offers | A file in the project is enough |
|---|---|---|
| Codex CLI | [Rules](https://learn.chatgpt.com/docs/agent-configuration/rules.md): a file under `.codex/rules/` whose `prefix_rule` has `decision = "prompt"` and names the first words of a command, literally. Marked experimental | yes, once the user has trusted the project and restarted Codex |
| Cursor (its documentation is now served as Grok Build) | [Hooks](https://docs.grok.com/build/agents-window/hooks): a `beforeShellExecution` hook in `.cursor/hooks.json`, whose script answers `"permission": "ask"` | yes, with a script of the project's own |
| GitHub Copilot | [Hooks](https://docs.github.com/en/copilot/reference/hooks-reference): a `preToolUse` hook in `.github/hooks/*.json`, whose script answers `ask` (the cloud agent turns `ask` into a refusal: nobody is there to answer) | yes, with a script of the project's own, in a trusted folder |
| Gemini CLI | [Policy engine](https://geminicli.com/docs/reference/policy-engine.md): a rule with `decision = "ask_user"` and a `commandPrefix` or `commandRegex` | no: policies in the project's `.gemini/policies/` are not read today; the rule works from the user's own `~/.gemini/policies/` |

For Codex the rule file needs no script: the two commands are written one way, so a literal prefix can name them. Written from that page and not run on Codex, it would read:

```python
# .codex/rules/sdd.rules — the two commands that record the user's approval
prefix_rule(
    pattern = ["node", ["specs/.sdd/scripts/sdd.cjs", "./specs/.sdd/scripts/sdd.cjs"], "freeze"],
    decision = "prompt",
    justification = "A freeze records the user's approval of the spec set.",
    match = ["node specs/.sdd/scripts/sdd.cjs freeze --reason x --approved-by y"],
    not_match = ["node specs/.sdd/scripts/sdd.cjs verify"],
)
prefix_rule(
    pattern = ["node", ["specs/.sdd/scripts/sdd.cjs", "./specs/.sdd/scripts/sdd.cjs"], "transition", "--completed", "02"],
    decision = "prompt",
    justification = "The acceptance of a prototype is the user's.",
    match = ["node specs/.sdd/scripts/sdd.cjs transition --completed 02 --approved-by y"],
    not_match = ["node specs/.sdd/scripts/sdd.cjs transition --completed 03"],
)
```

Codex checks the `match` and `not_match` lines when it loads the file, and `codex execpolicy check --pretty --rules .codex/rules/sdd.rules -- node specs/.sdd/scripts/sdd.cjs freeze --reason x --approved-by y` says what a command gets. The script's path is matched as written: an absolute path, or backslashes, is another command to it.

Two of them can be named in the record. Gemini CLI's documentation says it sets `GEMINI_CLI` in the processes its shell starts, and Cursor's names `CURSOR_AGENT` as the variable a shell reads to tell that the agent runs it: an approval given under one of them reads `under Gemini CLI` or `under Cursor`, with nothing said about rules. Codex and Copilot document no such variable: a command they run is recorded as `no known agent`.

## What a rule cannot catch

A rule reads the text of the command the agent writes.

- So each of the two commands is written one way, and `sdd.cjs` refuses another order of its arguments: `freeze` right after the script, `transition --completed 02` right after the script, every other flag after. Every form the tool accepts holds the words a rule looks for.
- Not caught: the same command run by something else. A script or a package script that calls it, an alias, a variable that holds the script's name, `02` written in quotes. The stage contracts tell the agent not to do that (`WORKSPACE_ROUTING.md` §Core Rules), and an agent that does it anyway is not stopped by a rule.
- A prompt can appear for a command that is no approval, when its text holds the same words in the same order (a commit message that quotes one of the two commands). Answer it as any other prompt.
- `sdd.cjs preview` writes the page a freeze is approved on (`specs/logs/freeze-preview.html`). It freezes nothing and its text holds none of the words, so no rule asks about it. Its other name does hold them: `sdd.cjs freeze --dry-run` freezes nothing either, and an agent set to ask will ask about it. The stage contracts write `preview`.

## What is recorded

`freeze` writes into `specs/spec.lock.json`, and `transition --completed 02` into its row of `specs/logs/transitions.jsonl`, what the tool could see of how the command was run:

| Field of `approval` | Meaning |
|---|---|
| `terminal` | the command's input was a terminal: a person typed it, or an agent whose shell has one |
| `agent` | the agent whose variable was set in the environment (`claude-code`, `gemini-cli`, `cursor`), or `null` |
| `askRules` | whether that agent's rules were in the project's settings at that moment; `null` without an agent, or for one that has no shipped rules |

`sdd.cjs approvals` lists every approval with it, in words (`not in a terminal, under Claude Code, ask rules in place`), and the dashboard has a card for it. A re-freeze keeps the record of each earlier lock in `history`.

Beside `approval` a lock holds `preview`: when the page the user was shown before that freeze was written (`sdd.cjs preview`) and where the freeze kept it (`specs/logs/freeze-v<N>.html`). `sdd.cjs approvals` and the dashboard name the page with the approval while the file is there.

It is a fact for the reader and never a gate: it is outside the lock's hash, no transition reads it, and an approval given before the pipeline recorded it reads `not recorded`. What the tool cannot see is the prompt itself: `ask rules in place` says the agent was set to ask, not that somebody answered. Nor does it see the reading: a freeze is refused without a page of the exact content it locks, which says that the page was written, not that somebody read it. Two more limits of what it sees:

- A Git Bash window of its own (mintty) hides its terminal from a Windows program such as Node, so a command typed there is recorded as `in a Git Bash window (not told apart from a program)`. Windows Terminal, PowerShell, cmd and an editor's terminal are seen as terminals.
- `in a terminal, under <agent>` is one of two things: a person in a terminal that carries the agent's variable (Claude Code sets it in the terminals its editor extensions open), or the agent in a shell that has a terminal (Gemini CLI can give its commands one).
