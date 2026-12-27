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
| `/swarm <question>` | up to 6 topics | up to 6 searches |
| `/swarm --broad <question>` | up to 18 topics, six at a time | up to 6 searches |
| `/swarm --quick <question>` | 1 topic | none |

1. **Plan.** Luna splits the question into distinct topics and writes one search for each. It sees the question and the names of the registry packages in the project's `package.json`, so a question about "my plugin" can name the right technology. If planning fails, generic searches are used and the report says so.
2. **Search.** Each worker is a normal OpenCode child session that can make one built-in `websearch` call with its assigned query. It then reads bounded excerpts with no tools, picks exact quotes, and marks its topic answered, partial or missing.
3. **Fill gaps.** Topics that are not answered get one more search with a new query. The model writing those queries sees topics and fixed coverage labels, never page text, so a hostile page cannot write a query.
4. **Report.** Blood checks every quote against its source and counts each page and excerpt once, ignoring tracking parameters, `www` and http/https differences. A tool-free turn adds a short synthesis with numbered references.

Planning, review and synthesis run at `high` reasoning effort. The search turn runs at `low` because its query is already chosen. Searches honor the chat's `websearch` permission; if it is set to ask, you see the exact queries before each pass. Queries go to your search provider. Workers never get the originating chat or project instructions. Use a search provider that returns page excerpts; link-only results cannot be reviewed.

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
