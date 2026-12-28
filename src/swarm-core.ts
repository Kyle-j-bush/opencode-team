import { homedir } from "node:os"
import { join } from "node:path"

export type Lane = { name: string; query: string; needs: string[] }
export type Source = { url: string; title: string; text: string }
export type Finding = {
  lane: string
  query: string
  needs: string[]
  sources: Source[]
  answer: string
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

// Package names tell the planner what "my project" is built with. Names that visibly belong to the project, a local
// source or a private registry are left out; a private package on the public registry cannot be recognized.
export async function dependencies(directory: string): Promise<string[]> {
  const manifest = await Bun.file(join(directory, "package.json")).json().catch(() => undefined)
  const scope = String(manifest?.name ?? "").match(/^@[^/]+\//)?.[0]
  const npmrc = await Promise.all([directory, homedir()].map((path) => Bun.file(join(path, ".npmrc")).text().catch(() => "")))
  const privateScopes = [...npmrc.join("\n").matchAll(/^\s*(@[^:\s]+):registry\s*=\s*(\S+)/gm)]
    .filter((match) => !match[2]!.includes("//registry.npmjs.org")).map((match) => `${match[1]}/`)
  if (scope) privateScopes.push(scope)
  return Object.entries({ ...manifest?.dependencies, ...manifest?.devDependencies })
    .filter(([name, version]) => /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name) && name.length <= 100
      // A colon or slash marks a workspace, file, Git or other non-registry package.
      && typeof version === "string" && !/[:/]/.test(version) && !privateScopes.some((prefix) => name.startsWith(prefix)))
    .map(([name]) => name)
    .slice(0, 60)
}
export function sourcesFrom(hits: readonly { url: string; title?: string; content?: string }[]): Source[] {
  const sources = new Map<string, Source>()
  for (const hit of hits) {
    const url = URL.parse(hit.url)
    if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) continue
    url.hash = ""
    for (const name of [...url.searchParams.keys()]) if (tracking.test(name)) url.searchParams.delete(name)
    if (url.href.length > 2_000 || sources.has(url.href)) continue
    const text = clean(hit.content ?? "").trim().slice(0, 1_600)
    if (text.length < 24) continue
    sources.set(url.href, { url: url.href, title: clean(hit.title ?? url.hostname).replace(/\n/g, " ").slice(0, 180), text })
    if (sources.size === 6) break
  }
  return [...sources.values()]
}

/** Finds an HTTP status in an error or in what caused it. */
export function httpStatus(error: unknown): number | undefined {
  for (let item = error as any, depth = 0; item && depth < 6; item = item.cause ?? item.reason, depth++) {
    const status = Number(item.status ?? item.response?.status ?? String(item.message ?? "").match(/\b(?:HTTP|status(?: code)?[=:]?)\s+(\d{3})\b/i)?.[1])
    if (Number.isInteger(status) && status >= 400 && status <= 599) return status
  }
}

/** Runs six lanes at a time. A free place is filled at once, so one slow lane does not hold up the rest. */
export async function collect(
  lanes: Lane[],
  signal: AbortSignal,
  laneTimeout: number,
  runLane: (lane: Lane, signal: AbortSignal) => Promise<Omit<Finding, "lane" | "query" | "needs">>,
): Promise<Finding[]> {
  const findings: Finding[] = []
  let next = 0
  const work = async () => {
    for (let i = next++; i < lanes.length; i = next++) {
      const { name: lane, query, needs } = lanes[i]!
      const base = { lane, query, needs }
      const empty: Finding = { ...base, sources: [], answer: "", status: "cancelled" }
      if (signal.aborted) {
        findings[i] = empty
        continue
      }
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(laneTimeout)])
      findings[i] = await runLane(lanes[i]!, deadline).then((result) => ({ ...base, ...result }), () => (
        { ...empty, status: signal.aborted ? "cancelled" : deadline.aborted ? "worker timed out" : "worker failed to start or finish" }
      ))
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
  return findings
}
