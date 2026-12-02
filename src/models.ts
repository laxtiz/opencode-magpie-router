export interface MagpieChatModel {
  readonly id: string
  readonly name: string
  readonly tools: boolean
  readonly input: string[]
  readonly output: string[]
  readonly context: number
  readonly outputLimit: number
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  return Math.floor(value)
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value.trim()
  }
  return undefined
}

/** Convert Magpie's /models response into the subset needed for chat models. */
export function parseMagpieModels(payload: unknown): MagpieChatModel[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new MagpieAPIError("Magpie Router returned an invalid /models response")
  }

  const models = new Map<string, MagpieChatModel>()

  for (const raw of payload.data) {
    if (!isRecord(raw)) continue
    if (typeof raw.type === "string" && raw.type !== "model" && raw.type !== "chat") continue

    const id = firstString(raw.id)
    if (!id || models.has(id)) continue

    const modalities = isRecord(raw.modalities) ? raw.modalities : undefined
    const rawOutput = stringArray(modalities?.output)
    if (rawOutput && !rawOutput.includes("text")) continue

    const input = (stringArray(modalities?.input) ?? []).filter((item) => item === "text" || item === "image")
    if (!input.includes("text")) input.unshift("text")

    const supportedParameters = stringArray(raw.supported_parameters) ?? []
    const tools = raw.tool_call === true || supportedParameters.includes("tools")
    const context =
      positiveInteger(raw.context_length) ??
      positiveInteger(raw.context_window) ??
      positiveInteger(raw.max_input_tokens) ??
      DEFAULT_CONTEXT
    const outputLimit = positiveInteger(raw.max_output_tokens) ?? DEFAULT_OUTPUT_LIMIT

    models.set(id, {
      id,
      name: firstString(raw.display_name, raw.magpie_label, id) ?? id,
      tools,
      input,
      output: ["text"],
      context,
      outputLimit,
    })
  }

  return Array.from(models.values())
}

export async function fetchMagpieModels(
  baseURL: string,
  apiKey: string,
  parentSignal?: AbortSignal,
): Promise<MagpieChatModel[]> {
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
    const response = await fetch(`${baseURL}/models`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new MagpieAPIError(`Magpie Router /models returned HTTP ${response.status}`, response.status)
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new MagpieAPIError("Magpie Router returned invalid JSON from /models")
    }

    return parseMagpieModels(payload)
  } catch (error) {
    if (timedOut) throw new MagpieAPIError("Magpie Router /models request timed out")
    throw error
  } finally {
    clearTimeout(timeout)
    parentSignal?.removeEventListener("abort", forwardAbort)
  }
}
