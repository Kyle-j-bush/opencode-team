import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { changedFiles, fileCalls, newWorker, notice, pathsFromTool, remember, serial, settle, usage, type Worker } from "../src/ledger.ts"

let dir: string
const file = (name: string, text: string) => writeFileSync(join(dir, name), text)
const worker = () => newWorker("ses_child", dir, "ses_parent")
const see = (w: Worker, tool: string, path: string) => remember(w, [{ tool, input: { path } }], dir)

beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "team-"))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("flags files that changed or were deleted after the worker saw them", () => {
  file("a.txt", "one")
  file("b.txt", "one")
  file("c.txt", "one")
  const w = worker()
  for (const path of ["a.txt", "b.txt", "c.txt"]) see(w, "read", path)
  expect(changedFiles(w)).toEqual([])
  file("a.txt", "two")
  unlinkSync(join(dir, "b.txt"))
  expect(changedFiles(w)).toEqual([join(dir, "a.txt"), join(dir, "b.txt")])
  expect(notice(changedFiles(w), dir)).toContain("a.txt, b.txt (deleted)")
})

test("a new timestamp with the same content is not a change", () => {
  file("a.txt", "one")
  const w = worker()
  see(w, "read", "a.txt")
  file("a.txt", "one")
  expect(changedFiles(w)).toEqual([])
  expect(notice(changedFiles(w), dir)).toBeUndefined()
})

test("settling takes in the worker's own later edits, but not to files it only read", () => {
  file("edited.txt", "one")
  file("read.txt", "one")
  const w = worker()
  see(w, "edit", "edited.txt")
  see(w, "read", "read.txt")
  file("edited.txt", "two")
  file("read.txt", "two")
  settle(w)
  expect(changedFiles(w)).toEqual([join(dir, "read.txt")])
})

test("ignores notes, git and dependencies, and directories", () => {
  const w = worker()
  for (const path of [".plan/x.md", ".git/config", "node_modules/a/i.js", "."]) see(w, "read", path)
  expect(w.files).toEqual({})
})

test("takes the file calls a Code Mode script made, leaving out failures", () => {
  const toolCalls = [
    { status: "completed", tool: "write", input: { path: "a.txt" } },
    { status: "error", tool: "read", input: { path: "b.txt" } },
    { status: "completed", tool: "shell", input: { command: "ls" } },
  ]
  expect(fileCalls("execute", { code: "" }, { toolCalls }).map((c) => c.tool)).toEqual(["write"])
  expect(fileCalls("execute", { code: "" }, undefined)).toEqual([])
  expect(fileCalls("read", { path: "a.txt" })).toHaveLength(1)
})

test("reads the paths out of a patch", () => {
  const patchText = "*** Begin Patch\n*** Update File: a.ts\n*** Move to: b.ts\n*** Add File: c.ts\n*** Delete File: d.ts\n*** End Patch"
  expect(pathsFromTool("patch", { patchText })).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"])
  expect(pathsFromTool("shell", { command: "cat a.ts" })).toEqual([])
})

test("totals only the steps of this task, and sizes the latest request", () => {
  const step = (created: number, input: number) => ({
    type: "assistant",
    time: { created },
    tokens: { input, output: 2, reasoning: 1, cache: { read: 100, write: 10 } },
  })
  const got = usage([step(1, 5), { type: "user" }, step(10, 7), step(11, 8)], 10)
  expect(got).toEqual({ turns: 2, input: 15, output: 6, cacheRead: 200, cacheWrite: 20, context: 120 })
})

test("runs work for one key in order, and survives a failure", async () => {
  const queue = serial()
  const seen: number[] = []
  const slow = queue("k", async () => {
    await Bun.sleep(10)
    seen.push(1)
    throw new Error("boom")
  })
  const next = queue("k", async () => void seen.push(2))
  await expect(slow).rejects.toThrow("boom")
  await next
  expect(seen).toEqual([1, 2])
})
