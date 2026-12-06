# BB Gemini Commander

![BB Gemini Commander Preview](docs/preview.png)

> [!IMPORTANT]
> **Connect Google Gemini (Web, Desktop App, and Mobile) directly to any BB machine** using a single native Rust OAuth 2.1 + Streamable HTTP MCP gateway — giving Gemini full access to your local workspace, terminal, BB Hub skills, BB instructions, BB threads, and optional MCPHub bridge **on Gemini's own consumer quota** (separate from Antigravity/CLI quotas).

---

## Why This Plugin Exists

Google Gemini Custom Apps (Custom MCP Connectors) let you mention `@AppName` inside any Gemini chat and let Gemini read files, edit code, and run commands directly on your machine. However, connecting Gemini to a local machine out of the box requires solving four painful problems:

1. **Strict OAuth 2.1 requirements:** Google Gemini refuses plain Bearer-token MCP servers. It requires RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration, mandatory PKCE (`S256`), and an interactive owner approval page.
2. **Short-lived sessions and repeated logins:** Naive OAuth proxies expire every hour or rotate refresh tokens aggressively, forcing constant re-authentication.
3. **Heavy multi-process stacks:** Running Node `supergateway` + Desktop Commander + a separate Python OAuth proxy means juggling three runtimes, fragile PATHs, and manual launchd/systemd/Task Scheduler scripts.
4. **No BB Hub context:** Standard Desktop Commander knows nothing about your BB workspace rules (`AGENTS.md`), your BB Hub skill library, or your BB projects and threads.

**BB Gemini Commander** replaces the entire stack with a **single ~6 MB native Rust binary (`bb-gemini-mcp`)** managed end-to-end by a native **BB plugin** (UI dashboard, CLI, agent tools, cross-OS host lifecycle, Tailscale Funnel / Cloudflare Tunnel automation, and multi-account Google auto-connect).

---

## Architecture

```mermaid
flowchart LR
    G["Google Gemini<br/>(Web / Gemini.app / Mobile)"] -->|"HTTPS (Tailscale Funnel /<br/>Cloudflare / Reverse Proxy)"| R["bb-gemini-mcp (Rust)<br/>OAuth 2.1 + Streamable HTTP MCP"]
    R -->|"20 native tools"| FS["Workspace Files, Search<br/>& Persistent Shell"]
    R -->|"5 native BB tools"| BB["BB Hub CLI & Rules<br/>(AGENTS.md, Skills, Threads)"]
    R -->|"2 optional bridge tools"| MH["MCPHub Smart Routing<br/>(Telegram, SEO, GitHub, etc.)"]
    UI["BB Dashboard, CLI &<br/>6h Auto-Sync Schedule"] -->|"Host RPC"| R
    UI -->|"ego-browser (?hl=en)"| G
```

---

## Key Features

### 1. Native Rust Engine (`rust/bb-gemini-mcp`)
- Single stripped binary built on `tokio` + `axum` with millisecond tool execution and zero Python/Node runtime overhead.
- **Full OAuth 2.1 Authorization Server:**
  - `/.well-known/oauth-protected-resource` (RFC 9728) and `/.well-known/oauth-authorization-server` (RFC 8414).
  - `/oauth/register` (RFC 7591 Dynamic Client Registration) with redirect URI validation and rate limiting.
  - Mandatory PKCE `S256` (plain PKCE rejected).
  - **30-day access tokens** and **persistent non-rotating refresh tokens** by default (optional `--refresh-rotate`).
  - **1-click re-approval cookie:** signed 30-day `mcp_owner` cookie lets you re-approve trusted Google redirect hosts (`oauth-redirect.googleusercontent.com`, `gemini.google.com`) in one click without re-typing `owner_code`.
  - **Defense in depth:** CSRF token binding, brute-force lockout, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, atomic `0600` secret storage in `~/.config/bb-gemini-commander`, allowed directory jail (`--allowed-dirs`), destructive shell guard, and a live 200-entry tool call audit ring buffer.
- **Built-in 16-check empirical self-test (`bb-gemini-mcp self-test`):** verifies discovery metadata, 401 challenges, DCR rejection/acceptance, PKCE enforcement, security headers, 30-day token issuance, non-rotating refresh, 1-click cookie vs untrusted host blocking, and live MCP JSON-RPC calls.
- **Optional upstream proxy mode (`--upstream-url`):** forwards authenticated MCP traffic to any local Streamable HTTP MCP server if you prefer an external backend.

### 2. All 27 Built-in Tools

| Category | Count | Tools |
|---|--:|---|
| **Filesystem & Editing** | 9 | `read_file`, `read_multiple_files`, `write_file`, `edit_block`, `create_directory`, `list_directory`, `move_file`, `trash_file`, `get_file_info` |
| **Search** | 2 | `search_files`, `search_code` |
| **Terminal & Processes** | 7 | `start_process`, `read_process_output`, `interact_with_process`, `list_sessions`, `force_terminate`, `list_processes`, `kill_process` |
| **System & Config** | 2 | `get_config`, `get_system_info` |
| **BB Hub Integration** | 5 | `bb_get_instructions`, `bb_skills_list`, `bb_skill_read`, `bb_projects_list`, `bb_threads` |
| **MCPHub Bridge *(optional)*** | 2 | `mcphub_search`, `mcphub_call` |

> [!TIP]
> **Automatic BB context:** During MCP `initialize`, the gateway instructs Gemini to call `bb_get_instructions` (loading `~/AGENTS.md`, `~/.bb/AGENTS.md`, project `AGENTS.md`, and `bb status`) and `bb_skills_list` / `bb_skill_read` (pulling any skill directly from your BB Hub) before editing code — while keeping write access strictly locked inside `allowedDirectories`.

### 3. Permanent HTTPS Exposure (3 Modes)
- **Tailscale Funnel *(recommended)*:** automatically detects your permanent MagicDNS hostname (`https://<host>.<tailnet>.ts.net/mcp`) via `tailscale status --self --json` and configures `tailscale funnel --bg <port>`. Your URL never changes across restarts.
- **Cloudflare Quick Tunnel:** zero-config instant `*.trycloudflare.com` HTTPS URL for quick testing (URL changes on restart).
- **Custom Reverse Proxy / Caddy / Nginx:** bind locally to `127.0.0.1:8025` and route `/.well-known/`, `/oauth/`, and `/mcp` from your own domain.

### 4. Multi-Account Google Auto-Connect (`v0.3+`)
- Automatically scans **every** signed-in Google account in `ego-browser` (`u/0`, `u/1`, `u/2`, ...).
- Uses `?hl=en` on `gemini.google.com/u/{i}/customize/connectors?hl=en` so Google's **Create custom app** button is exposed even on accounts whose default locale hides it.
- Idempotently connects your live HTTPS MCP URL, completes Google Account Linking + OAuth approval (via 1-click cookie or `owner_code` read locally — never logged), and switches all 27 actions to **`Always allow`**.
- Runs on demand (BB UI button, CLI `bb gemini-commander connect-accounts`, or agent tool `gemini_commander_connect_accounts`), optionally on gateway start, and automatically every 6 hours via BB's built-in `auto-sync-gemini-accounts` schedule when `autoSyncAccounts` is enabled.

---

## Installation

### 1. Install the Plugin in BB

```bash
bb plugin install 'git:https://github.com/VKirill/bb-plugin-gemini-commander.git@semver:^0.3.0'
```

### 2. Build the Rust Engine on Your Target Machine

Click **Build Rust** in the **Gemini Commander** sidebar panel in BB, or run:

```bash
bb gemini-commander build --host <your-host-id>
```

*(Requires `cargo` / Rust toolchain on the target machine; installs the binary atomically to `~/.local/bin/bb-gemini-mcp`.)*

### 3. Configure and Start

**Option A — Permanent HTTPS via Tailscale Funnel (recommended):**

```bash
# One-time setup on the host machine
tailscale up
sudo tailscale set --operator=$USER   # Linux/macOS so BB host can manage Funnel

# Configure and start from BB CLI
bb gemini-commander config \
  --target-host <your-host-id> \
  --tunnel-mode tailscale \
  --allowed-dirs "/path/to/workspace" \
  --auto-sync

bb gemini-commander start --host <your-host-id>
bb gemini-commander self-test --host <your-host-id>
```

**Option B — Instant test with Cloudflare Quick Tunnel:**

```bash
bb gemini-commander config \
  --target-host <your-host-id> \
  --tunnel-mode cloudflared \
  --allowed-dirs "/path/to/workspace"

bb gemini-commander start --host <your-host-id>
```

**Optional — Connect your MCPHub Smart Routing bridge:**

```bash
bb plugin config gemini-commander set mcphubApiKey "<your-mcphub-token>"
bb gemini-commander config --mcphub-url "http://10.8.0.1:12009/mcp/smart"
bb gemini-commander restart --host <your-host-id>
```

### 4. Connect to Google Gemini

- **Automatic (all signed-in Google accounts in `ego-browser`):**
  Click **Auto-Connect All Accounts** in BB's **Gemini Commander** panel, or run:
  ```bash
  bb gemini-commander connect-accounts --host <your-host-id>
  ```
- **Manual (any browser or `Gemini.app`):**
  1. Open `https://gemini.google.com/customize/connectors?hl=en` → **Custom** → paste your public MCP URL (`https://.../mcp`).
  2. Approve the connection once using `owner_code` (click **Copy Code** in the BB UI or run `bb gemini-commander owner-code --reveal`).
  3. Open the connected **Bb Gemini Commander** card → set **Write / delete** to **Always allow**.
  4. In any Gemini chat, type `@Bb Gemini Commander` and ask Gemini to inspect your repo, pull BB skills, or build code.

---

## CLI & Agent Tools Reference

| Command | Purpose |
|---|---|
| `bb gemini-commander status [--host <id>] [--json]` | Show running status, public HTTPS URL, tools, clients, and active tokens |
| `bb gemini-commander start \| stop \| restart` | Manage the Rust gateway and configured tunnel (with PID-file reload safety) |
| `bb gemini-commander build` | Compile and atomically install `bb-gemini-mcp` on the target host |
| `bb gemini-commander self-test` | Run the 16-check OAuth 2.1 + MCP E2E verification suite |
| `bb gemini-commander connect-accounts [--emails a,b] [--skip-always-allow]` | Auto-connect all signed-in Google accounts in `ego-browser` |
| `bb gemini-commander owner-code [--reveal]` / `rotate-code` | Check, reveal, or live-rotate `owner_code` without restarting |
| `bb gemini-commander clients` / `revoke <clientId>` | Inspect registered OAuth clients or revoke a client and all its tokens |
| `bb gemini-commander config [options]` | Update host, port, tunnel mode, allowed dirs, MCPHub URL, and `--auto-sync` |

**Registered BB Agent Tools:** `gemini_commander_status`, `gemini_commander_self_test`, `gemini_commander_connect_accounts`.

---

## Local Development & Testing

```bash
# TypeScript plugin checks
npm install
npm run typecheck
npm test
bb plugin build

# Rust core checks
cd rust
cargo test
cargo build --release
```

Cross-OS CI verifies both the TypeScript plugin and Rust binary on **Ubuntu**, **macOS**, and **Windows** on every push and release tag.

---

## Credits & Inspiration

- Inspired by [kuraneko1/gemini-desktop-commander-mcp](https://github.com/kuraneko1/gemini-desktop-commander-mcp) and [@_ryu15_](https://x.com/_ryu15_) for pioneering the OAuth 2.1 + 1-click cookie workflow for Google Gemini Custom Apps.
- Built for [BB](https://getbb.app) with Rust (`tokio` / `axum`) and `@get-bb/plugin-sdk`.
- License: MIT
