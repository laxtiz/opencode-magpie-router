# Working in this repo

- This is a Bun/TypeScript ESM OpenCode V2 plugin, not a built package. `src/index.ts` is the plugin entrypoint and package export; `src/config.ts` owns endpoint resolution, and `src/models.ts` owns Magpie catalog parsing/fetching. Tests live in `test/`.
- Use Bun: `bun install`, `bun test`, and `bun run typecheck`. `bun.lock` is the lockfile. There are no lint, format, build, or codegen scripts, and no `dist/` to edit.
- Focused checks: `bun test test/config.test.ts`, `bun test test/models.test.ts`, and `bun test test/model-mapping.test.ts`. Run `bun run typecheck` after source or test changes because `tsconfig.json` includes both.
- Tests start local `Bun.serve` instances on ephemeral loopback ports. They do not require Magpie, OpenCode, API keys, or external services; stop test servers in `finally` blocks as existing tests do.
- OpenCode dependencies are pinned to `2.4.2`. Keep runtime package mapping in `src/index.ts`: chat uses `@opencode/ai/providers/openai-compatible`; decision and image use its `/decisions` and `/images` subpaths.
- Model discovery requests `GET /v1/models` with `X-Magpie-Deciders: 1` and, unless disabled, `GET /v1/models?kind=image`. Only chat, decision, and image kinds are registered. Preserve full Magpie model IDs and prefer `magpie_label` for display names.
- Endpoint precedence is saved credential `base_url` > `MAGPIE_BASE_URL` > `MAGPIE_ROUTER_BASE_URL` > plugin `baseURL` > `http://127.0.0.1:3425/v1`. `normalizeBaseURL` adds `/v1` to origin-only URLs and rejects non-HTTP URLs, embedded credentials, queries, and fragments. An explicitly invalid higher-priority endpoint must not silently fall through.
- Never commit API keys or place them in `opencode.json`. Authentication belongs in OpenCode's integration/credential flow or environment. Registration in `~/.config/opencode/opencode.jsonc` is user-level configuration, not repo-local config.
