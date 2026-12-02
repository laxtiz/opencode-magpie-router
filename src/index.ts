import type { ConnectionInfo } from "@opencode/client"
import { Model, Plugin, Provider } from "@opencode/plugin"
import { API_KEY_ENV_VARS, DEFAULT_BASE_URL, resolveBaseURL } from "./config.ts"
import { fetchMagpieModels, MagpieAPIError, type MagpieModel } from "./models.ts"

const INTEGRATION_ID = "magpie"
const PROVIDER_ID = Provider.ID.make("magpie")
const PROVIDER_PACKAGE = "@opencode/ai/providers/openai-compatible"
const MODEL_PACKAGES = {
  chat: PROVIDER_PACKAGE,
  decision: `${PROVIDER_PACKAGE}/decisions`,
  image: `${PROVIDER_PACKAGE}/images`,
} as const
const DEFAULT_REFRESH_INTERVAL_MS = 5 * 60_000

interface PluginOptions {
  readonly baseURL?: unknown
  readonly refreshIntervalMs?: unknown
  readonly enableImageModels?: unknown
}

interface PluginState {
  baseURL: string | undefined
  models: Model.Info[]
  connection: ConnectionInfo | undefined
  fingerprint: string | undefined
}

function refreshInterval(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 30_000) {
    return DEFAULT_REFRESH_INTERVAL_MS
  }
  return Math.floor(value)
}

function connectionKey(connection: ConnectionInfo): string {
  return connection.type === "env" ? `env:${connection.name}` : `credential:${connection.id}`
}

function fingerprint(...parts: Array<string | undefined>): string {
  const value = parts.join("\0")
  let hash = 2_166_136_261
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16_777_619)
  }
  return (hash >>> 0).toString(16)
}

export function toOpenCodeModel(item: MagpieModel): Model.Info {
  const id = Model.ID.make(item.id)
  return {
    ...Model.Info.default(PROVIDER_ID, id),
    id,
    modelID: id,
    name: item.name,
    type: item.type,
    package: MODEL_PACKAGES[item.type],
    capabilities: {
      tools: item.tools,
      input: item.input,
      output: item.output,
    },
    cost: item.cost.map((cost) =>
      Model.Cost.make({
        ...(cost.tierSize === undefined ? {} : { tier: { type: "context" as const, size: cost.tierSize } }),
        input: Model.Cost.fields.input.make(cost.input),
        output: Model.Cost.fields.output.make(cost.output),
        cache: {
          read: Model.Cost.fields.cache.fields.read.make(cost.cacheRead),
          write: Model.Cost.fields.cache.fields.write.make(cost.cacheWrite),
        },
      }),
    ),
    variants: item.reasoningLevels.map((effort) => ({
      id: Model.VariantID.make(effort),
      settings: { reasoningEffort: effort },
    })),
    limit: {
      context: item.context,
      input: item.context,
      output: item.outputLimit,
    },
  }
}

function savedBaseURL(credential: unknown): string | undefined {
  if (typeof credential !== "object" || credential === null) return undefined
  const value = credential as { type?: unknown; metadata?: unknown }
  if (value.type !== "key" || typeof value.metadata !== "object" || value.metadata === null) return undefined
  const baseURL = (value.metadata as Record<string, unknown>).base_url
  return typeof baseURL === "string" && baseURL.trim() !== "" ? baseURL : undefined
}

export default Plugin.define({
  id: "opencode.magpie-router",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as PluginOptions
    const includeImages = options.enableImageModels !== false
    const initialBaseURL =
      resolveBaseURL({
        optionBaseURL: options.baseURL,
        env: process.env,
      }) ?? DEFAULT_BASE_URL
    const state: PluginState = {
      baseURL: initialBaseURL,
      models: [],
      connection: undefined,
      fingerprint: undefined,
    }

    const controller = new AbortController()
    let stopped = false
    let refreshing = false
    let activeConnection: ConnectionInfo | undefined
    let timer: ReturnType<typeof setInterval> | undefined

    await ctx.integration.transform((editor) => {
      editor.update(INTEGRATION_ID, (integration) => {
        integration.name = "Magpie Router"
      })
      editor.method.update({
        integrationID: INTEGRATION_ID,
        method: {
          type: "key",
          label: "API Key",
          form: [
            {
              key: "base_url",
              title: "Base URL",
              description: "OpenAI-compatible Magpie Router endpoint, including /v1",
              type: "string",
              format: "uri",
              pattern: "^https?://",
              required: true,
              default: initialBaseURL,
              placeholder: DEFAULT_BASE_URL,
            },
          ],
        },
      })
      editor.method.update({
        integrationID: INTEGRATION_ID,
        method: { type: "env", names: [...API_KEY_ENV_VARS] },
      })
    })

    const clearModels = async (connection: ConnectionInfo | undefined, baseURL: string | undefined) => {
      if (
        state.connection === connection &&
        state.baseURL === baseURL &&
        state.models.length === 0 &&
        state.fingerprint === undefined
      ) {
        return
      }
      state.connection = connection
      state.baseURL = baseURL
      state.models = []
      state.fingerprint = undefined
      await ctx.provider.reload()
    }

    const refresh = async () => {
      if (refreshing || stopped) return
      refreshing = true
      activeConnection = undefined

      try {
        const connection = await ctx.integration.connection.active(INTEGRATION_ID)
        activeConnection = connection
        const credential = connection
          ? await ctx.integration.connection.resolve(connection).catch(() => undefined)
          : undefined
        const baseURL = resolveBaseURL({
          savedBaseURL: savedBaseURL(credential),
          optionBaseURL: options.baseURL,
          env: process.env,
        })
        const apiKey = credential?.type === "key" ? credential.key : undefined

        if (!connection || !apiKey || !baseURL) {
          await clearModels(connection, baseURL)
          return
        }

        const nextFingerprint = fingerprint(connectionKey(connection), baseURL, apiKey, String(includeImages))
        if (state.fingerprint === nextFingerprint) return

        const discovered = await fetchMagpieModels(baseURL, apiKey, controller.signal, includeImages)
        if (stopped) return

        state.connection = connection
        state.baseURL = baseURL
        state.models = discovered.map(toOpenCodeModel)
        state.fingerprint = nextFingerprint
        await ctx.integration.connection
          .status({
            integrationID: INTEGRATION_ID,
            connection,
            status: undefined,
          })
          .catch(() => undefined)
        await ctx.provider.reload()
      } catch (error) {
        if (stopped || controller.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[magpie-router] model refresh failed: ${message}`)

        if (error instanceof MagpieAPIError && error.status === 401 && activeConnection) {
          await ctx.integration.connection
            .status({
              integrationID: INTEGRATION_ID,
              connection: activeConnection,
              status: {
                status: "needs_auth",
                message: "Magpie Router rejected the API key; reconnect Magpie Router.",
              },
            })
            .catch(() => undefined)
        }
      } finally {
        refreshing = false
      }
    }

    await ctx.provider.transform((editor) => {
      editor.add({
        info: {
          ...Provider.Info.empty(PROVIDER_ID),
          name: "Magpie Router",
          activation: state.baseURL ? "auto" : "disabled",
          package: PROVIDER_PACKAGE,
          settings: {
            baseURL: state.baseURL ?? DEFAULT_BASE_URL,
            provider: INTEGRATION_ID,
          },
        },
        models: state.models,
        ...(state.connection ? { sourceConnection: state.connection } : {}),
      })
    })

    const refreshEvents = new Set<string>([
      "credential.updated",
      "credential.switched",
      "integration.updated",
      "config.updated",
    ])

    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          if (refreshEvents.has(event.type)) await refresh()
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error)
          console.warn(`[magpie-router] event subscription failed: ${message}`)
        }
      }
    })()

    await refresh()
    timer = setInterval(() => void refresh(), refreshInterval(options.refreshIntervalMs))

    return () => {
      stopped = true
      controller.abort()
      if (timer) clearInterval(timer)
    }
  },
})
