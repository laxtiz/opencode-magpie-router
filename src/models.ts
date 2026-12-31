export type MagpieModelType = "chat" | "decision" | "image"

export interface MagpieCost {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly tierSize?: number
}

export interface MagpieModel {
  readonly id: string
  readonly name: string
  readonly type: MagpieModelType
  readonly tools: boolean
  readonly input: string[]
  readonly output: string[]
  readonly context: number
  readonly outputLimit: number
  readonly cost: MagpieCost[]
  readonly reasoningLevels: string[]
}

export class MagpieAPIError extends Error {
  readonly status: number | undefined

  constructor(message: string, status?: number) {
    super(message)
    this.name = "MagpieAPIError"
    this.status = status
  }
}

const DEFAULT_CONTEXT = 128_000
const DEFAULT_OUTPUT_LIMIT = 16_384
const REQUEST_TIMEOUT_MS = 15_000
const CHAT_INPUT_TYPES = new Set(["text", "image", "audio", "video", "pdf"])
const DECISION_INPUT_TYPES = new Set(["text", "image", "audio", "video"])
const IMAGE_INPUT_TYPES = new Set(["text", "image"])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  return Math.floor(value)
}

function nonNegativeNumber(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined
  if (typeof value === "string" && value.trim() === "") return undefined
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

function priceParts(
  raw: Record<string, unknown>,
  fields: { input: string; output: string; cacheRead: string; cacheWrite: string },
  scale = 1,
): Omit<MagpieCost, "tierSize"> | undefined {
  const input = nonNegativeNumber(raw[fields.input])
  const output = nonNegativeNumber(raw[fields.output])
  if (input === undefined || output === undefined) return undefined

  const cost = {
    input: input * scale,
    output: output * scale,
    cacheRead: (nonNegativeNumber(raw[fields.cacheRead]) ?? 0) * scale,
    cacheWrite: (nonNegativeNumber(raw[fields.cacheWrite]) ?? 0) * scale,
  }
  if (Object.values(cost).some((value) => !Number.isFinite(value))) return undefined
  return cost
}

/** Prefer Magpie's effective USD/million-token price over OpenRouter's USD/token fallback. */
function magpieCost(raw: Record<string, unknown>): MagpieCost[] {
  const effective = isRecord(raw.magpie_price) ? raw.magpie_price : undefined
  const base = effective
    ? priceParts(effective, { input: "input", output: "output", cacheRead: "cache_read", cacheWrite: "cache_write" })
    : undefined
  if (base) {
    const costs: MagpieCost[] = [base]
    const tiers = effective?.tiers
    if (Array.isArray(tiers)) {
      for (const tier of tiers) {
        if (!isRecord(tier)) continue
        const size = positiveInteger(tier.above)
        const parts = priceParts(tier, {
          input: "input",
          output: "output",
          cacheRead: "cache_read",
          cacheWrite: "cache_write",
        })
        if (size !== undefined && parts) costs.push({ ...parts, tierSize: size })
      }
    }
    return costs
  }

  if (!isRecord(raw.pricing)) return []
  const fallback = priceParts(
    raw.pricing,
    { input: "prompt", output: "completion", cacheRead: "input_cache_read", cacheWrite: "input_cache_write" },
    1_000_000,
  )
  return fallback ? [fallback] : []
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value
    .filter((item): item is string => typeof item === "string" && item.trim() !== "")
    .map((item) => item.trim())
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value.trim()
  }
  return undefined
}

function modelName(raw: Record<string, unknown>, id: string): string {
  const label = firstString(raw.magpie_label)
  if (label) return label

  const displayName = firstString(raw.display_name)
  if (!displayName) return id

  if (id.startsWith("group/")) return `${displayName} · routing group`

  const provider = firstString(raw.owned_by) ?? id.split("/")[0]
  if (!provider || provider === id) return displayName
  return `${displayName} · ${provider}`
}

function reasoningLevels(raw: Record<string, unknown>): string[] {
  const supported = raw.supported_reasoning_levels
  if (Array.isArray(supported)) {
    const levels = supported
      .map((item) => (isRecord(item) ? firstString(item.effort) : firstString(item)))
      .filter((item): item is string => item !== undefined)
    if (levels.length > 0) return Array.from(new Set(levels))
  }
  return Array.from(new Set(stringArray(raw.reasoning_levels) ?? []))
}

function normalizeModality(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (normalized.startsWith("text/")) return "text"
  if (normalized.startsWith("image/")) return "image"
  if (normalized.startsWith("audio/")) return "audio"
  if (normalized.startsWith("video/")) return "video"
  if (normalized === "application/pdf") return "pdf"
  return normalized
}

function modalityArray(value: unknown): string[] | undefined {
  return stringArray(value)?.map(normalizeModality)
}

function modelType(
  raw: Record<string, unknown>,
  rawType: string | undefined,
  output: string[] | undefined,
  nativeEndpoints: string[],
): MagpieModelType | undefined {
  const kind = firstString(raw.kind)?.toLowerCase()
  if (kind === "decision" || rawType === "decision" || nativeEndpoints.includes("/v1/systemone")) return "decision"
  if (kind === "image" || rawType === "image") return "image"
  if (kind !== undefined && kind !== "chat") return undefined
  if (output?.includes("image") || nativeEndpoints.some((endpoint) => endpoint.includes("/images/"))) return "image"
  return "chat"
}

function modelInput(type: MagpieModelType, value: unknown): string[] {
  const allowed = type === "chat" ? CHAT_INPUT_TYPES : type === "decision" ? DECISION_INPUT_TYPES : IMAGE_INPUT_TYPES
  const input = (modalityArray(value) ?? []).filter((item) => allowed.has(item))
  if (!input.includes("text")) input.unshift("text")
  return input
}

/** Convert Magpie's /models response into the chat, decision, and image models OpenCode can use. */
export function parseMagpieModels(payload: unknown): MagpieModel[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new MagpieAPIError("Magpie Router returned an invalid /models response")
  }

  const models = new Map<string, MagpieModel>()

  for (const raw of payload.data) {
    if (!isRecord(raw)) continue
    const rawType = firstString(raw.type)?.toLowerCase()
    if (rawType && rawType !== "model" && rawType !== "chat" && rawType !== "decision" && rawType !== "image") continue

    const id = firstString(raw.id)
    if (!id || models.has(id)) continue

    const modalities = isRecord(raw.modalities) ? raw.modalities : undefined
    const rawOutput = modalityArray(modalities?.output) ?? modalityArray(raw.output_modalities)
    const nativeEndpoints = stringArray(raw.native_endpoints) ?? []
    const type = modelType(raw, rawType, rawOutput, nativeEndpoints)
    if (!type) continue
    if (type === "chat" && rawOutput && !rawOutput.includes("text")) continue

    const supportedParameters = stringArray(raw.supported_parameters) ?? []
    const tools = type === "chat" && (raw.tool_call === true || supportedParameters.includes("tools"))
    const context =
      positiveInteger(raw.context_length) ??
      positiveInteger(raw.context_window) ??
      positiveInteger(raw.max_input_tokens) ??
      DEFAULT_CONTEXT
    const outputLimit = positiveInteger(raw.max_output_tokens) ?? DEFAULT_OUTPUT_LIMIT

    models.set(id, {
      id,
      name: modelName(raw, id),
      type,
      tools,
      input: modelInput(type, modalities?.input ?? raw.input_modalities),
      output: type === "chat" ? ["text"] : type === "decision" ? ["decision"] : ["image"],
      context,
      outputLimit,
      cost: magpieCost(raw),
      reasoningLevels: reasoningLevels(raw),
    })
  }

  return Array.from(models.values())
}

async function requestMagpieModels(
  url: string,
  apiKey: string,
  includeDeciders: boolean,
  parentSignal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController()
  const forwardAbort = () => controller.abort(parentSignal?.reason)
  if (parentSignal?.aborted) forwardAbort()
  else parentSignal?.addEventListener("abort", forwardAbort, { once: true })

  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
      "X-Magpie-Prices": "1",
    }
    if (includeDeciders) headers["X-Magpie-Deciders"] = "1"

    const response = await fetch(url, { headers, signal: controller.signal })
    if (!response.ok) {
      throw new MagpieAPIError(`Magpie Router ${new URL(url).pathname} returned HTTP ${response.status}`, response.status)
    }

    try {
      return await response.json()
    } catch {
      throw new MagpieAPIError("Magpie Router returned invalid JSON from /models")
    }
  } catch (error) {
    if (timedOut) throw new MagpieAPIError("Magpie Router /models request timed out")
    throw error
  } finally {
    clearTimeout(timeout)
    parentSignal?.removeEventListener("abort", forwardAbort)
  }
}

export async function fetchMagpieModels(
  baseURL: string,
  apiKey: string,
  parentSignal?: AbortSignal,
  includeImages = true,
): Promise<MagpieModel[]> {
  const requests = [requestMagpieModels(`${baseURL}/models`, apiKey, true, parentSignal)]
  if (includeImages) {
    requests.push(requestMagpieModels(`${baseURL}/models?kind=image`, apiKey, false, parentSignal))
  }

  const payloads = await Promise.all(requests)
  const models = new Map<string, MagpieModel>()
  for (const payload of payloads) {
    for (const model of parseMagpieModels(payload)) {
      if (!models.has(model.id)) models.set(model.id, model)
    }
  }
  return Array.from(models.values())
}
