import { CLAUDE } from "./settings.ts"
import { clean, httpStatus, linksFrom, sourcesFrom, type Source } from "./swarm-core.ts"

type Hits = { providerID: string; results: Parameters<typeof sourcesFrom>[0] }
export type Ask = (query: string, providerID: string | undefined, signal: AbortSignal) => Promise<Hits>

const EMPTY = "search returned no usable excerpts"
const failed = (status?: number) => status ? `search failed (HTTP ${status})` : "search failed"
export const rateLimited = (status?: string) => status === failed(429)

async function pause(ms: number, signal: AbortSignal) {
  if (ms > 0 && !signal.aborted) await new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve() }
    signal.addEventListener("abort", done, { once: true })
  })
  signal.throwIfAborted()
}

/**
 * Paces searches and rests providers that refuse them. The default rest is OpenCode's own for a refusal without a
 * Retry-After, a header the plugin cannot see.
 */
export function createSearcher({ rest = 60_000, quotaRest = 15 * 60_000, spacing = 750 } = {}) {
  let nextAt = 0
  let turn = 0
  const rests = new Map<string, { until: number; status: number }>()
  const resting = (providerID?: string) => {
    const found = rests.get(providerID ?? "")
    return found && found.until > performance.now() ? found : undefined
  }
  return {
    /** Account problems may have been fixed since the last run, so only rate limits carry over. */
    newRun() {
      for (const [id, { status }] of rests) if (status !== 429) rests.delete(id)
    },
    /** Tries the providers in turn, starting with a different one each time. `undefined` is OpenCode's own choice. */
    async run(ask: Ask, query: string, providers: (string | undefined)[], signal: AbortSignal): Promise<{ sources: Source[]; links?: { url: string; title: string }[]; summary?: string; status: string }> {
      const start = turn++
      for (let waited = false; ; waited = true) {
        let status = providers.length ? failed() : "no web search provider is available"
        let answered = false
        for (const i of providers.keys()) {
          const providerID = providers[(start + i) % providers.length]
          const refused = resting(providerID)
          if (refused) {
            if (!answered) status = failed(refused.status)
            continue
          }
          const slot = Math.max(performance.now(), nextAt)
          nextAt = slot + spacing
          await pause(slot - performance.now(), signal)
          try {
            const { providerID: used, results } = await ask(query, providerID, signal)
            const links = used === CLAUDE ? linksFrom(results) : []
            const summary = clean(results.find((result) => result.content)?.content ?? "").trim().slice(0, 4_000)
            if (links.length) return { sources: [], links, summary, status: "ok" }
            const sources = used === CLAUDE ? [] : sourcesFrom(results)
            if (sources.length) return { sources, status: "ok" }
            answered = true
            status = EMPTY
          } catch (error) {
            signal.throwIfAborted()
            const code = httpStatus(error)
            if (!answered) status = failed(code)
            // Searches already under way are refused together. Only the first starts the rest, or it would never end.
            if (code && [401, 402, 403, 429, 432].includes(code) && !resting(providerID)) {
              rests.set(providerID ?? "", { until: performance.now() + (code === 429 ? rest : quotaRest), status: code })
            }
          }
        }
        const limits = providers.map(resting).filter((item) => item?.status === 429).map((item) => item!.until)
        if (answered || !limits.length) return { sources: [], status }
        // Every provider refused. Wait once; a second refusal means the quota is used up.
        if (waited) return { sources: [], status: failed(429) }
        // Timers can fire a little early, which would look like a second refusal.
        await pause(Math.min(...limits) - performance.now() + 10, signal)
      }
    },
  }
}