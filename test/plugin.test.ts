// Drives the plugin's hooks the way OpenCode does, against the real Blood binary. Needs `bun run build`.
import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin from "../src/index.ts"

test("tracks a worker from delegation to a change notice", async () => {
  const dir = mkdtempSync(join(tmpdir(), "team-"))
  const hooks: Record<string, (event: any) => Promise<void>> = {}
  let team: any
  let emit: (event: unknown) => void
  const sessions: Record<string, unknown> = {
    ses_chat: { id: "ses_chat", location: { directory: dir } },
    ses_w: { id: "ses_w", parentID: "ses_chat", location: { directory: dir } },
  }
  const step = { type: "assistant", time: { created: Date.now() }, tokens: { input: 9, output: 1, reasoning: 0, cache: { read: 0, write: 0 } } }

  const stop = (await plugin.setup({
    location: { directory: dir },
    agent: { transform: async () => {} },
    command: { transform: async () => {} },
    permission: { hook: async () => {} },
    storage: { get: async () => undefined },
    tool: {
      hook: async (name: string, hook: (event: any) => Promise<void>) => {
        const existing = hooks[name]
        hooks[name] = async (event) => {
          await existing?.(event)
          await hook(event)
        }
      },
      transform: async (change: any) => change({ add: (tool: any) => { if (tool.name === "team") team = tool } }),
    },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => sessions[sessionID],
      context: async () => [step],
      hook: async () => {},
    },
    event: {
      subscribe: async function* () {
        while (true) yield await new Promise((next) => (emit = next))
      },
    },
  } as never)) as () => void

  const after = (tool: string, sessionID: string, input: unknown, metadata: unknown = {}) =>
    hooks["execute.after"]!({ status: "completed", tool, sessionID, input, result: { metadata } })
  const list = async () => (await team.execute({}, { sessionID: "ses_chat" })).content as string

  writeFileSync(join(dir, "a.txt"), "one")
  await after("subagent", "ses_chat", { description: "stats", agent: "general", prompt: "go" }, { sessionID: "ses_w" })
  await after("read", "ses_w", { path: "a.txt" })
  await after("read", "ses_chat", { path: "a.txt" }) // the coordinator isn't a worker

  emit!({ type: "session.execution.succeeded", data: { sessionID: "ses_w" } })
  const board = join(dir, ".plan/scoreboard.jsonl")
  const written = () => (existsSync(board) ? readFileSync(board, "utf8") : "")
  for (let i = 0; i < 100 && !written().endsWith("\n"); i++) await Bun.sleep(20)
  expect(JSON.parse(written())).toMatchObject({ area: "stats", outcome: "succeeded", turns: 1, input: 9 })

  writeFileSync(join(dir, "a.txt"), "two")
  const resume = { tool: "subagent", sessionID: "ses_chat", input: { prompt: "again", sessionID: "ses_w" } }
  await hooks["execute.before"]!(resume)
  expect(resume.input.prompt).toStartWith("again\n\nTeam notice:")
  expect(resume.input.prompt).toContain("a.txt")

  await after("execute", "ses_w", { code: "" }, { toolCalls: [{ status: "completed", tool: "write", input: { path: "b.txt" } }] })
  const listed = await list()
  expect(listed).toContain("- stats (general) sessionID=ses_w")
  expect(listed).toContain("knows 2 files")
  expect(listed).toContain("changed since it looked: a.txt")
  expect(listed.match(/sessionID=/g)).toHaveLength(1)

  stop()
  rmSync(dir, { recursive: true, force: true })
})
