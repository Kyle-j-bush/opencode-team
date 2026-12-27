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
| **Research swarm** | `/swarm <question>` runs 24 Luna research lanes, six at a time |

## Research swarm

Run `/swarm <question>` in OpenCode with GPT-6 Luna (`openai/gpt-6-luna`) and a Web Search provider connected. Use `/swarm --quick <question>` for one worker. The command honors the chat's `websearch` permission. `/swarm-stop` stops the active run from the same chat and saves completed evidence.

Blood assigns the searches up front. Each Luna worker runs a normal OpenCode child-session turn with access to exactly one built-in `websearch` call, using only its assigned query. Search calls are spaced out to reduce provider throttling. After the search, the worker sees bounded excerpts and no tools. Workers get neither the originating chat nor project instructions. Use a search provider that returns page excerpts; link-only results cannot be reviewed.

Blood checks worker-selected quotes against the returned excerpts and deduplicates citations. A tool-free Luna turn adds a short synthesis with numbered references to the report. Reports are private local text files in `$XDG_STATE_HOME/opencode/research-swarm/` (usually `~/.local/state/opencode/research-swarm/`).

On completion, the original chat resumes with the user's request, a count, and a next step chosen from a fixed list. The report path is visible in the notification; the model never receives the raw report or synthesis. The chat acts only within the scope of the original request and its existing permissions. Cancelled runs save partial evidence without waking the chat. Exact quotes establish provenance, not whether a source's claims are true.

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
