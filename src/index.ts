// Everything the plugin tracks and decides is in the Blood program in ../core. This file only hands it OpenCode's
// events and passes its answers back.
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { Plugin } from "@opencode/plugin"
import { COORDINATOR, COORDINATOR_PERMISSIONS, REVIEWER, REVIEWER_PERMISSIONS } from "./agents.ts"
import { isSwarmAgent, registerSwarm } from "./swarm.ts"

const CORE = join(import.meta.dir, "../bin/team-core")

type Delegation = { agent?: string; description?: string; prompt: string; sessionID?: string }
type Reply = { notice: string; text: string }

function run(request: Record<string, unknown>) {
  return new Promise<Reply>((done, fail) => {
    const child = spawn(CORE, [], { stdio: ["pipe", "pipe", "pipe"], timeout: 15_000 })
    let out = ""
    let err = ""
    child.stdout.setEncoding("utf8").on("data", (chunk) => (out += chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk) => (err += chunk))
    child.stdin.on("error", () => {}) // it exited early, and "close" reports why
    child.on("error", fail)
    child.on("close", (code) => {
      if (code === 0) done(JSON.parse(out))
      else fail(new Error(err.trim() || `team-core exited ${code}`))
    })
    child.stdin.end(JSON.stringify(request))
  })
}

export default Plugin.define({
  id: "team",
  async setup(ctx) {
    if (!existsSync(CORE)) throw new Error(`team: ${CORE} is missing. Run \`bun run build\` in the plugin folder.`)
    const root = ctx.location.directory

    /** Tracking must never fail the call it watches. OpenCode doesn't keep plugin logs, so failures go in a file. */
    const quietly = async (work: () => Promise<unknown>) => {
      try {
        await work()
      } catch (error) {
        console.error("team:", error)
        const log = join(root, ".plan/team")
        await mkdir(log, { recursive: true })
          .then(() => appendFile(join(log, "errors.log"), `${new Date().toISOString()} ${error}\n`))
          .catch(() => {})
      }
    }

    await ctx.agent.transform((editor) => {
      editor.update("coordinator", (agent) => {
        agent.description = "Plans, hands work to specialist workers and checks the results."
        agent.mode = "primary"
        agent.system = COORDINATOR
        agent.permissions.push(...COORDINATOR_PERMISSIONS)
      })
      editor.update("reviewer", (agent) => {
        agent.description = "Fresh-eyes review of a change for bugs. Can't edit files."
        agent.mode = "subagent"
        agent.system = REVIEWER
        agent.permissions.push(...REVIEWER_PERMISSIONS)
      })
    })

    await ctx.tool.hook("execute.before", (event) =>
      quietly(async () => {
        if (event.tool !== "subagent") return
        const input = event.input as Delegation
        if (!input.sessionID) return
        const { notice } = await run({ op: "resume", root, worker: input.sessionID })
        if (notice) event.input = { ...input, prompt: `${input.prompt}\n\n${notice}` }
      }),
    )

    await ctx.tool.hook("execute.after", (event) =>
      quietly(async () => {
        if (event.status !== "completed" || isSwarmAgent(event.agent)) return

        if (event.tool === "subagent") {
          const input = event.input as Delegation
          const worker = (event.result.metadata as { sessionID?: string } | undefined)?.sessionID
          if (!worker) return
          await run({ op: "delegated", root, worker, parent: event.sessionID, area: input.description, agent: input.agent, resumed: !!input.sessionID })
          return
        }

        const session = await ctx.session.get({ sessionID: event.sessionID })
        if (!session.parentID) return
        await run({ op: "touched", root, worker: session.id, parent: session.parentID, cwd: session.location.directory, tool: event.tool, input: event.input, metadata: event.result.metadata })
      }),
    )

    const finished = async (id: string, outcome: string) => {
      const session = await ctx.session.get({ sessionID: id as never })
      if (!session.parentID || isSwarmAgent(session.agent)) return
      const messages = (await ctx.session.context({ sessionID: id as never })) as readonly {
        type: string
        tokens?: unknown
        time?: { created?: unknown }
      }[]
      await run({ op: "finished", root, worker: id, outcome, messages: messages.map((m) => ({ type: m.type, tokens: m.tokens, created: Number(m.time?.created) })) })
    }

    const stop = new AbortController()
    void quietly(async () => {
      const types = ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"] as const
      for await (const event of ctx.event.subscribe({ types: [...types], signal: stop.signal })) {
        await quietly(() => finished(event.data.sessionID, event.type.split(".").at(-1)!))
      }
    })

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "team",
        description:
          "List the workers of this chat: area, sessionID, how full each is, and which of the files it knows have changed. Call it before delegating.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: false },
        execute: async (_input, context) => ({ content: (await run({ op: "team", root, parent: context.sessionID })).text }),
      })
    })

    const stopSwarm = await registerSwarm(ctx)
    return async () => {
      stop.abort()
      await stopSwarm()
    }
  },
})
