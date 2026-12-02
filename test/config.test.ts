import { describe, expect, test } from "bun:test"
import { DEFAULT_BASE_URL, normalizeBaseURL, resolveBaseURL } from "../src/config.ts"

describe("normalizeBaseURL", () => {
  test("keeps an OpenAI-compatible path and removes trailing slashes", () => {
    expect(normalizeBaseURL(" http://192.168.31.16:3425/v1/// ")).toBe("http://192.168.31.16:3425/v1")
  })

  test("adds /v1 to an origin-only URL", () => {
    expect(normalizeBaseURL("http://127.0.0.1:3425")).toBe("http://127.0.0.1:3425/v1")
  })

  test("rejects non-HTTP URLs and embedded credentials", () => {
    expect(normalizeBaseURL("ftp://example.test/v1")).toBeUndefined()
    expect(normalizeBaseURL("http://user:pass@example.test/v1")).toBeUndefined()
    expect(normalizeBaseURL("http://example.test/v1?token=secret")).toBeUndefined()
  })
})

describe("resolveBaseURL", () => {
  test("uses the built-in default", () => {
    expect(resolveBaseURL({})).toBe(DEFAULT_BASE_URL)
  })

  test("prefers a saved login answer over environment and options", () => {
    expect(
      resolveBaseURL({
        savedBaseURL: "http://saved.test:3425/v1",
        env: { MAGPIE_BASE_URL: "http://env.test:3425/v1" },
        optionBaseURL: "http://option.test:3425/v1",
      }),
    ).toBe("http://saved.test:3425/v1")
  })

  test("uses environment before plugin options", () => {
    expect(
      resolveBaseURL({
        env: { MAGPIE_ROUTER_BASE_URL: "http://env.test:3425/v1" },
        optionBaseURL: "http://option.test:3425/v1",
      }),
    ).toBe("http://env.test:3425/v1")
  })

  test("does not silently fall back when an explicit endpoint is invalid", () => {
    expect(
      resolveBaseURL({
        savedBaseURL: "file:///tmp/magpie",
        optionBaseURL: "http://option.test:3425/v1",
      }),
    ).toBeUndefined()
  })
})
