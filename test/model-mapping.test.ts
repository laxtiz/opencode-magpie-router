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
