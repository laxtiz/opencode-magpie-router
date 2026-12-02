# opencode-magpie-router

OpenCode V2 plugin that connects Magpie Router's OpenAI-compatible chat API.

## Features

- Native `/connect` and `opencode auth login` API-key login
- Per-account `base_url` saved by OpenCode's credential store
- Automatic environment-variable detection
- Dynamic chat-model discovery from `GET /v1/models`
- OpenAI-compatible Chat Completions through `@opencode/ai/providers/openai-compatible`

No API key is stored in this project or in `opencode.json`.

## Configuration

Register the plugin in `~/.config/opencode/opencode.jsonc` (or `opencode.json`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/home/laxtiz/Projects/opencode-magpie-router",
      "options": {
        "baseURL": "http://192.168.31.16:3425/v1",
        "refreshIntervalMs": 300000
      }
    }
  ]
}
```

`baseURL` is optional. The built-in default is `http://127.0.0.1:3425/v1`.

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
  --answer base_url=http://192.168.31.16:3425/v1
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
opencode service set env MAGPIE_BASE_URL 'http://192.168.31.16:3425/v1'
```

For a one-off private server:

```bash
MAGPIE_API_KEY='<your-key>' \
MAGPIE_BASE_URL='http://192.168.31.16:3425/v1' \
opencode --standalone
```

A saved account takes precedence over an environment connection.

## Model references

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

## Development

```bash
bun install
bun test
bun run typecheck
```
