# opencode-team

An independent OpenCode plugin that keeps a team of specialist workers for one long-running chat. This project is not affiliated with or endorsed by Anomaly or the OpenCode project.

You talk to a `coordinator`. It reuses workers by area, so each one builds up knowledge.

The tracking is written in [Blood](https://github.com/anomalyco/blood). TypeScript only connects it to OpenCode.

## What it does

| | |
|---|---|
| **Agents** | Adds `coordinator` (can't write code) and `reviewer` (no edit tools) |
| **Change notices** | A returning worker is told which of its files changed since it saw them |
| **`team` tool** | Lists workers: area, how full, which known files changed |
| **Scoreboard** | One line per task in `.plan/scoreboard.jsonl`: turns, tokens, context, time |
| **Research swarm** | `/swarm <question>` researches a question on the web and turns it into recommendations you choose from |

## Research swarm

Run `/swarm <question>` in OpenCode with GPT-6 Luna (`openai/gpt-6-luna`) and a Web Search provider connected, or [choose other ones](#settings). `/swarm-stop` stops the active run from the same chat and saves completed evidence.

| Command | First pass | Follow-up | Full pages |
|---|---|---|---|
| `/swarm <question>` | up to 6 topics | up to 2 rounds, 18 searches in total | when a worker asks |
| `/swarm --deep <question>` | up to 12 topics | up to 4 rounds, 60 searches in total | 3 per search, more when a worker asks |
| `/swarm --quick <question>` | 1 topic | none | when a worker asks |

1. **Read the project.** If your question is about your own project, a worker reads it first and writes a short brief: what it is, what it already does and what looks weak. The searches are planned from that. If the files say the project lives in another folder, it reads that one, under your `external_directory` rules. The brief appears in the chat and nothing waits for you.
2. **Plan.** The model splits the question into distinct topics. For each it writes one search and a checklist of what the answer must state. It sees the question, the brief and the package names in the project's `package.json`, so a question about "my plugin" can name the right technology. Local packages, the project's own scope and scopes mapped to a private registry in `.npmrc` are left out; a private package on the public npm registry cannot be recognized. If planning fails, generic searches are used and the report says so. If the question only says "this" or "it" without naming anything, the chat asks what you mean before searching.
3. **Search and read.** Six topics run at a time. `--deep` also opens the best results and keeps the parts about the topic, without scripts, menus or text hidden in the page's HTML. A worker with no tools then picks exact quotes. It can ask once per search to read up to two results in full, flag a checklist point that is only weakly supported, or suggest a lead nobody asked about.
4. **Grade and fill gaps.** A separate worker grades all evidence against the checklists. Each round gives unfinished topics one more search, aimed at what is still missing or was flagged as weak, and stops early when nothing is left to fill. `--deep` also looks for a second site behind every answer.
5. **Advise.** Blood checks every quote against its source, keeps each distinct excerpt and counts each page once. An adviser turns the evidence into a short answer and recommendations: what to do, why, how to check it and how sure it is. If your request is about your own project, it reads the project too.
6. **You pick.** A pop-up shows the short answer, the recommendations and up to three leads. Tick what the chat may use, and it continues your request with those. If you tick the short answer, the chat is told to start its reply with it. Leads have not been searched; tick one to have the chat look into it. Close the pop-up to share nothing.

To steer a run, type `/swarm-change` and say what to do differently, or give the folder to read. It plans again with that. This works until the first searches are done.

While it runs, an idle chat gets a short line at each stage, and OpenCode lists the running workers under the chat like any other subagents, for example "Topic 2 of 6". Stopping one of them there stops the whole swarm, like `/swarm-stop`. Stopping the chat itself does not. If a model request fails for a moment, it is tried up to three more times.

Reports are private local text files in `$XDG_STATE_HOME/opencode/research-swarm/` (usually `~/.local/state/opencode/research-swarm/`). They hold the recommendations, each topic with what is still open, what was searched, and the quotes. Exact quotes establish where a claim came from, not whether it is true.

### Settings

Put `options` on the plugin's entry in `opencode.json`. Everything is optional.

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/team",
      "options": {
        "swarm": {
          "model": "openai/gpt-6-luna",          // plans, reads and grades
          "adviser": "openai/gpt-6-luna#xhigh",  // writes the recommendations; same as model if left out
          "search": ["exa", "parallel"]          // one provider or several, used in turn
        }
      }
    }
  ]
}
```

- **Models** are written `provider/model` or `provider/model#variant`, as elsewhere in OpenCode. Without a variant, OpenAI models run at `high` effort, or `xhigh` with `--deep`; other providers use their default. A mistake stops `/swarm` with a message instead of falling back to another model. Models from `claude-agent` do not work yet, because OpenCode 2.6 does not pass them the swarm's instructions.
- **Search** without this setting follows OpenCode's own `websearch.provider`. If that is `"random"`, the swarm takes the available providers in turn. Claude's search is always skipped, because it returns a written summary instead of page text.
- The `coordinator` and `reviewer` agents take their model from OpenCode's own `agents` setting.

### Prompt injection

Web pages can contain text written to hijack a model. No known method reliably detects that, so the swarm assumes a model that reads web text can be fooled and limits what it can do.

- **Workers have no tools.** The models that write search queries never see page text. The grader does, but can only answer with checklist numbers. Workers point at pages and weak points by number too. A lead is in a worker's own words, so it goes only to you, and nothing searches for it unless you tick it.
- **The brief writer and the adviser can only read.** They have `read`, `glob` and `grep` inside the project, not the web, a shell or edits. Hidden files (other than `.github`), files that usually hold secrets, such as `.env`, and everything in folders with such names are left out of both reading and searching. So are links that lead to one or out of the project. A secret in any other file can be read.
- **You see what the chat gets.** Only what you pick reaches it, exactly as shown, with links and invisible characters removed. A site's plain name can still appear.
- **The chat is then locked.** Until your next message, edits, commands, web access, subagents and other plugins' tools need your approval, in this chat and its subagents, even if your rules allow them or you chose "always". A message the chat sends itself does not count. Approving a command that starts another session, or runs OpenCode's own command line, gives it that much freedom, so read what it asks. A client set to approve everything by itself still does.
- **Pages come only from the public internet,** over `https`. Addresses on your machine or network are refused, including after a redirect, and redirects follow your `webfetch` rules. If those would ask about another site, the page is skipped.

This does not stop a page from misleading you with bad advice, so check the listed sites. `bun run test:attacks` runs a real OpenCode with a fake model that obeys every injected instruction, and fails if any of it gets through.

Searches and pages honor the chat's `websearch` and `webfetch` permissions; if they are set to ask, you see the exact queries and addresses first. Queries go to your search provider. They can reflect the brief, so they may describe your project in general terms; the models are told to leave out names, paths and secrets, but nothing enforces that. The brief writer and the adviser send the project files they read to their model provider. A project file cannot send them to your home folder, a hidden folder such as `~/.ssh`, or one named like a secret. Workers never get the originating chat or project instructions. Cancelled runs save partial evidence without waking the chat.

### Rate limits

Without a connected account, search providers allow only a small anonymous quota. Connect one with `/connect`, or use several. A provider that refuses is rested while the others carry on. If all of them refuse, each search waits until the rest is over, about 60 seconds, and tries once more, then stops searching, saves what it has and says so.

## Layout

- `core/`: Blood. Team state and the scoreboard build to `bin/team-core`; swarm planning and evidence validation build to `bin/research-swarm`.
- `src/`: the OpenCode adapter and the agent prompts.

The adapter runs `team-core` once per event, passing JSON in and out (about 2.5 ms).

## Install

Needs [Bun](https://bun.sh) and Blood 0.0.25:

```sh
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
bun run test:attacks  # prompt-injection tests in an isolated OpenCode, needs `opencode` on PATH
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
- Blood is pre-alpha. Tested on macOS (Apple silicon) with OpenCode 2.6.7 from the command line and Claude Sonnet. Not tried in the desktop app.

## Next

1. Choose between resuming, forking and starting fresh, using these numbers
2. Handoff notes when a worker retires
3. A desktop panel
