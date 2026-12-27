import { homedir } from "node:os"
import { join } from "node:path"

export type Lane = { name: string; query: string }
export type Source = { url: string; title: string; text: string }
export type Finding = {
  lane: string
  query: string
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

// Keep search content inert in the plain-text report, including terminal and bidirectional controls.
export function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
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

export async function collect(
  waves: Lane[][],
  signal: AbortSignal,
  laneTimeout: number,
  runLane: (lane: Lane, signal: AbortSignal) => Promise<Omit<Finding, "lane" | "query">>,
): Promise<Finding[]> {
  const findings: Finding[] = []
  for (const wave of waves) {
    findings.push(...await Promise.all(wave.map(async (lane): Promise<Finding> => {
      const empty: Finding = { lane: lane.name, query: lane.query, sources: [], answer: "", status: "cancelled" }
      if (signal.aborted) return empty
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(laneTimeout)])
      try {
        return { lane: lane.name, query: lane.query, ...await runLane(lane, deadline) }
      } catch {
        return { ...empty, status: signal.aborted ? "cancelled" : deadline.aborted ? "worker timed out" : "worker failed to start or finish" }
      }
    })))
  }
  return findings
}
