import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { Plugin } from "@opencode/plugin"
import { COORDINATOR, COORDINATOR_PERMISSIONS, REVIEWER, REVIEWER_PERMISSIONS } from "./agents.ts"
import { changedFiles, fileCalls, newWorker, notice, remember, serial, settle, shortPath, usage, type Worker } from "./ledger.ts"

type Delegation = { agent?: string; description?: string; prompt: string; sessionID?: string }

export default Plugin.define({
  id: "team",
  async setup(ctx) {
    const root = ctx.location.directory
    const queue = serial()
    const changedOnResume = new Map<string, number>()

    const load = async (id: string) => (await ctx.storage.get(`worker/${id}`)) as Worker | undefined

    /** All writes to a worker go through here, one at a time. */
    const update = (id: string, parent: string, change: (worker: Worker) => void | Promise<void>) =>
      queue(id, async () => {
        const worker = (await load(id)) ?? newWorker(id, root, parent)
        await change(worker)
        await ctx.storage.set(`worker/${id}`, worker)
      })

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

    // A returning worker is told what moved under it.
    await ctx.tool.hook("execute.before", async (event) => {
      if (event.tool !== "subagent") return
      const input = event.input as Delegation
      if (!input.sessionID) return
      const worker = await load(input.sessionID)
      if (!worker) return
      const changed = changedFiles(worker)
      changedOnResume.set(worker.id, changed.length)
      const text = notice(changed, root)
      if (text) event.input = { ...input, prompt: `${input.prompt}\n\n${text}` }
    })

    await ctx.tool.hook("execute.after", async (event) => {
      if (event.status !== "completed") return

      if (event.tool === "subagent") {
        const input = event.input as Delegation
        const child = (event.result.metadata as { sessionID?: string } | undefined)?.sessionID
        if (!child) return
        await update(child, event.sessionID, (worker) => {
          worker.area ||= input.description ?? ""
          worker.agent = input.agent ?? worker.agent
          worker.task = { startedAt: Date.now(), resumed: !!input.sessionID, changed: changedOnResume.get(child) ?? 0 }
          changedOnResume.delete(child)
        })
        return
      }

      const calls = fileCalls(event.tool, event.input, event.result.metadata)
      if (!calls.length) return
      const session = await ctx.session.get({ sessionID: event.sessionID })
      if (!session.parentID) return
      await update(session.id, session.parentID, (worker) => remember(worker, calls, session.location.directory))
    })

    /** A worker finished a turn: snapshot what it changed and add a line to the scoreboard. */
    const finish = async (id: string, outcome: string) => {
      const known = await load(id)
      if (!known || known.root !== root) return
      const messages = await ctx.session.context({ sessionID: id as never })
      await update(id, known.parent, async (worker) => {
        settle(worker)
        const task = worker.task
        const used = usage(messages, task?.startedAt ?? Date.now())
        worker.context = used.context
        if (!task) return
        delete worker.task
        await mkdir(join(root, ".plan"), { recursive: true })
        await appendFile(
          join(root, ".plan", "scoreboard.jsonl"),
          JSON.stringify({ at: new Date().toISOString(), worker: id, area: worker.area, agent: worker.agent, outcome, seconds: Math.round((Date.now() - task.startedAt) / 1000), resumed: task.resumed, changed: task.changed, ...used }) + "\n",
        )
      })
    }

    const stop = new AbortController()
    void (async () => {
      const types = ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"] as const
      for await (const event of ctx.event.subscribe({ types: [...types], signal: stop.signal })) {
        await finish(event.data.sessionID, event.type.split(".").at(-1)!).catch((error) =>
          console.error("team: could not record a finished worker", error),
        )
      }
    })().catch((error) => {
      if (!stop.signal.aborted) console.error("team: event stream ended", error)
    })

    const describe = async (parent: string) => {
      const workers: Worker[] = []
      let after: string | undefined
      do {
        const page = await ctx.storage.scan({ prefix: "worker/", after })
        workers.push(...page.entries.map((entry) => entry.value as unknown as Worker))
        after = page.next
      } while (after)
      const mine = workers.filter((w) => w.parent === parent).sort((a, b) => b.lastActive - a.lastActive)
      if (!mine.length) return "No workers yet in this chat."
      return mine
        .map((w) => {
          const changed = changedFiles(w).map((path) => shortPath(path, root))
          return [
            `- ${w.area || "unnamed"} (${w.agent || "worker"}) sessionID=${w.id}`,
            `  context: ${w.context ? Math.round(w.context / 1000) + "k tokens" : "unknown"}; knows ${Object.keys(w.files).length} files; ${w.task ? "working now" : "idle"}`,
            `  changed since it looked: ${changed.length ? changed.slice(0, 10).join(", ") : "nothing"}`,
          ].join("\n")
        })
        .join("\n")
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "team",
        description:
          "List the workers of this chat: area, sessionID, how full each is, and which of the files it knows have changed. Call it before delegating.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: false },
        execute: async (_input, context) => ({ content: await describe(context.sessionID) }),
      })
    })

    return () => stop.abort()
  },
})
