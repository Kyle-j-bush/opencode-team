export type Lane = { id: number; name: string; query: string }
export type Source = { url: string; title: string; text: string }
export type Finding = {
  lane: string
  sources: Source[]
  answer: string
  status: "ok" | "no source text" | "search failed" | "review failed" | "cancelled"
}

const binary = new URL("../bin/research-swarm", import.meta.url)

export async function blood<T>(input: object): Promise<T> {
  const child = Bun.spawn([Bun.fileURLToPath(binary)], {
    cwd: import.meta.dir,
    env: {},
    timeout: 15_000,
    stdin: Buffer.from(JSON.stringify(input)),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [status, output, error] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  if (status !== 0) throw new Error(error.trim() || "Blood research core failed")
  return JSON.parse(output) as T
}

// Keep search content inert in the plain-text report, including terminal and bidirectional controls.
export function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
}

export function sourcesFrom(hits: readonly { url: string; title?: string; content?: string }[]): Source[] {
  const sources = new Map<string, Source>()
  for (const hit of hits) {
    const url = URL.parse(hit.url)
    if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) continue
    url.hash = ""
    if (url.href.length > 2_000 || sources.has(url.href)) continue
    const text = clean(hit.content ?? "").trim().slice(0, 1_600)
    if (text.length < 24) continue
    sources.set(url.href, { url: url.href, title: clean(hit.title ?? url.hostname).replace(/\n/g, " ").slice(0, 180), text })
    if (sources.size === 6) break
  }
  return [...sources.values()]
}

export async function collect(
  waves: Lane[][],
  signal: AbortSignal,
  search: (lane: Lane, signal: AbortSignal) => Promise<Source[]>,
  review: (lane: Lane, sources: Source[], signal: AbortSignal) => Promise<string>,
): Promise<Finding[]> {
  const findings: Finding[] = []
  for (const wave of waves) {
    findings.push(...await Promise.all(wave.map(async (lane): Promise<Finding> => {
      const empty: Finding = { lane: lane.name, sources: [], answer: "", status: "cancelled" }
      if (signal.aborted) return empty
      let sources: Source[]
      try {
        sources = await search(lane, AbortSignal.any([signal, AbortSignal.timeout(40_000)]))
      } catch {
        return { ...empty, status: signal.aborted ? "cancelled" : "search failed" }
      }
      if (signal.aborted) return empty
      if (!sources.length) return { ...empty, status: "no source text" }
      try {
        const answer = await review(lane, sources, AbortSignal.any([signal, AbortSignal.timeout(120_000)]))
        return { ...empty, sources, answer: answer.length <= 6_000 ? answer : "", status: "ok" }
      } catch {
        return { ...empty, status: signal.aborted ? "cancelled" : "review failed" }
      }
    })))
  }
  return findings
}
