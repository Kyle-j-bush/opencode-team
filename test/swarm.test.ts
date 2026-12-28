import { expect, test } from "bun:test"
import { findQuote, httpStatus, sourceKey, sourcesFrom, type Source } from "../src/swarm-core.ts"

test("a rate limit is recognized inside a wrapped error", () => {
  expect(httpStatus({ message: "Request failed", cause: { reason: { response: { status: 429 } } } })).toBe(429)
  expect(httpStatus(new Error("Web search rate limited (HTTP 429)"))).toBe(429)
  expect(httpStatus(new Error("offline"))).toBeUndefined()
})

test("search records reject code URLs and controls before reaching Luna", () => {
  const text = "This is a document containing enough words for a quote."
  const sources: Source[] = sourcesFrom([
    { url: "javascript:alert(1)", content: text },
    { url: "https://alice:secret@example.org/", content: text },
    // Invisible characters can spell out instructions that the user would not see when picking recommendations.
    { url: "https://example.org/#anchor", content: "\x1b\u202e\u200b\u{e0049}\u{e0067}\ufe0f\u3164\u180b\ufff0" + text },
    { url: "https://example.org/", content: "Duplicate: " + text },
  ])
  expect(sources).toEqual([{ url: "https://example.org/", title: "example.org", text }])
})

test("tracking parameters do not make a second source", () => {
  const content = "This is a document containing enough words for a quote."
  const sources = sourcesFrom([
    { url: "https://example.org/page?id=7&utm_source=feed&fbclid=abc", content },
    { url: "https://example.org/page?id=7", content },
    { url: "https://example.org/page?id=8", content },
  ])
  expect(sources.map((source) => source.url)).toEqual(["https://example.org/page?id=7", "https://example.org/page?id=8"])
})

test("a quote may differ from the page in layout but not in words", () => {
  const page = "Units should be:\n\n- **Consistent:** the same source keeps \`its\` ID\nacross runs.\n⋯\nAnother passage, far away."
  expect(findQuote(page, "Units should be: Consistent: the same source keeps its ID across runs.")).toBe(page.slice(0, page.indexOf("\n⋯")))
  expect(findQuote("It’s the “end” – really.", "It's the \"end\" - really.")).toBe("It’s the “end” – really.")
  expect(findQuote(page, "the same source keeps its name across runs")).toBeUndefined()
  expect(findQuote(page, "across runs. Another passage")).toBeUndefined()
  expect(findQuote(page, "  ")).toBeUndefined()
})

test("an address a researcher gives finds the page it came from", () => {
  expect(sourceKey("https://example.org/page?utm_source=x&id=7#part")).toBe("https://example.org/page?id=7")
  expect(sourceKey("HTTPS://Example.org")).toBe("https://example.org/")
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "https://a:b@example.org/", "not an address"]) expect(sourceKey(bad)).toBeUndefined()
})
