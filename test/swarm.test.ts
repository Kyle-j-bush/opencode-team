import { expect, test } from "bun:test"
import { blood, collect, sourcesFrom, type Lane, type Source } from "../src/swarm-core.ts"

test("research runs six lanes at a time and keeps successful lanes after failure", async () => {
  const { waves } = await blood<{ waves: Lane[][] }>({ op: "plan", question: "How did the halfpenny change?" })
  let active = 0
  let peak = 0
  const evidence = [{ url: "https://example.org/", title: "", text: "A source made a statement long enough to quote." }]
  const findings = await collect(waves, new AbortController().signal, async (lane) => {
    if (lane.id === 2) throw new Error("worker unavailable")
    active++
    peak = Math.max(active, peak)
    await Promise.resolve()
    active--
    return { sources: evidence, answer: "[]", status: "ok" }
  })
  expect(peak).toBe(6)
  expect(findings).toHaveLength(24)
  expect(findings[2]?.status).toBe("worker failed to start or finish")
  expect(findings.filter((item) => item.status === "ok")).toHaveLength(23)
})

test("cancelling a swarm prevents later waves from starting", async () => {
  const { waves } = await blood<{ waves: Lane[][] }>({ op: "plan", question: "A question" })
  const stop = new AbortController()
  let started = 0
  const findings = await collect(waves, stop.signal, async () => {
    started++
    await Promise.resolve()
    stop.abort()
    throw stop.signal.reason
  })
  expect(started).toBe(6)
  expect(findings.every((item) => item.status === "cancelled")).toBe(true)
})

test("search records reject code URLs and controls before reaching Luna", () => {
  const text = "This is a document containing enough words for a quote."
  const sources: Source[] = sourcesFrom([
    { url: "javascript:alert(1)", content: text },
    { url: "https://alice:secret@example.org/", content: text },
    { url: "https://example.org/#anchor", content: "\x1b\u202e" + text },
    { url: "https://example.org/", content: "Duplicate: " + text },
  ])
  expect(sources).toEqual([{ url: "https://example.org/", title: "example.org", text }])
})
