---
name: gemini-commander
description: Manage the Rust OAuth 2.1 + Desktop Commander + BB Hub MCP gateway for Google Gemini Custom Apps (status, start/stop/restart, Tailscale Funnel / Cloudflare tunnel, 16-check self-test, multi-account auto-connect via ego-browser, and client revocation).
---

# Gemini Commander (BB Plugin)

Use this skill when operating or troubleshooting `bb-plugin-gemini-commander` (`gemini-commander`).

## Architecture

- **Rust binary (`bb-gemini-mcp`)**: single native OAuth 2.1 + Streamable HTTP MCP server (~6 MB) with 27 tools:
  - 20 Desktop Commander tools (file read/write/edit/search, trash, persistent shell sessions, process management, system info).
  - 5 BB Hub tools (`bb_get_instructions`, `bb_skills_list`, `bb_skill_read`, `bb_projects_list`, `bb_threads`).
  - 2 optional MCPHub bridge tools (`mcphub_search`, `mcphub_call`).
- **OAuth 2.1 security**: RFC 9728, RFC 8414, RFC 7591 DCR, mandatory PKCE S256, 30-day access tokens, persistent non-rotating refresh tokens, signed 30-day 1-click re-approval cookie on trusted Google redirect hosts, CSRF binding, brute-force lockout, and `0600` secrets in `~/.config/bb-gemini-commander`.
- **Multi-account auto-connect**: scans signed-in Google accounts (`u/0`, `u/1`, ...) in `ego-browser` using `?hl=en`, connects the live HTTPS MCP URL, approves OAuth locally, and sets all 27 actions to `Always allow`. Runs on demand, on gateway start (when `autoSyncAccounts` is enabled), and every 6 hours via `auto-sync-gemini-accounts`.

## Commands

```bash
bb gemini-commander status [--host <id>]
bb gemini-commander start [--host <id>]
bb gemini-commander restart [--host <id>]
bb gemini-commander stop [--host <id>]
bb gemini-commander build [--host <id>]
bb gemini-commander self-test [--host <id>]
bb gemini-commander connect-accounts [--host <id>] [--emails <csv>] [--skip-always-allow]
bb gemini-commander clients [--host <id>]
bb gemini-commander revoke <clientId> [--host <id>]
bb gemini-commander owner-code [--reveal] [--host <id>]
bb gemini-commander rotate-code [--host <id>]
bb gemini-commander config --tunnel-mode tailscale --allowed-dirs /path/to/workspace --auto-sync
```

## Agent Tools

- `gemini_commander_status`: check live gateway state, public URL, clients, and recent tool call audit log.
- `gemini_commander_self_test`: run the 16-check OAuth 2.1 + MCP E2E verification suite.
- `gemini_commander_connect_accounts`: automatically connect all signed-in Google accounts in `ego-browser` and enable `Always allow`.

## Rules

- Never print `owner_code`, `master_bearer`, `cookie_secret`, or `mcphubApiKey` in chat or commits.
- Always open Gemini Connectors with `?hl=en` (`https://gemini.google.com/customize/connectors?hl=en`) when creating a custom app manually, because Google hides the Custom button in some non-English locales.
