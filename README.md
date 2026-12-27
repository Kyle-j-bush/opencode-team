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
| **Research swarm** | `/swarm <question>` plans up to six targeted searches, then searches again only for topics left unanswered |

## Research swarm

Run `/swarm <question>` in OpenCode with GPT-6 Luna (`openai/gpt-6-luna`) and a Web Search provider connected. `/swarm-stop` stops the active run from the same chat and saves completed evidence.

| Command | First pass | Follow-up |
|---|---|---|
| `/swarm <question>` | up to 6 topics | up to 2 rounds, 18 searches in total |
| `/swarm --deep <question>` | up to 12 topics | up to 4 rounds, 60 searches in total |
| `/swarm --quick <question>` | 1 topic | none |

1. **Plan.** Luna splits the question into distinct topics and writes one search for each. It sees the question and the package names in the project's `package.json`, so a question about "my plugin" can name the right technology. Local packages, the project's own scope and scopes mapped to a private registry in `.npmrc` are left out; a private package on the public npm registry cannot be recognized. If planning fails, generic searches are used and the report says so.
2. **Search.** Each worker is a normal OpenCode child session that can make one built-in `websearch` call with its assigned query. It then reads bounded excerpts with no tools, picks exact quotes, and marks its topic answered, partial or missing.
3. **Fill gaps.** Each round gives unanswered topics one more search with a new query, and stops early when nothing is left to fill. `--deep` also looks for a second site behind every answer. The model writing those queries sees topics and fixed coverage labels, never page text, so a hostile page cannot write a query.
4. **Report.** Blood checks every quote against its source and keeps each distinct excerpt and counts each page once, ignoring tracking parameters, `www` and http/https differences. A tool-free turn adds a short synthesis with numbered references.

Planning, review and synthesis run at `high` reasoning effort, or `xhigh` with `--deep`, which also allows more time and a longer synthesis. The search turn runs at `low` because its query is already chosen. Searches honor the chat's `websearch` permission; if it is set to ask, you see the exact queries before each pass. Queries go to your search provider. Workers never get the originating chat or project instructions. Use a search provider that returns page excerpts; link-only results cannot be reviewed.

### Rate limits

Without a connected account, search providers allow only a small anonymous quota. Connect one with `/connect`, or set `"websearch": { "provider": "random" }` in `opencode.json` so OpenCode moves a refused search to another provider. That setting applies to every chat, and queries may then go to any available provider. It can pick Claude's search, which counts toward your Claude plan and returns a written summary; the swarm discards those and searches again.

If every provider refuses, the swarm pauses for 60 seconds and retries each refused search once. If that fails, it stops searching, saves what it has and says so.

Reports are private local text files in `$XDG_STATE_HOME/opencode/research-swarm/` (usually `~/.local/state/opencode/research-swarm/`). They list each topic, whether it was answered, and what was searched. "Answered" is a worker's judgment, and exact quotes establish provenance, not whether a source's claims are true.

On completion, the original chat resumes with the user's request, the counts, any topics left open, and a next step chosen from a fixed list. The report path is visible in the notification; the model never receives the raw report or synthesis. The chat acts only within the scope of the original request and its existing permissions. Cancelled runs save partial evidence without waking the chat.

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
bun run typecheck
bun run report /path/to/project/.plan/scoreboard.jsonl
```

## In your project

- `.plan/team/`: one state file per worker, and `errors.log` if tracking fails. Git ignores it.
- `.plan/scoreboard.jsonl`: the scoreboard.

## Limits

- Files a worker reads or edits only through shell commands (`cat`, `sed`) aren't tracked.
- Workers belong to one chat.
- The scoreboard doesn't record whether tests passed.
- A worker that leaves a script running in the background is scored before the script ends.
- A compaction in the middle of a task makes its turn and token counts too low.
- A broad `allow` in your own OpenCode permissions overrides the coordinator's and reviewer's limits.
- Blood is pre-alpha. Tested on macOS (Apple silicon) with OpenCode 2.6.7 from the command line and Claude Sonnet. Not tried in the desktop app.

## Next

1. Choose between resuming, forking and starting fresh, using these numbers
2. Handoff notes when a worker retires
3. A desktop panel
