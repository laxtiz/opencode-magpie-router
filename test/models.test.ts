import { describe, expect, test } from "bun:test"
import { fetchMagpieModels, MagpieAPIError, parseMagpieModels } from "../src/models.ts"

describe("parseMagpieModels", () => {
  test("maps chat metadata and preserves full model ids", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "group/step-3.7-flash",
          display_name: "Step 3.7 Flash",
          type: "model",
          tool_call: true,
          context_length: 1_048_576,
          max_output_tokens: 131_072,
          modalities: { input: ["text", "image", "video"], output: ["text"] },
        },
      ],
    })

    expect(models).toEqual([
      {
        id: "group/step-3.7-flash",
        name: "Step 3.7 Flash",
        tools: true,
        input: ["text", "image"],
        output: ["text"],
        context: 1_048_576,
        outputLimit: 131_072,
      },
    ])
  })

  test("filters non-text models, deduplicates ids, and supplies fallbacks", () => {
    const models = parseMagpieModels({
      data: [
        { id: "embedding/model", modalities: { output: ["embedding"] } },
        { id: "chat/one", supported_parameters: ["tools"] },
        { id: "chat/one", display_name: "Duplicate" },
      ],
    })

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: "chat/one",
      name: "chat/one",
      tools: true,
      input: ["text"],
      context: 128_000,
      outputLimit: 16_384,
    })
  })

  test("rejects malformed responses", () => {
    expect(() => parseMagpieModels({})).toThrow(MagpieAPIError)
  })
})

describe("fetchMagpieModels", () => {
  test("requests /models with bearer auth", async () => {
    const seen: { authorization?: string | null; path?: string | null } = {}
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        seen.authorization = request.headers.get("authorization")
        seen.path = new URL(request.url).pathname
        return Response.json({ data: [{ id: "chat/test", display_name: "Test" }] })
      },
    })

    try {
      const models = await fetchMagpieModels(`http://127.0.0.1:${server.port}/v1`, "test-key")
      expect(models[0]?.id).toBe("chat/test")
      expect(seen.authorization).toBe("Bearer test-key")
      expect(seen.path).toBe("/v1/models")
    } finally {
      server.stop(true)
    }
  })

  test("reports HTTP failures without reading the response body", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("secret-looking error body", { status: 401 })
      },
    })

    try {
      await expect(fetchMagpieModels(`http://127.0.0.1:${server.port}/v1`, "bad-key")).rejects.toMatchObject({
        name: "MagpieAPIError",
        status: 401,
      })
    } finally {
      server.stop(true)
    }
  })
})
