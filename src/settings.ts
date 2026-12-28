export type Model = { providerID: string; id: string; variant?: string }
export type Settings = { model: Model; adviser: Model; search?: string[]; researchers?: number; deepResearchers?: number }

/** OpenCode's Claude provider. Its search writes a summary where page text belongs, and its models cannot be used here. */
export const CLAUDE = "claude-agent"
const DEFAULT_MODEL = "openai/gpt-6-luna"

function parseModel(name: string, value: unknown): Model {
  const match = typeof value === "string" ? value.match(/^([^/\s]+)\/([^#\s]+)(?:#([^#\s]+))?$/) : undefined
  if (!match) throw new Error(`opencode-team: swarm.${name} must look like "openai/gpt-6-luna" or "openai/gpt-6-luna#high".`)
  // Claude Code adds the account's email, the folder and git details to every agent, and no plugin can stop it. A web
  // page could talk a researcher, or the lead that writes their tasks, into sending those out.
  if (match[1] === CLAUDE) throw new Error(`opencode-team: swarm.${name} cannot use ${CLAUDE} models, because Claude Code tells them your email and folder, which a web page could get them to leak.`)
  return { providerID: match[1]!, id: match[2]!, ...match[3] ? { variant: match[3] } : {} }
}

/** What /swarm-settings saved goes over the options in opencode.json. A saved `null` means "leave it out", even if the file sets it. */
export function withSaved(options: Readonly<Record<string, unknown>>, saved: unknown): Readonly<Record<string, unknown>> {
  if (!saved) return options
  const swarm = Object.entries({ ...options.swarm as object, ...saved as object }).filter(([, value]) => value !== null)
  return { ...options, swarm: Object.fromEntries(swarm) }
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
  return { ...base, search: [...new Set(search)] }
}