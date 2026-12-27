import type { Plugin } from "@opencode/plugin"

// Actions that only look at local files or talk to the user.
const harmless = new Set(["read", "glob", "grep", "list", "todowrite", "question", "skill", "execute", "team", "external_directory"])
// Tools that ask for permission themselves, so the check below would only ask twice.
const asks = new Set([...harmless, "edit", "write", "patch", "apply_patch", "shell", "webfetch", "websearch", "subagent"])
const PREFIX = "swarm-lock/"

/**
 * While a chat acts on recommendations written from web pages, anything that changes files, runs commands or reaches
 * the network needs the user's approval, whatever the chat's own rules allow. The user's next message lifts it.
 * Denials still win. A client that approves every request by itself also approves these.
 */
export async function approvalLock(ctx: Plugin.Context) {
  type SessionID = Parameters<typeof ctx.session.get>[0]["sessionID"]
  // Kept in storage so that reloading the plugin does not lift a lock.
  const locked = new Set<string>()
  for (let after: string | undefined; ;) {
    const page = await ctx.storage.scan({ prefix: PREFIX, ...after ? { after } : {} })
    for (const entry of page.entries) locked.add(entry.key.slice(PREFIX.length))
    if (!page.next) break
    after = page.next
  }
  const parents = new Map<string, string | undefined>()
  // Subagents of a locked chat are locked too.
  const isLocked = async (sessionID: string) => {
    if (!locked.size) return false
    for (let id: string | undefined = sessionID, depth = 0; id && depth < 20; depth++) {
      if (locked.has(id)) return true
      if (!parents.has(id)) parents.set(id, (await ctx.session.get({ sessionID: id as SessionID })).parentID ?? undefined)
      id = parents.get(id)
    }
    return false
  }

  await ctx.permission.hook("evaluate", async (event) => {
    if (event.effect !== "allow" || harmless.has(event.action)) return
    // Failing to find out counts as locked.
    if (await isLocked(event.sessionID).catch(() => true)) event.effect = "ask"
  })
  // Plugin and MCP tools may not ask at all.
  await ctx.tool.hook("execute.before", async (event) => {
    if (asks.has(event.tool) || !await isLocked(event.sessionID).catch(() => true)) return
    await ctx.permission.assert({ sessionID: event.sessionID, agent: event.agent, action: event.tool, resources: ["*"] })
  })
  await ctx.session.hook("prompt", async (event) => {
    if (!locked.delete(event.sessionID)) return
    await ctx.storage.remove(PREFIX + event.sessionID)
  })

  return async (sessionID: string) => {
    locked.add(sessionID)
    await ctx.storage.set(PREFIX + sessionID, true)
  }
}