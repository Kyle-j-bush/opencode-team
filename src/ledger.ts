// What each worker has seen, and what has changed since. No OpenCode imports, so it is easy to test.
import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { relative, resolve, sep } from "node:path"

export type Task = { startedAt: number; resumed: boolean; changed: number }

export type Worker = {
  id: string
  root: string
  parent: string
  area: string
  agent: string
  /** Absolute path to the content hash the worker last saw. "" means the file was gone. */
  files: { [path: string]: string }
  written: string[]
  context: number
  lastActive: number
  task?: Task
}

export function newWorker(id: string, root: string, parent: string): Worker {
  return { id, root, parent, area: "", agent: "", files: {}, written: [], context: 0, lastActive: Date.now() }
}

export function hashFile(path: string): string {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return ""
  return createHash("sha1").update(readFileSync(path)).digest("hex")
}

const IGNORED = new Set([".git", ".plan", "node_modules"])

/** The files a tool call read or changed, relative or absolute as the tool was given them. */
export function pathsFromTool(tool: string, input: unknown): string[] {
  const args = (input ?? {}) as { path?: unknown; patchText?: unknown }
  if (["read", "edit", "write"].includes(tool)) return typeof args.path === "string" ? [args.path] : []
  if (tool !== "patch" || typeof args.patchText !== "string") return []
  return [...args.patchText.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => m[1]!.trim())
}

export type Call = { tool: string; input: unknown }

/**
 * The file calls behind one tool call. A Code Mode script lists its own in the result metadata, which is the only
 * place Bun.file and Bun.write show up.
 */
export function fileCalls(tool: string, input: unknown, metadata?: unknown): Call[] {
  const calls: (Call & { status?: string })[] =
    tool === "execute" ? ((metadata as { toolCalls?: Call[] } | undefined)?.toolCalls ?? []) : [{ tool, input }]
  return calls.filter((c) => (c.status ?? "completed") === "completed" && pathsFromTool(c.tool, c.input).length)
}

export function remember(worker: Worker, calls: Call[], cwd: string) {
  for (const { tool, input } of calls) {
    for (const given of pathsFromTool(tool, input)) {
      const path = resolve(cwd, given)
      if (path.split(sep).some((part) => IGNORED.has(part))) continue
      if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) continue
      worker.files[path] = hashFile(path)
      if (tool !== "read" && !worker.written.includes(path)) worker.written.push(path)
    }
  }
  worker.lastActive = Date.now()
}

/** At the end of a turn, take in what the worker's own shell commands did to files it had edited. */
export function settle(worker: Worker) {
  for (const path of worker.written) worker.files[path] = hashFile(path)
  worker.lastActive = Date.now()
}

export function changedFiles(worker: Worker): string[] {
  return Object.entries(worker.files)
    .filter(([path, seen]) => hashFile(path) !== seen)
    .map(([path]) => path)
}

export function shortPath(path: string, root: string) {
  const short = relative(root, path)
  return short.startsWith("..") ? path : short
}

const LISTED = 20

export function notice(changed: string[], root: string): string | undefined {
  if (!changed.length) return
  const names = changed.slice(0, LISTED).map((path) => shortPath(path, root) + (hashFile(path) ? "" : " (deleted)"))
  const more = changed.length > LISTED ? ` and ${changed.length - LISTED} more` : ""
  return `Team notice: these files changed since you last saw them: ${names.join(", ")}${more}. Re-read what you need before relying on memory, and keep changes you did not make.`
}

export type Usage = { turns: number; input: number; output: number; cacheRead: number; cacheWrite: number; context: number }

type Message = {
  type?: string
  time?: { created?: unknown }
  tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
}

/** Totals for the assistant steps since `since`, and the size of the latest request. */
export function usage(messages: readonly unknown[], since: number): Usage {
  const total: Usage = { turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, context: 0 }
  for (const m of messages as readonly Message[]) {
    if (m.type !== "assistant" || !m.tokens) continue
    const t = m.tokens
    total.context = t.input + t.cache.read + t.cache.write + t.output
    if (Number(m.time?.created) < since) continue
    total.turns++
    total.input += t.input
    total.output += t.output + t.reasoning
    total.cacheRead += t.cache.read
    total.cacheWrite += t.cache.write
  }
  return total
}

/** Runs work for one key at a time, so parallel tool calls do not overwrite each other. */
export function serial() {
  const queues = new Map<string, Promise<unknown>>()
  return <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const next = (queues.get(key) ?? Promise.resolve()).then(work, work)
    queues.set(key, next.catch(() => {}))
    return next
  }
}
