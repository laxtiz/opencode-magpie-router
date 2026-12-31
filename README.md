# opencode-magpie-router

OpenCode V2 plugin that connects Magpie Router's OpenAI-compatible chat, decision, and image APIs.

## Features

- Native `/connect` and `opencode auth login` API-key login
- Per-account `base_url` saved by OpenCode's credential store
- Automatic environment-variable detection
- Dynamic chat, decision, and image model discovery from `GET /v1/models`
- Full advertised chat input modalities, including audio and video when Magpie reports them
- Effective Magpie pricing, including cache rates and context tiers when available
- Reasoning effort variants discovered from Magpie
- OpenAI-compatible Chat Completions and System One decisions
- Experimental image generation through OpenCode's `generate_image` tool
- Uses OpenAI-compatible runtimes, with dedicated decision and image package entrypoints

No API key is stored in this project or in `opencode.json`.

## Install

Install the plugin from GitHub into OpenCode's global configuration:

```bash
opencode plugin add github:laxtiz/opencode-magpie-router
```

To pass plugin options, edit the entry in `~/.config/opencode/opencode.jsonc` (or `opencode.json`) to the object form:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:laxtiz/opencode-magpie-router",
      "options": {
        "baseURL": "http://127.0.0.1:3425/v1",
        "refreshIntervalMs": 300000
      }
    }
  ]
}
```

For a local checkout, point `package` at the absolute path of the cloned directory instead, for example `/path/to/opencode-magpie-router`.

`baseURL` is optional. The built-in default is `http://127.0.0.1:3425/v1`.

Set `enableImageModels` to `false` to skip Magpie's image catalog. Decision models are always discovered.

```jsonc
{
  "options": {
    "baseURL": "http://127.0.0.1:3425/v1",
    "refreshIntervalMs": 300000,
    "enableImageModels": true
  }
}
```

Endpoint precedence:

1. `base_url` entered during `/connect` or `opencode auth login`
2. `MAGPIE_BASE_URL`, then `MAGPIE_ROUTER_BASE_URL`
3. Plugin option `baseURL`
4. `http://127.0.0.1:3425/v1`

## Login

Interactive TUI:

```text
/connect
# Select Magpie Router, enter the API key and base_url
/models
```

CLI:

```bash
opencode auth login magpie --method key \
  --answer base_url=http://127.0.0.1:3425/v1
```

The CLI then prompts for the API key in an interactive terminal.

## Environment variables

Supported variables:

```text
MAGPIE_API_KEY
MAGPIE_ROUTER_API_KEY
MAGPIE_BASE_URL
MAGPIE_ROUTER_BASE_URL
```

For OpenCode's shared background service:

```bash
opencode service set env MAGPIE_API_KEY '<your-key>'
opencode service set env MAGPIE_BASE_URL 'http://127.0.0.1:3425/v1'
```

For a one-off private server:

```bash
MAGPIE_API_KEY='<your-key>' \
MAGPIE_BASE_URL='http://127.0.0.1:3425/v1' \
opencode --standalone
```

A saved account takes precedence over an environment connection.

## Decision models

The plugin requests Magpie's model list with `X-Magpie-Deciders: 1` and registers decision models with OpenCode's `decision` type. They use the System One endpoint at `/v1/systemone` and do not appear as ordinary chat sessions in `/models`.

Example decision model IDs:

```text
magpie/vllm-sr/vllm-sr/d3-ultra
magpie/typesafe/jev-latest
magpie/cloudflare-jev/@cf/cloudflare/clef
```

## Image models

Image models are discovered separately from `GET /v1/models?kind=image` and registered with OpenCode's `image` type. They power the experimental `generate_image` tool instead of appearing in the normal `/models` session selector.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "experimental": {
    "image_generate": {
      "model": "magpie/minimax-code/MiniMax-Image"
    }
  }
}
```

Embedding, rerank, video, realtime, and transcription models are intentionally not registered.

## Model references

OpenCode display names prefer Magpie's `magpie_label`. When it is missing, the plugin appends the supplier from `owned_by` or the model ID prefix, for example `GLM-5.3-Flash · zcode`. Routing-group models use only a `routing group` suffix, for example `GLM-5.3-Flash · routing group`.

Magpie model IDs are preserved, including upstream prefixes:

```text
magpie/group/step-3.7-flash
magpie/group/deepseek-v4.1-flash
```

Example:

```bash
opencode run --standalone \
  -m magpie/group/step-3.7-flash \
  "只回复 OK"
```

## Multimodal input

The plugin preserves Magpie's advertised chat input modalities: `text`, `image`, `audio`, `video`, and `pdf`. OpenCode's current V2 session attachment pipeline only forwards UTF-8 text, PNG/JPEG/GIF/WebP images, and PDFs; audio and video attachments are not currently included in model requests. The OpenAI-compatible chat runtime can serialize image, video, and PDF media, but not audio.

## Reasoning levels

Magpie's `supported_reasoning_levels` are registered as OpenCode model variants, with `reasoning_levels` as a fallback. Selecting a variant sets `reasoningEffort`, which the OpenAI-compatible chat runtime sends as `reasoning_effort`. Model references can select one directly, for example `magpie/group/glm-5.3-flash#high`.

## Pricing

The plugin requests model prices with `X-Magpie-Prices: 1`. Magpie's effective `magpie_price` values are already in USD per million tokens and take precedence over OpenRouter-style `pricing` values, which are converted from USD per token. Cache read/write rates and long-context tiers are mapped to OpenCode's model costs.

Models without a published price remain unpriced rather than being treated as free. Magpie's current image catalog does not expose prices, so image models normally have no cost data.

## Development

```bash
bun install
bun test
bun run typecheck
```
