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
        input: ["text", "image", "pdf"],
        output: ["text"],
        context: 1_048_576,
        outputLimit: 131_072,
      },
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
        name: "vLLM-SR d3-ultra",
        type: "decision",
        tools: false,
        input: ["text"],
        output: ["decision"],
        context: 128_000,
        outputLimit: 16_384,
      },
      {
        id: "cloudflare-jev/@cf/cloudflare/clef",
        name: "Clef",
        type: "decision",
        tools: false,
        input: ["text", "image"],
        output: ["decision"],
        context: 128_000,
        outputLimit: 16_384,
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
        name: "MiniMax Image",
        type: "image",
        tools: false,
        input: ["text", "image"],
        output: ["image"],
        context: 128_000,
        outputLimit: 16_384,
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
    const seen: Array<{ path: string; authorization: string | null; deciders: string | null }> = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        seen.push({
          path: url.pathname + url.search,
          authorization: request.headers.get("authorization"),
          deciders: request.headers.get("x-magpie-deciders"),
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
            { id: "chat/test", display_name: "Test" },
            { id: "typesafe/jev-latest", kind: "decision", native_endpoints: ["/v1/systemone"] },
          ],
        })
      },
    })

    try {
      const models = await fetchMagpieModels(`http://127.0.0.1:${server.port}/v1`, "test-key")
      expect(models.map((model) => model.type)).toEqual(["chat", "decision", "image"])
      expect(seen).toEqual([
        { path: "/v1/models", authorization: "Bearer test-key", deciders: "1" },
        { path: "/v1/models?kind=image", authorization: "Bearer test-key", deciders: null },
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
