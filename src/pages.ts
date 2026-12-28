import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"
import { clean, type Source } from "./swarm-core.ts"

// Joins passages that were not next to each other on the page. The Blood core rejects quotes that contain it.
const GAP = "\n⋯\n"
const MAX_BYTES = 3_000_000

const reserved = new BlockList()
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) reserved.addSubnet(net, bits, "ipv4")

/** Only ordinary internet addresses: a search result must not be able to reach this machine or its network. */
export function isPublicAddress(address: string) {
  if (isIP(address) === 4) return !reserved.check(address, "ipv4")
  // Global unicast is 2000::/3. That leaves out loopback, private, link-local and IPv4-mapped addresses.
  return isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !/^(?:2001:0*:|2001:db8:|2002:)/i.test(address)
}

type Options = {
  /** Asked before following a redirect. Adding or removing "www." stays on the same site. */
  check?: (url: string, sameSite: boolean) => Promise<boolean>
  get?: (url: URL, init: RequestInit) => Promise<Response>
  resolve?: (host: string) => Promise<{ address: string }[]>
}

const siteOf = (url: URL) => url.host.replace(/^www\./, "")

async function assertPublic(url: URL, resolve: NonNullable<Options["resolve"]>) {
  if (url.protocol !== "https:" || url.port || url.username || url.password) throw new Error("not a plain https page")
  const host = url.hostname.replace(/\.$/, "")
  if (isIP(host.replace(/^\[|\]$/g, "")) || !host.includes(".")) throw new Error("not a public site")
  // The address is looked up again when the page is fetched, so a site that changes its answer in between could still
  // reach a private address. What it returned would only be read by a worker without tools.
  const found = await resolve(host)
  if (!found.length || !found.every((item) => isPublicAddress(item.address))) throw new Error("not a public site")
}

/** Fetches one page as text. Every redirect is checked like the first address. */
export async function openPage(address: string, signal: AbortSignal, options: Options = {}): Promise<string> {
  const { check, get = fetch, resolve = (host) => lookup(host, { all: true }) } = options
  let url = new URL(address)
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol === "http:" && !url.port) url.protocol = "https:"
    await assertPublic(url, resolve)
    const response = await get(url, {
      redirect: "manual", signal, credentials: "omit",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; research-swarm)", Accept: "text/html,text/markdown,text/plain" },
    })
    const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null
    if (next) {
      await response.body?.cancel()
      const target = new URL(next, url)
      if (check && !await check(target.href, siteOf(target) === siteOf(url))) throw new Error("not allowed")
      url = target
      continue
    }
    const type = response.headers.get("content-type") ?? ""
    if (!response.ok || !/^(?:text\/(?:html|plain|markdown)|application\/xhtml\+xml)/i.test(type)) {
      await response.body?.cancel()
      throw new Error("not a readable page")
    }
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength
      if (size > MAX_BYTES) break
      chunks.push(chunk)
    }
    const body = new TextDecoder().decode(Buffer.concat(chunks))
    return /html/i.test(type) ? htmlText(body) : clean(body)
  }
  throw new Error("too many redirects")
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" }
const decode = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, dec, hex, name) => {
  if (name) return entities[name.toLowerCase()] ?? whole
  const code = dec ? Number(dec) : parseInt(hex, 16)
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " "
})

const invisible = /display:none|visibility:(?:hidden|collapse)|(?:opacity|font-size|max-height):(?:0+(?:\.0*)?|\.0+)[a-z%]*(?:;|!|$)|(?<![a-z-])(?:left|right|top|bottom|text-indent):-\d{3,}/i

// A plain scan, because a hostile page can make a pattern for comments take minutes.
function withoutComments(style: string) {
  let kept = ""
  for (let at = 0; ;) {
    const open = style.indexOf("/*", at)
    if (open < 0) return kept + style.slice(at)
    kept += style.slice(at, open)
    const close = style.indexOf("*/", open + 2)
    if (close < 0) return kept
    at = close + 2
  }
}

/**
 * Roughly what a reader would see. Scripts, menus and text hidden by an attribute or inline style are dropped, since that
 * is a common place for injections. Text hidden by a stylesheet is not recognized.
 */
export function htmlText(html: string): string {
  const visible = new HTMLRewriter()
    .on("script,style,noscript,template,svg,iframe,object,nav,footer,aside,form,select,[hidden]", { element: (element) => { element.remove() } })
    .on("[style]", { element: (element) => {
      const style = withoutComments(decode(element.getAttribute("style") ?? "")).replace(/\s+/g, "")
      if (invisible.test(style)) element.remove()
    } })
    .on("[aria-hidden]", { element: (element) => { if (element.getAttribute("aria-hidden")?.trim().toLowerCase() === "true") element.remove() } })
    .on("p,br,li,h1,h2,h3,h4,h5,h6,tr,div,section,article,pre,blockquote,dt,dd,title", { element: (element) => {
      element.before("\n")
      if (!element.selfClosing && element.tagName !== "br") element.after("\n")
    } })
    .on("td,th", { element: (element) => { element.before(" | ") } })
    .onDocument({ comments: (comment) => { comment.remove() } })
    .transform(html)
  return clean(decode(visible.replace(/<[^<>]*>/g, "")).replaceAll("⋯", "…"))
    .replace(/[^\S\n]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim()
}

/** The start of a page plus the parts that share most words with the topic, in page order. */
export function passages(text: string, topic: string, limit = 12_000): string {
  if (text.length <= limit) return text
  const blocks: string[] = []
  for (const line of text.split("\n")) {
    const last = blocks.at(-1)
    if (last !== undefined && last.length + line.length < 900) blocks[blocks.length - 1] = `${last}\n${line}`
    else for (let at = 0; at < line.length; at += 900) blocks.push(line.slice(at, at + 900))
  }
  const words = [...new Set(topic.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const lower = blocks.map((block) => block.toLowerCase())
  // A word found in few parts of the page says more about a part than one found everywhere.
  const weights = words.map((word) => 1 / (1 + lower.filter((block) => block.includes(word)).length))
  const scores = lower.map((block) => words.reduce((sum, word, i) => sum + (block.includes(word) ? weights[i]! : 0), 0))
  const kept = new Set([0])
  let size = blocks[0]!.length
  for (const i of blocks.keys().toArray().sort((a, b) => scores[b]! - scores[a]!)) {
    if (kept.has(i) || !scores[i] || size + blocks[i]!.length + GAP.length > limit) continue
    kept.add(i)
    size += blocks[i]!.length + GAP.length
  }
  return [...kept].sort((a, b) => a - b).map((i, at, all) => (at ? (all[at - 1] === i - 1 ? "\n" : GAP) : "") + blocks[i]).join("")
}

/** Replaces search snippets with page text for the first `count` results that open, from different sites where possible. */
export async function readPages(sources: Source[], count: number, topic: string, signal: AbortSignal, open = openPage): Promise<Source[]> {
  const site = (source: Source) => new URL(source.url).hostname
  const first = sources.filter((source, i) => sources.findIndex((other) => site(other) === site(source)) === i)
  const queue = [...first, ...sources.filter((source) => !first.includes(source))]
  const text = new Map<Source, string>()
  while (text.size < count && queue.length && !signal.aborted) {
    await Promise.all(queue.splice(0, count - text.size).map(async (source) => {
      const page = await open(source.url, AbortSignal.any([signal, AbortSignal.timeout(15_000)])).catch(() => "")
      // Shorter than the snippet means a consent wall or an app shell, not the article.
      if (page.length > Math.max(400, source.text.length)) text.set(source, passages(page, topic))
    }))
  }
  // The snippet stays in front: it may come from a part of the page that was not kept.
  return sources.map((source) => text.has(source) ? { ...source, text: `${source.text}${GAP}${text.get(source)}` } : source)
}