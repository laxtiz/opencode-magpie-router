import { describe, expect, test } from "bun:test"
import { fetchMagpieModels, MagpieAPIError, parseMagpieModels } from "../src/models.ts"

describe("parseMagpieModels", () => {
  test("maps chat metadata and preserves full model ids", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "group/step-3.7-flash",
          display_name: "Step 3.7 Flash",
          magpie_label: "Step 3.7 Flash · routing group",
          type: "model",
          tool_call: true,
          context_length: 1_048_576,
          max_output_tokens: 131_072,
          modalities: { input: ["text", "image", "video", "pdf"], output: ["text"] },
        },
      ],
    })

    expect(models).toEqual([
      {
        id: "group/step-3.7-flash",
        name: "Step 3.7 Flash · routing group",
        type: "chat",
        tools: true,
        input: ["text", "image", "video", "pdf"],
        output: ["text"],
        context: 1_048_576,
        outputLimit: 131_072,
        cost: [],
        reasoningLevels: [],
      },
    ])
  })

  test("adds a provider suffix when magpie_label is missing", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "group/glm-5.3-flash",
          display_name: "GLM-5.3-Flash",
          owned_by: "zcode",
        },
        {
          id: "zcode/GLM-5.3-Flash",
          display_name: "GLM-5.3-Flash",
          owned_by: "zcode",
        },
        {
          id: "loomy/GLM-5.3-Flash",
          display_name: "GLM-5.3-Flash",
          owned_by: "loomy",
        },
        {
          id: "raccoon/sn-glm-5-3-flash",
          display_name: "GLM-5.3-Flash",
        },
      ],
    })

    expect(models.map((model) => model.name)).toEqual([
      "GLM-5.3-Flash · routing group",
      "GLM-5.3-Flash · zcode",
      "GLM-5.3-Flash · loomy",
      "GLM-5.3-Flash · raccoon",
    ])
  })

  test("preserves all advertised chat input modalities", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "stepfun-cn/step-5",
          modalities: { input: ["text", "image", "video"], output: ["text"] },
        },
        {
          id: "coarena/gemini-3-8-flash",
          modalities: { input: ["text", "image", "audio", "video", "pdf", "embedding"], output: ["text"] },
        },
      ],
    })

    expect(models.map((model) => model.input)).toEqual([
      ["text", "image", "video"],
      ["text", "image", "audio", "video", "pdf"],
    ])
  })

  test("extracts supported reasoning levels and falls back to plain levels", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "group/glm-5.3-flash",
          reasoning: true,
          reasoning_levels: ["low"],
          supported_reasoning_levels: [{ effort: "high" }, { effort: "max" }, { effort: "high" }],
        },
        {
          id: "group/step-3.7-flash",
          reasoning: true,
          reasoning_levels: ["low", "medium", "high"],
        },
      ],
    })

    expect(models.map((model) => model.reasoningLevels)).toEqual([
      ["high", "max"],
      ["low", "medium", "high"],
    ])
  })

  test("prefers effective Magpie prices and preserves context tiers", () => {
    const [model] = parseMagpieModels({
      data: [
        {
          id: "hiyo/gpt-6-astra",
          magpie_price: {
            input: 10,
            output: 50,
            cache_read: 1,
            cache_write: 12.5,
            tiers: [{ above: 272_000, input: 20, output: 75, cache_read: 2, cache_write: 25 }],
          },
          pricing: { prompt: "0.000000001", completion: "0.000000001" },
        },
      ],
    })

    expect(model.cost).toEqual([
      { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
      { input: 20, output: 75, cacheRead: 2, cacheWrite: 25, tierSize: 272_000 },
    ])
  })

  test("falls back to OpenRouter per-token pricing", () => {
    const [model] = parseMagpieModels({
      data: [
        {
          id: "group/glm-5.3-flash",
          pricing: {
            prompt: "0.00000011952",
            completion: "0.00000041831",
            input_cache_read: "0.00000003436",
          },
        },
      ],
    })

    expect(model.cost).toHaveLength(1)
    expect(model.cost[0]?.input).toBeCloseTo(0.11952, 12)
    expect(model.cost[0]?.output).toBeCloseTo(0.41831, 12)
    expect(model.cost[0]?.cacheRead).toBeCloseTo(0.03436, 12)
    expect(model.cost[0]?.cacheWrite).toBe(0)
  })

  test("keeps explicit zero prices and ignores invalid or missing prices", () => {
    const models = parseMagpieModels({
      data: [
        { id: "free/model", magpie_price: { input: 0, output: 0, cache_read: 0, cache_write: 0 } },
        { id: "invalid/model", magpie_price: { input: -1, output: 2, cache_read: 0, cache_write: 0 } },
        {
          id: "fallback/model",
          magpie_price: { input: -1, output: 2, cache_read: 0, cache_write: 0 },
          pricing: { prompt: "0.000001", completion: "0.000002" },
        },
        { id: "unknown/model" },
      ],
    })

    expect(models.map((model) => model.cost)).toEqual([
      [{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }],
      [],
      [{ input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }],
      [],
    ])
  })

  test("parses decision models without treating them as chat", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "vllm-sr/vllm-sr/d3-ultra",
          display_name: "vLLM-SR d3-ultra",
          type: "model",
          kind: "decision",
          native_endpoints: ["/v1/systemone"],
          reasoning: false,
        },
        {
          id: "cloudflare-jev/@cf/cloudflare/clef",
          display_name: "Clef",
          type: "model",
          kind: "decision",
          native_endpoints: ["/v1/systemone"],
          modalities: { input: ["text", "image"] },
        },
      ],
    })

    expect(models).toEqual([
      {
        id: "vllm-sr/vllm-sr/d3-ultra",
        name: "vLLM-SR d3-ultra · vllm-sr",
        type: "decision",
        tools: false,
        input: ["text"],
        output: ["decision"],
        context: 128_000,
        outputLimit: 16_384,
        cost: [],
        reasoningLevels: [],
      },
      {
        id: "cloudflare-jev/@cf/cloudflare/clef",
        name: "Clef · cloudflare-jev",
        type: "decision",
        tools: false,
        input: ["text", "image"],
        output: ["decision"],
        context: 128_000,
        outputLimit: 16_384,
        cost: [],
        reasoningLevels: [],
      },
    ])
  })

  test("parses image models and ignores unsupported model kinds", () => {
    const models = parseMagpieModels({
      data: [
        {
          id: "minimax-code/MiniMax-Image",
          display_name: "MiniMax Image",
          type: "model",
          kind: "image",
          modalities: { input: ["text", "image"], output: ["image"] },
          output_modalities: ["image"],
          supported_endpoint_types: ["image-generation", "image-edit"],
        },
        { id: "embedding/model", kind: "embedding", native_endpoints: ["/v1/embeddings"] },
        { id: "rerank/model", kind: "rerank", native_endpoints: ["/v1/rerank"] },
        { id: "video/model", kind: "video", modalities: { output: ["video"] } },
      ],
    })

    expect(models).toEqual([
      {
        id: "minimax-code/MiniMax-Image",
        name: "MiniMax Image · minimax-code",
        type: "image",
        tools: false,
        input: ["text", "image"],
        output: ["image"],
        context: 128_000,
        outputLimit: 16_384,
        cost: [],
        reasoningLevels: [],
      },
    ])
  })

  test("filters non-text chat models, deduplicates ids, and supplies fallbacks", () => {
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
      type: "chat",
      tools: true,
      input: ["text"],
      output: ["text"],
      context: 128_000,
      outputLimit: 16_384,
    })
  })

  test("rejects malformed responses", () => {
    expect(() => parseMagpieModels({})).toThrow(MagpieAPIError)
  })
})

describe("fetchMagpieModels", () => {
  test("requests chat, decision, and image catalogs with the expected headers", async () => {
    const seen: Array<{ path: string; authorization: string | null; deciders: string | null; prices: string | null }> = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        seen.push({
          path: url.pathname + url.search,
          authorization: request.headers.get("authorization"),
          deciders: request.headers.get("x-magpie-deciders"),
          prices: request.headers.get("x-magpie-prices"),
        })
        if (url.searchParams.get("kind") === "image") {
          return Response.json({
            data: [
              {
                id: "minimax-code/MiniMax-Image",
                kind: "image",
                modalities: { input: ["text", "image"], output: ["image"] },
              },
            ],
          })
        }
        return Response.json({
          data: [
            {
              id: "chat/test",
              display_name: "Test",
              magpie_price: { input: 0.1, output: 0.2, cache_read: 0.01, cache_write: 0.02 },
            },
            { id: "typesafe/jev-latest", kind: "decision", native_endpoints: ["/v1/systemone"] },
          ],
        })
      },
    })

    try {
      const models = await fetchMagpieModels(`http://127.0.0.1:${server.port}/v1`, "test-key")
      expect(models.map((model) => model.type)).toEqual(["chat", "decision", "image"])
      expect(models[0]?.cost).toEqual([{ input: 0.1, output: 0.2, cacheRead: 0.01, cacheWrite: 0.02 }])
      expect(seen).toEqual([
        { path: "/v1/models", authorization: "Bearer test-key", deciders: "1", prices: "1" },
        { path: "/v1/models?kind=image", authorization: "Bearer test-key", deciders: null, prices: "1" },
      ])
    } finally {
      server.stop(true)
    }
  })

  test("can skip the image catalog", async () => {
    const paths: string[] = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        paths.push(new URL(request.url).pathname + new URL(request.url).search)
        return Response.json({ data: [{ id: "chat/test" }] })
      },
    })

    try {
      const models = await fetchMagpieModels(`http://127.0.0.1:${server.port}/v1`, "test-key", undefined, false)
      expect(models).toHaveLength(1)
      expect(paths).toEqual(["/v1/models"])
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
