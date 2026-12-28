import type { Plugin } from "@opencode/plugin"

// Actions that only look at local files or talk to the user.
// The swarm's tools only work in its own researchers, which ask before they search or fetch.
const harmless = new Set(["read", "glob", "grep", "list", "todowrite", "question", "skill", "execute", "team", "external_directory",
  "swarm", "swarm_search", "swarm_read", "swarm_quote", "swarm_research", "swarm_ask", "swarm_brief", "swarm_advice"])
// Tools that always ask for permission themselves. `shell` is not one: it runs a plain `cd` without asking, even with a
// redirect that empties a file.
const asks = new Set([...harmless, "edit", "write", "patch", "webfetch", "websearch", "subagent"])
const PREFIX = "swarm-lock/"

/**
 * While a chat acts on recommendations written from web pages, anything that changes files, runs commands or reaches
 * the network needs the user's approval, whatever the chat's own rules allow. The user's next message lifts it.
 * Denials still win. A client that approves every request by itself also approves these.
 */
export async function approvalLock(ctx: Pick<Plugin.Context, "storage" | "permission" | "tool" | "session">, ownKey?: string) {
  type SessionID = Parameters<typeof ctx.session.get>[0]["sessionID"]
  const parents = new Map<string, string | undefined>()
  // Read from storage every time: each location runs its own copy of this plugin, and a chat can move between them.
  // Subagents of a locked chat are locked too. Failing to find out counts as locked.
  const isLocked = async (sessionID: string) => {
    try {
      for (let id: string | undefined = sessionID, depth = 0; id && depth < 20; depth++) {
        if (await ctx.storage.get(PREFIX + id)) return true
        if (!parents.has(id)) parents.set(id, (await ctx.session.get({ sessionID: id as SessionID })).parentID ?? undefined)
        id = parents.get(id)
      }
      return false
    } catch {
      return true
    }
  }

  // Every risky call is asked about below, in full. This only keeps the tool's own request, for a part of what was just
  // approved, from asking a second time. It must never answer the question below, or one approval would cover another
  // call. Code Mode can also run OpenCode commands without a tool call, so those are always asked about.
  const approved = new Map<string, { sessionID: string; action: string; text: string }>()
  await ctx.permission.hook("evaluate", async (event) => {
    // What the user's own /swarm asks for, which the chat's model has no part in.
    if (ownKey && event.metadata?.[ownKey]) return
    if (event.effect !== "allow" || harmless.has(event.action) || !await isLocked(event.sessionID)) return
    const seen = event.metadata?.swarmLock !== true && !event.resources.some((resource) => resource.startsWith("opencode api "))
      && [...approved.values()].some((call) => call.sessionID === event.sessionID && call.action === event.action
      && event.resources.every((resource) => call.text.includes(resource)))
    if (!seen) event.effect = "ask"
  })
  await ctx.tool.hook("execute.before", async (event) => {
    if (asks.has(event.tool) || !await isLocked(event.sessionID)) return
    const command = event.tool === "shell" ? (event.input as { command?: unknown } | undefined)?.command : undefined
    const text = typeof command === "string" ? command : "*"
    await ctx.permission.assert({
      sessionID: event.sessionID, agent: event.agent, action: event.tool, resources: [text],
      // What the user is asked to approve.
      metadata: { ...(event.input && typeof event.input === "object" ? event.input : { input: event.input }), swarmLock: true },
      source: { type: "tool", messageID: event.messageID, id: event.id },
    })
    approved.set(event.id, { sessionID: event.sessionID, action: event.tool, text })
  })
  await ctx.tool.hook("execute.after", (event) => { approved.delete(event.id) })
  await ctx.session.hook("prompt", async (event) => {
    // OpenCode marks messages that another session, or the chat itself, sent with a tool.
    if (event.metadata?.sessionOrigin !== undefined) return
    // An interrupted call never reaches the hook above.
    for (const [id, call] of approved) if (call.sessionID === event.sessionID) approved.delete(id)
    await ctx.storage.remove(PREFIX + event.sessionID)
  })

  return (sessionID: string) => ctx.storage.set(PREFIX + sessionID, true)
}