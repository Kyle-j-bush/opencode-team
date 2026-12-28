import { expect, test } from "bun:test"
import { approvalLock } from "../src/lock.ts"

/** One plugin copy per location, all sharing storage, as in OpenCode. */
function server() {
  const stored = new Map<string, unknown>()
  const parents: Record<string, string> = { ses_child: "ses_chat", ses_grandchild: "ses_child" }
  let broken = false
  const location = async () => {
    const hooks: Record<string, (event: any) => unknown> = {}
    const prompts: any[] = []
    const hook = async (name: string, run: (event: any) => unknown) => { hooks[name] = run }
    const evaluate = async (sessionID: string, action: string, resources = ["*"], effect = "allow", metadata?: object) => {
      const event = { sessionID, action, resources, effect, metadata }
      await hooks.evaluate!(event)
      return event.effect
    }
    const lock = await approvalLock({
      storage: {
        get: async (key: string) => { if (broken) throw new Error("disk"); return stored.get(key) },
        set: async (key: string, value: unknown) => { stored.set(key, value) },
        remove: async (key: string) => { stored.delete(key) },
      },
      session: { hook, get: async ({ sessionID }: any) => ({ id: sessionID, parentID: parents[sessionID] }) },
      tool: { hook },
      permission: { hook, assert: async (input: any) => { if (await evaluate(input.sessionID, input.action, input.resources, "allow", input.metadata) === "ask") prompts.push(input) } },
    } as never)
    const call = (sessionID: string, tool: string, input: unknown, id = "call") => hooks["execute.before"]!({ sessionID, tool, input, id, messageID: "msg" })
    return { lock, hooks, prompts, evaluate, call }
  }
  return { location, stored, breakStorage: () => { broken = true } }
}

test("a locked chat and its subagents ask before anything risky, and nothing else changes", async () => {
  const chat = await (await server()).location()
  expect(await chat.evaluate("ses_chat", "shell")).toBe("allow")
  await chat.lock("ses_chat")
  for (const id of ["ses_chat", "ses_child", "ses_grandchild"]) {
    for (const action of ["shell", "edit", "webfetch", "websearch", "subagent", "some_mcp_tool"]) expect(await chat.evaluate(id, action)).toBe("ask")
    expect(await chat.evaluate(id, "read")).toBe("allow")
  }
  expect(await chat.evaluate("ses_chat", "shell", ["*"], "deny")).toBe("deny")
  expect(await chat.evaluate("ses_other", "shell")).toBe("allow")
})

test("a shell command or plugin tool that would not ask by itself is asked about once, showing what it does", async () => {
  const { lock, prompts, call, evaluate, hooks } = await server().location()
  await lock("ses_chat")
  await call("ses_chat", "shell", { command: "cd . > victim.txt" })
  expect(prompts).toMatchObject([{ action: "shell", resources: ["cd . > victim.txt"], metadata: { command: "cd . > victim.txt" } }])
  expect(await evaluate("ses_chat", "shell", ["cd . > victim.txt"])).toBe("allow")
  expect(await evaluate("ses_chat", "shell", ["rm -rf /"])).toBe("ask")
  expect(await evaluate("ses_chat", "edit", ["victim.txt"])).toBe("ask")
  hooks["execute.after"]!({ id: "call" })
  expect(await evaluate("ses_chat", "shell", ["cd . > victim.txt"])).toBe("ask")
  await call("ses_chat", "deploy", { target: "production" })
  expect(prompts[1]).toMatchObject({ action: "deploy", metadata: { target: "production" } })
  await call("ses_chat", "read", { path: "a" })
  await call("ses_other", "deploy", {})
  expect(prompts).toHaveLength(2)
})

test("approving one call never covers another, even while it runs or after it was interrupted", async () => {
  const { lock, prompts, call, evaluate, hooks } = await server().location()
  await lock("ses_chat")
  await call("ses_chat", "shell", { command: "rm -rf ./build && sleep 9" }, "first")
  await call("ses_chat", "shell", { command: "rm -rf .", swarmLock: false }, "second")
  await call("ses_chat", "deploy", { to: "staging" }, "third")
  await call("ses_chat", "deploy", { to: "production" }, "fourth")
  expect(prompts.map((prompt) => prompt.metadata.command ?? prompt.metadata.to)).toEqual(["rm -rf ./build && sleep 9", "rm -rf .", "staging", "production"])
  // Another chat's approval, and OpenCode's own commands, which Code Mode can run without a tool call.
  await lock("ses_other")
  expect(await evaluate("ses_other", "shell", ["rm -rf ."])).toBe("ask")
  await call("ses_chat", "shell", { command: "opencode api session.create" }, "fifth")
  expect(await evaluate("ses_chat", "shell", ["opencode api session.create"])).toBe("ask")
  // None of these calls finished. A new message forgets them.
  await hooks.prompt!({ sessionID: "ses_chat" })
  await lock("ses_chat")
  expect(await evaluate("ses_chat", "shell", ["rm -rf ."])).toBe("ask")
})

test("only the user's own message lifts the lock, in every location", async () => {
  const host = server()
  const [first, second] = [await host.location(), await host.location()]
  await first.lock("ses_chat")
  expect(await second.evaluate("ses_chat", "shell")).toBe("ask")
  await first.hooks.prompt!({ sessionID: "ses_chat", metadata: { sessionOrigin: { sessionID: "ses_chat" } } })
  await first.hooks.prompt!({ sessionID: "ses_other" })
  expect(await first.evaluate("ses_chat", "shell")).toBe("ask")
  await second.hooks.prompt!({ sessionID: "ses_chat" })
  expect(await first.evaluate("ses_chat", "shell")).toBe("allow")
  expect(host.stored.size).toBe(0)
})

test("a storage failure counts as locked", async () => {
  const host = server()
  const chat = await host.location()
  host.breakStorage()
  expect(await chat.evaluate("ses_chat", "shell")).toBe("ask")
})