import { expect, test } from "bun:test"
import { readSettings } from "../src/settings.ts"

test("models and search providers come from the plugin's options", () => {
  const luna = { providerID: "openai", id: "gpt-6-luna" }
  expect(readSettings()).toEqual({ model: luna, adviser: luna })
  expect(readSettings({ swarm: { model: "claude-agent/haiku", search: "claude-agent" } }).search).toEqual(["claude-agent"])
  expect(readSettings({ swarm: { model: "openrouter/deep/seek-v4#max", search: "exa" } })).toEqual({
    model: { providerID: "openrouter", id: "deep/seek-v4", variant: "max" }, adviser: { providerID: "openrouter", id: "deep/seek-v4", variant: "max" }, search: ["exa"],
  })
  expect(readSettings({ swarm: { adviser: "anthropic/claude-opus-5-5", search: ["exa", "parallel", "exa"] } })).toEqual({
    model: luna, adviser: { providerID: "anthropic", id: "claude-opus-5-5" }, search: ["exa", "parallel"],
  })
})

test("a mistake in the options is reported instead of ignored", () => {
  for (const [swarm, message] of [
    [{ model: "luna" }, "swarm.model"], [{ adviser: "" }, "swarm.adviser"], [{ models: "x/y" }, "unknown swarm setting models"],
    [{ search: [] }, "swarm.search"], ["fast", "must be an object"],
  ] as const) expect(() => readSettings({ swarm })).toThrow(message)
})
