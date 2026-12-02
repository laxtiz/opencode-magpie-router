import { describe, expect, test } from "bun:test"
import { toOpenCodeModel } from "../src/index.ts"
import type { MagpieModel } from "../src/models.ts"

function model(type: MagpieModel["type"]): MagpieModel {
  return {
    id: `test/${type}`,
    name: `${type} model`,
    type,
    tools: type === "chat",
    input: type === "image" ? ["text", "image"] : ["text"],
    output: type === "chat" ? ["text"] : type === "decision" ? ["decision"] : ["image"],
    context: 128_000,
    outputLimit: 16_384,
    cost: [],
    reasoningLevels: [],
  }
}

describe("toOpenCodeModel", () => {
  test("preserves chat, decision, and image model types and runtime packages", () => {
    expect(toOpenCodeModel(model("chat"))).toMatchObject({
      type: "chat",
      package: "@opencode/ai/providers/openai-compatible",
    })
    expect(toOpenCodeModel(model("decision"))).toMatchObject({
      type: "decision",
      package: "@opencode/ai/providers/openai-compatible/decisions",
    })
    expect(toOpenCodeModel(model("image"))).toMatchObject({
      type: "image",
      package: "@opencode/ai/providers/openai-compatible/images",
    })
  })

  test("maps reasoning levels to OpenCode variants", () => {
    const mapped = toOpenCodeModel({
      ...model("chat"),
      reasoningLevels: ["low", "high", "max"],
    })

    expect(mapped.variants.map((variant) => ({ id: String(variant.id), settings: variant.settings }))).toEqual([
      { id: "low", settings: { reasoningEffort: "low" } },
      { id: "high", settings: { reasoningEffort: "high" } },
      { id: "max", settings: { reasoningEffort: "max" } },
    ])
  })

  test("maps effective prices and context tiers to OpenCode costs", () => {
    const mapped = toOpenCodeModel({
      ...model("chat"),
      cost: [
        { input: 0.1, output: 0.2, cacheRead: 0.01, cacheWrite: 0.02 },
        { input: 0.3, output: 0.4, cacheRead: 0.03, cacheWrite: 0.04, tierSize: 272_000 },
      ],
    })

    expect(mapped.cost).toHaveLength(2)
    expect(Number(mapped.cost[0]?.input)).toBe(0.1)
    expect(Number(mapped.cost[0]?.output)).toBe(0.2)
    expect(Number(mapped.cost[0]?.cache.read)).toBe(0.01)
    expect(Number(mapped.cost[0]?.cache.write)).toBe(0.02)
    expect(mapped.cost[1]?.tier).toEqual({ type: "context", size: 272_000 })
    expect(Number(mapped.cost[1]?.input)).toBe(0.3)
    expect(Number(mapped.cost[1]?.output)).toBe(0.4)
    expect(Number(mapped.cost[1]?.cache.read)).toBe(0.03)
    expect(Number(mapped.cost[1]?.cache.write)).toBe(0.04)
  })

  test("preserves capabilities and limits", () => {
    const mapped = toOpenCodeModel(model("decision"))
    expect(mapped.capabilities).toEqual({
      tools: false,
      input: ["text"],
      output: ["decision"],
    })
    expect(mapped.limit).toEqual({
      context: 128_000,
      input: 128_000,
      output: 16_384,
    })
  })
})
