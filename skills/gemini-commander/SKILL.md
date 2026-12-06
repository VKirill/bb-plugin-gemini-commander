---
name: gemini-commander
description: "Manage the BB Gemini Commander plugin: high-speed Rust OAuth 2.1 + Desktop Commander Streamable HTTP MCP gateway that connects Google Gemini Custom Apps (Web/App/Mobile, separate quota from Antigravity) to any BB machine."
---

# Gemini Commander (`bb gemini-commander`)

Connect Google Gemini Web/App Custom Apps (`https://gemini.google.com/customize/connectors`) to any BB machine through a compiled Rust OAuth 2.1 + Desktop Commander MCP gateway (`bb-gemini-mcp`).

## Commands

```bash
bb gemini-commander status [--host <id>] [--json]
bb gemini-commander start [--host <id>]
bb gemini-commander stop [--host <id>]
bb gemini-commander restart [--host <id>]
bb gemini-commander build [--host <id>]
bb gemini-commander self-test [--host <id>] [--json]
bb gemini-commander owner-code [--host <id>] [--reveal]
bb gemini-commander rotate-code [--host <id>]
bb gemini-commander clients [--host <id>] [--json]
bb gemini-commander revoke <clientId> [--host <id>]
bb gemini-commander config [--tunnel-mode cloudflared|none|tailscale] [--public-host <host>] [--allowed-dirs <paths>] [--mcphub-url <url>]
```

## Security & OAuth 2.1 Model

- Implements RFC 9728 (`/.well-known/oauth-protected-resource`), RFC 8414 (`/.well-known/oauth-authorization-server`), RFC 7591 DCR (`/oauth/register`), PKCE `S256` mandatory (`plain` rejected), 30-day access tokens, non-rotating persistent refresh tokens by default, and 1-click signed `mcp_owner` cookie re-approval strictly for trusted Google redirect hosts (`oauth-redirect.googleusercontent.com,gemini.google.com`).
- Never paste or log `owner_code`, `master_bearer`, `cookie_secret`, or `store.json` contents into chat or git commits.
- Local bind defaults to `127.0.0.1:8025`; public HTTPS exposure goes through Cloudflare Quick Tunnel (`cloudflared`), a reverse proxy (Caddy/Angie), or Tailscale Funnel at the origin root.
