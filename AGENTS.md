# bb-plugin-gemini-commander

BB plugin providing a Rust OAuth 2.1 + Desktop Commander Streamable HTTP MCP gateway (`rust/bb-gemini-mcp`) for Google Gemini Custom Apps.

## Structure (Structured Modules)

- `server.ts` — thin BB plugin entry point (settings, RPC, CLI, agent tools).
- `host.ts` — cross-OS BB host daemon entry managing `bb-gemini-mcp` and optional `cloudflared` tunnel.
- `app.tsx` + `app.css` — BB sidebar dashboard and settings UI.
- `src/contracts/` — Zod RPC and host contracts (`host.ts`, `rpc.ts`).
- `src/modules/gateway/` — pure domain models (`models.ts`) and server orchestration (`server/service.ts`).
- `rust/` — standalone Rust crate `bb-gemini-mcp` (OAuth 2.1 + 20 native coding tools + MCPHub bridge + 16-check self-test).
- `skills/gemini-commander/SKILL.md` — bundled agent skill.

## Verification

```bash
npm run typecheck
npm test
bb plugin build
cd rust && cargo test && cargo build --release
```
