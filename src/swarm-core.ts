export type Source = { url: string; title: string; text: string }
/** What one researcher searched for, saw and saved. `source` is an index into `sources`. */
export type Finding = {
  lane: string
  searches: string[]
  sources: Source[]
  quotes: { source: number; quote: string }[]
  status: string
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

// Keep web content inert and fully visible: no terminal or bidirectional controls, and none of the invisible characters
// that can hide instructions from the person reading them.
export function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u2800\p{DI}\p{Cf}\p{Co}\p{Cs}]/gu, "")
}

/** Cleans every string in a JSON answer, so an invisible character cannot split a link to get it past the Blood core. */
export function cleanJson(answer: string): string {
  try {
    return JSON.stringify(JSON.parse(answer, (_key, value) => typeof value === "string" ? clean(value) : value))
  } catch {
    return ""
  }
}

const tracking = /^(?:utm_\w+|gclid|dclid|gbraid|wbraid|fbclid|msclkid|yclid|ttclid|twclid|igshid|srsltid|mc_[ce]id|_hs(?:enc|mi))$/i

/** The one form of a page's address, so that a quote finds the page it came from. */
export function sourceKey(address: string): string | undefined {
  const url = URL.parse(address)
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) return
  url.hash = ""
  for (const name of [...url.searchParams.keys()]) if (tracking.test(name)) url.searchParams.delete(name)
  return url.href.length > 2_000 ? undefined : url.href
}

// What a model may change when it copies: layout, markup marks and the shape of punctuation. Never a word.
function loose(text: string) {
  let out = ""
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    let char = text[i]!
    if (char === "*" || char === "`") continue
    // A list marker at the start of a line.
    if ((char === "-" || char === "•") && /(?:^|\n)[^\S\n]*$/.test(text.slice(Math.max(0, i - 20), i)) && /\s/.test(text[i + 1] ?? "")) continue
    if (/\s/.test(char)) char = " "
    else if ("‘’".includes(char)) char = "'"
    else if ("“”".includes(char)) char = '"'
    else if ("–—".includes(char)) char = "-"
    if (char === " " && (!out || out.endsWith(" "))) continue
    out += char
    at.push(i)
  }
  return { out, at }
}

/** The passage of `text` that a quote was copied from, in the text's own characters. */
export function findQuote(text: string, quote: string): string | undefined {
  const wanted = loose(quote).out.trim()
  if (!wanted) return
  const { out, at } = loose(text)
  const start = out.indexOf(wanted)
  if (start < 0) return
  const found = text.slice(at[start], at[start + wanted.length - 1]! + 1)
  // "⋯" joins separate passages, so a quote across it never appeared on the page.
  return found.includes("⋯") ? undefined : found
}

export function sourcesFrom(hits: readonly { url: string; title?: string; content?: string }[]): Source[] {
  const sources = new Map<string, Source>()
  for (const hit of hits) {
    const url = sourceKey(hit.url)
    if (!url || sources.has(url)) continue
    const text = clean(hit.content ?? "").trim().slice(0, 1_600)
    if (text.length < 24) continue
    sources.set(url, { url, title: clean(hit.title ?? new URL(url).hostname).replace(/\n/g, " ").slice(0, 180), text })
    if (sources.size === 6) break
  }
  return [...sources.values()]
}

/** Addresses without text, for a search that writes its own summary: nothing in it can be quoted as a page's words. */
export function linksFrom(hits: readonly { url: string; title?: string }[]): { url: string; title: string }[] {
  const links = new Map<string, { url: string; title: string }>()
  for (const hit of hits) {
    const url = sourceKey(hit.url)
    if (!url || links.has(url)) continue
    const title = clean(hit.title ?? "").replace(/\n/g, " ").replace(/^Summary of all results below, written by Claude \(top source: (.*)\)$/, "$1")
    links.set(url, { url, title: title.slice(0, 180) || new URL(url).hostname })
    if (links.size === 8) break
  }
  return [...links.values()]
}

/** Finds an HTTP status in an error or in what caused it. */
export function httpStatus(error: unknown): number | undefined {
  for (let item = error as any, depth = 0; item && depth < 6; item = item.cause ?? item.reason, depth++) {
    const status = Number(item.status ?? item.response?.status ?? String(item.message ?? "").match(/\b(?:HTTP|status(?: code)?[=:]?)\s+(\d{3})\b/i)?.[1])
    if (Number.isInteger(status) && status >= 400 && status <= 599) return status
  }
}
