# bb-plugin-gemini-commander

High-speed **Rust OAuth 2.1 + Desktop Commander Streamable HTTP MCP gateway** packaged as a native **BB plugin**.

Connects Google Gemini Custom Apps (Web / App / Mobile — separate quota from Antigravity) directly to any BB machine with full file editing, code search, persistent shell sessions, and optional MCPHub forwarding.

## Architecture

- **Rust Core (`rust/bb-gemini-mcp`)** — single stripped native binary (~6 MB, `tokio` + `axum`):
  - Full OAuth 2.1 Authorization Server: RFC 9728 (`/.well-known/oauth-protected-resource`), RFC 8414 (`/.well-known/oauth-authorization-server`), RFC 7591 Dynamic Client Registration (`/oauth/register`), mandatory PKCE `S256`, 30-day access tokens, non-rotating persistent refresh tokens by default, signed 30-day `mcp_owner` cookie for 1-click re-approval on trusted Google redirect hosts (`oauth-redirect.googleusercontent.com,gemini.google.com`), CSRF binding, brute-force lockout, and atomic `0600` secret storage.
  - 20 native Rust Desktop Commander tools (`read_file`, `read_multiple_files`, `write_file`, `edit_block`, `create_directory`, `list_directory`, `move_file`, `trash_file`, `get_file_info`, `search_files`, `search_code`, `start_process`, `read_process_output`, `interact_with_process`, `list_sessions`, `force_terminate`, `list_processes`, `kill_process`, `get_config`, `get_system_info`) + optional `mcphub_search` / `mcphub_call` bridge + optional `--upstream-url` proxy mode.
  - Built-in 16-check empirical E2E suite (`bb-gemini-mcp self-test`).
- **BB Plugin (`server.ts`, `host.ts`, `app.tsx`, `src/`)**:
  - Cross-OS host lifecycle & tunnel manager (`cloudflared` Quick Tunnel, reverse proxy/Caddy, or Tailscale Funnel).
  - BB sidebar dashboard (`Gemini Commander`), CLI (`bb gemini-commander ...`), agent tools (`gemini_commander_status`, `gemini_commander_self_test`), and bundled skill (`skills/gemini-commander/SKILL.md`).

## Quick Start

```bash
npm run typecheck
npm test
bb plugin build
cd rust && cargo build --release
```

Install on BB from GitHub:

```bash
bb plugin install git:https://github.com/VKirill/bb-plugin-gemini-commander.git@semver:^0.1.0
```
