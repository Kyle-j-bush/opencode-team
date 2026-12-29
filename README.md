# opencode-team

An independent plugin for the OpenCode desktop app that keeps a team of specialist workers for one long-running chat. This project is not affiliated with or endorsed by Anomaly or the OpenCode project.

You talk to a `coordinator`. It reuses workers by area, so each one builds up knowledge.

The tracking is written in [Blood](https://github.com/anomalyco/blood). TypeScript only connects it to OpenCode.

## What it does

| | |
|---|---|
| **Agents** | Adds `coordinator` (can't write code) and `reviewer` (no edit tools) |
| **Change notices** | A returning worker is told which of its files changed since it saw them |
| **`team` tool** | Lists workers: area, how full, which known files changed |
| **Scoreboard** | One line per task in `.plan/scoreboard.jsonl`: turns, tokens, context, time |
| **Research swarm** | `/swarm <question>` researches a question on the web and answers it in the chat |
| **Exploration swarm** | `/swarm-explore <question>` splits a codebase between agents and answers from the code |

## Research swarm

Run `/swarm <question>` in the OpenCode desktop app with GPT-6 Luna (`openai/gpt-6-luna`) and a Web Search provider connected, or [choose other ones](#settings). `/swarm-stop` stops the active run from the same chat and saves completed evidence.

| Command | Researchers | Each researcher | Research stops after |
|---|---|---|---|
| `/swarm <question>` | up to 10 | 8 searches, 7 minutes | 18 minutes |
| `/swarm --deep <question>` | up to 24 | 15 searches, 15 minutes | 45 minutes |
| `/swarm --quick <question>` | 1 | 4 searches, 4 minutes | 5 minutes |

These are limits, not targets. A simple question takes under a minute.

1. **Read the project.** If your question is about your own project, an agent reads it first and writes a brief: what it is, how it works and what looks weak. Open "Swarm: reading the project" to see it. If the files say the project lives in another folder, it reads that one, under your `external_directory` rules.
2. **Lead.** A lead agent works out what it needs to know, sends researchers in parallel, reads what they bring back and sends more until it has enough. If your question only says "this" or "it" without naming anything, it asks you first.
3. **Research.** Each researcher gets its own angle, such as failures and edge cases, forum complaints or how other fields do it. It searches many ways and reports what it found, what surprised it and what it did not follow up. The lead sends the next round after those. Researchers do not open pages: they work from what the search returns.
4. **Answer.** Another agent reads the lead's notes and every researcher's findings, and writes what it all means: the big picture, edge cases, disagreements and hunches. If your request is about your own project, it reads the project too. The answer appears in the chat with some of the places searched.

**Watching it.** Open "Research swarm" under the chat to see the lead think and send researchers, and open any researcher to see its searches and findings. Stopping one of them stops the whole swarm, like `/swarm-stop`. Stopping the chat itself does not.

**Steering it.** Type `/swarm-change` and say what to do differently: the lead takes it into account once the researchers that are working have finished. Give a folder instead to start over from that project.

Reports are private local text files in `$XDG_STATE_HOME/opencode/research-swarm/` (usually `~/.local/state/opencode/research-swarm/`). They hold the answer and, for each researcher, its searches, the pages that came up and what it wrote. Nothing in them is checked.

### Settings

Type `/swarm-settings` to choose the researcher model, the lead model, the search and the number of researchers. It lists whatever you have connected, so with GitHub Copilot, for example, you can pick its models. OpenCode has no Copilot web search, so choose another search. `/swarm-settings reset` forgets these choices.

You can also put `options` on the plugin's entry in `opencode.json`. Everything is optional, and what `/swarm-settings` saved goes over it.

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/team",
      "options": {
        "swarm": {
          "model": "openai/gpt-6-luna",          // researchers
          "adviser": "openai/gpt-6.2-sol#high",  // lead and answer; same as model if left out
          "search": ["exa", "parallel"],         // one provider or several, used in turn
          "researchers": 4,                      // sent at first by a plain /swarm, 1 to 12
          "deepResearchers": 8                   // the same for --deep
        }
      }
    }
  ]
}
```

- **Models** are written `provider/model` or `provider/model#variant`, as elsewhere in OpenCode. `model` reads the project and does the research. `adviser` leads it and writes the answer, so a stronger model there helps most. Without a variant, OpenAI models run at `high` effort (`xhigh` for the lead and with `--deep`); other providers use their default. A mistake stops `/swarm` with a message instead of falling back to another model. Claude models (`claude-agent/haiku` and the rest) work too. Claude Code tells every Claude agent your account email, project folder and git details; researchers cannot open pages, so a web page has no way to receive them.
- **Researchers:** `researchers` sets how many a plain `/swarm` sends in its first round, and `deepResearchers` the same for `--deep`. The lead may send as many again to follow up. Without them the lead chooses, up to 10, or 24 with `--deep`. `--quick` always sends one.
- **Search** without this setting follows OpenCode's own `websearch.provider`. If that is `"random"`, the swarm takes the available providers in turn. Claude's search (`claude-agent`) uses your Claude plan, so it is only used if you choose it, here or as OpenCode's own provider. It returns a written summary instead of page text. Researchers work from that summary.
- The `coordinator` and `reviewer` agents take their model from OpenCode's own `agents` setting.

### Prompt injection

Web pages can contain text written to hijack a model. No known method reliably detects that, so the swarm assumes a researcher can be fooled and limits what a fooled one can reach.

- **Researchers can only search.** They cannot read your files, run commands or change anything. They choose their own searches after reading pages, so a hostile page could trick one into putting what it knows into a search. Searches go to your search provider, not to the page's owner.
- **The lead can only send researchers,** and ask you a question before any research starts.
- **The agents that read your project cannot reach the web.** They have `read`, `glob` and `grep` inside the project. Hidden files (other than `.github`), files that usually hold secrets, such as `.env`, and everything in folders with such names are left out, as are links that lead to one or out of the project. A secret in any other file can be read.
- **The answer is cleaned.** Links and invisible characters are removed before it reaches the chat. A site's plain name can still appear.
- **The chat is then locked.** Until your next message, edits, commands, web access, subagents and other plugins' tools need your approval, in this chat and its subagents, even if your rules allow them or you chose "always". A message the chat sends itself does not count. Approving a command that starts another session, or runs OpenCode's own command line, gives it that much freedom, so read what it asks. A client set to approve everything by itself still does.

This does not stop a page from misleading you with bad advice, and nothing checks the answer against its sources.

Searches honor the chat's `websearch` permission; if it is set to ask, you see each query first. Queries go to your search provider. They can describe your project in general terms; the models are told to leave out names, paths and secrets, but nothing enforces that. The agents that read your project send what they read to their model provider. A project file cannot send them to your home folder, a hidden folder such as `~/.ssh`, or one named like a secret. No agent gets the originating chat or project instructions. Stopped runs save what was found without waking the chat.

### Rate limits

Without a connected account, search providers allow only a small anonymous quota. Connect one with `/connect`, or use several. A provider that refuses is rested while the others carry on. If all of them refuse, each search waits until the rest is over, about 60 seconds, and tries once more, then the researchers stop searching and write up what they have.

## Exploration swarm

Run `/swarm-explore <question>` in a project folder. Without a question it explains the project and what looks risky.

1. **Count.** The plugin lists the project's source files and their sizes. Under 8,000 lines, one agent reads it and answers.
2. **Map.** Otherwise the `adviser` model divides the code by what works together, one area for about every 12,000 lines. It is told if part of the project is in no area.
3. **Explore.** One `model` agent reads each area and reports how it works, what it connects to, what looks fragile and what it did not read.
4. **Check the joins.** The `adviser` model checks the reports against the code, above all where areas meet, and answers.

The agents only have `read`, `glob` and `grep` inside the project, with the same files left out as for `/swarm`, and no web. `/swarm-stop` stops it.

**Is it worth it?** Measured once, on 92,000 lines with two questions, against one agent using the `adviser` model: it took 5 minutes instead of 2 and about 2.7 times the tokens. Judges that did not know which answer was which preferred it all four times. It covered more (9 against 7 out of 10) but was no more accurate. That is a small sample, judged by a model.

## Layout

- `core/`: Blood. Team state and the scoreboard build to `bin/team-core`; cleaning the project brief, the report and the answer build to `bin/research-swarm`.
- `src/`: the OpenCode adapter and the agent prompts.

The adapter runs `team-core` once per event, passing JSON in and out (about 2.5 ms).

## Install

Needs [Bun](https://bun.sh) and Blood 0.0.25:

```sh
git clone https://github.com/Kyle-j-bush/opencode-team && cd opencode-team
curl -sSfL https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh | sh -s -- --version 0.0.25
bun install
bun run build
```

Add to `~/.config/opencode/opencode.json`, keeping the plugins you have:

```jsonc
{
  "plugins": ["/absolute/path/to/team"],
  "default_agent": "coordinator"
}
```

Open a new chat. Existing chats keep their agent.

## Develop

```sh
bun run test        # blood test and lint, build, then the adapter test
bun run typecheck
bun run report /path/to/project/.plan/scoreboard.jsonl
```

## In your project

- `.plan/team/`: one state file per worker, and `errors.log` if tracking fails. Git ignores it.
- `.plan/scoreboard.jsonl`: the scoreboard.

## Limits

- Files a worker reads or edits only through shell commands (`cat`, `sed`) aren't tracked.
- Workers belong to one chat.
- Moving a chat while the swarm is asking you something loses the question. Run `/swarm-stop`, then ask again.
- The scoreboard doesn't record whether tests passed.
- A worker that leaves a script running in the background is scored before the script ends.
- A compaction in the middle of a task makes its turn and token counts too low.
- A broad `allow` in your own OpenCode permissions overrides the coordinator's and reviewer's limits.
- The desktop app is the only one this is made for. Automated tests run OpenCode 2.6.7's server on macOS (Apple silicon) without the app window, so how things look on screen is checked by hand.
- Blood is pre-alpha.

## Next

1. Choose between resuming, forking and starting fresh, using these numbers
2. Handoff notes when a worker retires
3. A panel in the desktop app
