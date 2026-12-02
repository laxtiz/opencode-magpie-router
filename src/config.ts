export const DEFAULT_BASE_URL = "http://127.0.0.1:3425/v1"

export const API_KEY_ENV_VARS = ["MAGPIE_API_KEY", "MAGPIE_ROUTER_API_KEY"] as const
export const BASE_URL_ENV_VARS = ["MAGPIE_BASE_URL", "MAGPIE_ROUTER_BASE_URL"] as const

export interface BaseURLInput {
  readonly savedBaseURL?: unknown
  readonly optionBaseURL?: unknown
  readonly env?: Readonly<Record<string, string | undefined>>
}

export function firstEnv(
  env: Readonly<Record<string, string | undefined>>,
  names: ReadonlyArray<string>,
): string | undefined {
  for (const name of names) {
    const value = env[name]
    if (typeof value === "string" && value.trim() !== "") return value
  }
  return undefined
}

/** Normalize an OpenAI-compatible base URL and reject ambiguous or unsafe values. */
export function normalizeBaseURL(value: string): string | undefined {
  const trimmed = value.trim().replace(/\/+$/, "")
  if (!trimmed) return undefined

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return undefined
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (url.username || url.password || url.search || url.hash) return undefined
  if (url.pathname === "" || url.pathname === "/") url.pathname = "/v1"

  return url.toString().replace(/\/+$/, "")
}

/**
 * Saved login answers win over environment variables, then plugin options, then
 * the built-in default. An explicitly supplied but invalid value does not fall
 * through, so a credential is never silently sent to a different endpoint.
 */
export function resolveBaseURL(input: BaseURLInput): string | undefined {
  const env = input.env ?? {}
  const candidates: unknown[] = [
    input.savedBaseURL,
    firstEnv(env, BASE_URL_ENV_VARS),
    input.optionBaseURL,
    DEFAULT_BASE_URL,
  ]

  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue
    if (typeof candidate !== "string") return undefined
    if (candidate.trim() === "") continue
    return normalizeBaseURL(candidate)
  }

  return DEFAULT_BASE_URL
}
