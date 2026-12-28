import { expect, test } from "bun:test"
import { readSettings, withSaved } from "../src/settings.ts"

test("models and search providers come from the plugin's options", () => {
  const luna = { providerID: "openai", id: "gpt-6-luna" }
  expect(readSettings()).toEqual({ model: luna, adviser: luna })
  expect(readSettings({ swarm: { search: "claude-agent" } }).search).toEqual(["claude-agent"])
  expect(readSettings({ swarm: { model: "openrouter/deep/seek-v4#max", search: "exa" } })).toEqual({
    model: { providerID: "openrouter", id: "deep/seek-v4", variant: "max" }, adviser: { providerID: "openrouter", id: "deep/seek-v4", variant: "max" }, search: ["exa"],
  })
  expect(readSettings({ swarm: { adviser: "anthropic/claude-opus-5-5", search: ["exa", "parallel", "exa"] } })).toEqual({
    model: luna, adviser: { providerID: "anthropic", id: "claude-opus-5-5" }, search: ["exa", "parallel"],
  })
})

test("saved choices go over the options, and a saved null leaves a setting out", () => {
  const options = { swarm: { model: "openai/gpt-6-luna", search: "exa", researchers: 4 } }
  expect(withSaved(options, undefined)).toBe(options)
  expect(readSettings(withSaved(options, { model: "github-copilot/claude-haiku-5.5", search: null, researchers: null }))).toEqual({
    model: { providerID: "github-copilot", id: "claude-haiku-5.5" }, adviser: { providerID: "github-copilot", id: "claude-haiku-5.5" },
  })
})

test("a mistake in the options is reported instead of ignored", () => {
  for (const [swarm, message] of [
    [{ model: "luna" }, "swarm.model"], [{ adviser: "" }, "swarm.adviser"], [{ models: "x/y" }, "unknown swarm setting models"],
    [{ search: [] }, "swarm.search"], ["fast", "must be an object"], [{ model: "claude-agent/haiku" }, "cannot use claude-agent"], [{ adviser: "claude-agent/opus" }, "cannot use claude-agent"],
  ] as const) expect(() => readSettings({ swarm })).toThrow(message)
})
