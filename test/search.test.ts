import { expect, test } from "bun:test"
import { createSearcher, rateLimited, type Ask } from "../src/search.ts"

const hit = (providerID: string) => ({ providerID, results: [{ url: `https://${providerID}.example/`, content: "An excerpt that is long enough to quote." }] })
const refuse = (status: number) => Object.assign(new Error("refused"), { status })
const signal = new AbortController().signal

test("providers take turns, and one that refuses is rested while the others carry on", async () => {
  const searcher = createSearcher({ spacing: 0 })
  const asked: string[] = []
  const ask: Ask = async (_query, id) => {
    asked.push(id!)
    if (id === "a") throw refuse(429)
    return hit(id!)
  }
  for (let i = 0; i < 4; i++) expect((await searcher.run(ask, "q", ["a", "b", "c"], signal)).status).toBe("ok")
  expect(asked).toEqual(["a", "b", "b", "c", "b"])
})

test("when every provider refuses, all waiting searches are tried again after one rest", async () => {
  const searcher = createSearcher({ spacing: 5, rest: 120 })
  const start = performance.now()
  const ask: Ask = async (_query, id) => {
    if (performance.now() - start < 100) throw refuse(429)
    return hit(id!)
  }
  const results = await Promise.all(Array.from({ length: 6 }, () => searcher.run(ask, "q", ["a"], signal)))
  expect(results.map((result) => result.status)).toEqual(Array(6).fill("ok"))
})

test("a second refusal gives up as rate limited", async () => {
  let calls = 0
  const result = await createSearcher({ spacing: 0, rest: 10 }).run(async () => { calls++; throw refuse(429) }, "q", ["a"], signal)
  expect(rateLimited(result.status)).toBe(true)
  expect(calls).toBe(2)
})

test("a bad account is reported as that, without waiting, and is tried again in the next run", async () => {
  const searcher = createSearcher({ spacing: 0, rest: 5_000 })
  let fixed = false
  const ask: Ask = async (_query, id) => { if (!fixed) throw refuse(401); return hit(id!) }
  expect((await searcher.run(ask, "q", ["a"], signal)).status).toBe("search failed (HTTP 401)")
  expect((await searcher.run(ask, "q", ["a"], signal)).status).toBe("search failed (HTTP 401)")
  fixed = true
  searcher.newRun()
  expect((await searcher.run(ask, "q", ["a"], signal)).status).toBe("ok")
})

test("no results is not a refusal, Claude's summary is kept apart from sources and cancelling stops the wait", async () => {
  const searcher = createSearcher({ spacing: 0, rest: 5_000 })
  expect((await searcher.run(async () => ({ providerID: "a", results: [] }), "q", ["a"], signal)).status).toBe("search returned no usable excerpts")
  const claude = await searcher.run(async () => hit("claude-agent"), "q", [undefined], signal)
  expect(claude).toEqual({ sources: [], links: [{ url: "https://claude-agent.example/", title: "claude-agent.example" }], summary: "An excerpt that is long enough to quote.", status: "ok" })
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 20)
  await expect(searcher.run(async () => { throw refuse(429) }, "q", ["b"], stop.signal)).rejects.toThrow()
})