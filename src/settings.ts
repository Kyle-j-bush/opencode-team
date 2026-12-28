export type Model = { providerID: string; id: string; variant?: string }
export type Settings = { model: Model; adviser: Model; search?: string[]; researchers?: number; deepResearchers?: number }

/** This provider puts a model-written summary where page text belongs, so nothing in it can be quoted as a source. */
export const SUMMARY_PROVIDER = "claude-agent"
const DEFAULT_MODEL = "openai/gpt-6-luna"

function parseModel(name: string, value: unknown): Model {
  const match = typeof value === "string" ? value.match(/^([^/\s]+)\/([^#\s]+)(?:#([^#\s]+))?$/) : undefined
  if (!match) throw new Error(`opencode-team: swarm.${name} must look like "openai/gpt-6-luna" or "openai/gpt-6-luna#high".`)
  // OpenCode 2.6 gives Claude its own prompt and the project's instructions, whatever a plugin sets instead.
  if (match[1] === "claude-agent") throw new Error(`opencode-team: swarm.${name} cannot use claude-agent models yet, because OpenCode does not pass them the swarm's instructions.`)
  return { providerID: match[1]!, id: match[2]!, ...match[3] ? { variant: match[3] } : {} }
}

/** Reads the plugin's `options.swarm` from opencode.json. A mistake is an error, not a silent fallback to another model. */
export function readSettings(options: Readonly<Record<string, unknown>> = {}): Settings {
  const swarm = (options.swarm ?? {}) as Record<string, unknown>
  if (typeof swarm !== "object" || Array.isArray(swarm)) throw new Error("opencode-team: swarm must be an object.")
  const unknown = Object.keys(swarm).filter((name) => !["model", "adviser", "search", "researchers", "deepResearchers"].includes(name))
  if (unknown.length) throw new Error(`opencode-team: unknown swarm setting ${unknown.join(", ")}. Use model, adviser, search, researchers or deepResearchers.`)
  const model = parseModel("model", swarm.model ?? DEFAULT_MODEL)
  const adviser = swarm.adviser === undefined ? model : parseModel("adviser", swarm.adviser)
  const count = (name: "researchers" | "deepResearchers") => {
    const value = swarm[name]
    if (value === undefined) return {}
    if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12) return { [name]: value }
    throw new Error(`opencode-team: swarm.${name} must be a whole number from 1 to 12.`)
  }
  const base = { model, adviser, ...count("researchers"), ...count("deepResearchers") }
  if (swarm.search === undefined) return base
  const search = [swarm.search].flat()
  if (!search.length || !search.every((id): id is string => typeof id === "string" && /^[\w.-]+$/.test(id))) {
    throw new Error('opencode-team: swarm.search must be a provider ID such as "exa", or a list of them.')
  }
  if (search.includes(SUMMARY_PROVIDER)) throw new Error(`opencode-team: swarm.search cannot use ${SUMMARY_PROVIDER}, which returns summaries instead of page text.`)
  return { ...base, search: [...new Set(search)] }
}