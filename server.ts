import {
  PluginCliError,
  cliCommand,
  defineCli,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { rpcContract } from "./src/contracts/rpc.js";
import { createGatewayService } from "./src/modules/gateway/server/service.js";

export { rpcContract };

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    mcphubApiKey: {
      type: "string",
      label: "MCPHub Bearer API key (optional bridge)",
      secret: true,
    },
  });

  const service = createGatewayService({
    bb,
    getSecretKey: async () => (await settings.get()).mcphubApiKey ?? "",
  });

  bb.rpc.register(rpcContract, {
    dashboard: (input) => service.getDashboard(input?.hostId),
    start: (input) => service.start(input?.hostId),
    stop: (input) => service.stop(input?.hostId),
    restart: (input) => service.restart(input?.hostId),
    buildRust: (input) => service.buildRust(input?.hostId),
    selfTest: (input) => service.selfTest(input?.hostId),
    getOwnerCode: (input) => service.getOwnerCode(input?.hostId),
    rotateOwnerCode: (input) => service.rotateOwnerCode(input?.hostId),
    revokeClient: (input) => service.revokeClient(input.clientId, input.hostId),
    saveConfig: (input) => service.saveConfig(input),
    connectAccounts: (input) => service.connectAccounts(input),
  });

  bb.background.schedule("auto-sync-gemini-accounts", "0 */6 * * *", async () => {
    const cfg = await service.loadConfig();
    if (!cfg.autoSyncAccounts) return;
    try {
      const dash = await service.getDashboard();
      if (!dash.status?.running || !dash.status.publicUrl.startsWith("https://")) return;
      await service.connectAccounts({ alwaysAllow: true });
    } catch (err) {
      bb.log.warn(`Scheduled auto-sync-gemini-accounts failed: ${String(err)}`);
    }
  });

  bb.cli.register(
    defineCli({
      name: "gemini-commander",
      summary: "Manage the Rust OAuth 2.1 + Desktop Commander MCP gateway for Google Gemini Custom Apps",
      commands: {
        status: cliCommand({
          summary: "Show Gemini Commander gateway status on a BB machine",
          options: {
            host: { type: "string", description: "Target BB host ID (defaults to configured/primary)" },
            json: { type: "boolean", description: "Emit machine-readable JSON" },
          },
          async run(input) {
            const state = await service.getDashboard(input.options.host);
            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(state, null, 2) };
            }
            const s = state.status;
            if (!s) {
              return { exitCode: 1, stderr: state.error ?? "Host status unavailable" };
            }
            const lines = [
              `Host: ${state.selectedHostId} (${s.hostname} / ${s.platform}-${s.arch})`,
              `Status: ${s.running ? "RUNNING" : "STOPPED"} | Binary: ${s.binaryVersion ?? "missing"}`,
              `Public MCP URL: ${s.publicUrl}`,
              `Listen URL: ${s.listenUrl} | Tunnel: ${s.tunnelMode}${s.tunnelUrl ? ` (${s.tunnelUrl})` : ""}`,
              `Tools: ${s.toolsCount} | Clients: ${s.clientsCount} | Active tokens: ${s.activeAccessTokens} access / ${s.activeRefreshTokens} refresh`,
              `MCPHub bridge: ${s.mcphubBridge ? "on" : "off"} | Upstream proxy: ${s.upstreamProxy ? "on" : "off"}`,
            ];
            return { exitCode: 0, stdout: lines.join("\n") };
          },
        }),
        start: cliCommand({
          summary: "Start the Rust Gemini Commander gateway (and configured tunnel)",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            json: { type: "boolean", description: "Emit JSON" },
          },
          async run(input) {
            const state = await service.start(input.options.host);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(state, null, 2)
                : `Started Gemini Commander on ${state.selectedHostId}: ${state.status?.publicUrl ?? ""}`,
            };
          },
        }),
        stop: cliCommand({
          summary: "Stop the Rust Gemini Commander gateway and tunnel",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            json: { type: "boolean", description: "Emit JSON" },
          },
          async run(input) {
            const state = await service.stop(input.options.host);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(state, null, 2)
                : `Stopped Gemini Commander on ${state.selectedHostId}`,
            };
          },
        }),
        restart: cliCommand({
          summary: "Restart the Rust Gemini Commander gateway",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            json: { type: "boolean", description: "Emit JSON" },
          },
          async run(input) {
            const state = await service.restart(input.options.host);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(state, null, 2)
                : `Restarted Gemini Commander on ${state.selectedHostId}: ${state.status?.publicUrl ?? ""}`,
            };
          },
        }),
        build: cliCommand({
          summary: "Compile and install the Rust bb-gemini-mcp binary on the target host",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            json: { type: "boolean", description: "Emit JSON" },
          },
          async run(input) {
            const res = await service.buildRust(input.options.host);
            if (!res.ok) {
              throw new PluginCliError(res.output || "Rust build failed", { code: "build_failed" });
            }
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(res, null, 2)
                : `Built Rust binary at ${res.binaryPath}`,
            };
          },
        }),
        "self-test": cliCommand({
          summary: "Run the 16-check OAuth 2.1 + MCP E2E self-test",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            json: { type: "boolean", description: "Emit JSON" },
          },
          async run(input) {
            const report = await service.selfTest(input.options.host);
            if (input.options.json) {
              return { exitCode: report.ok ? 0 : 1, stdout: JSON.stringify(report, null, 2) };
            }
            const lines = report.checks.map(
              (c) => `${c.ok ? "PASS" : "FAIL"}  ${c.name} — ${c.detail}`,
            );
            lines.push(`Summary: ${report.passed}/${report.checks.length} passed`);
            return { exitCode: report.ok ? 0 : 1, stdout: lines.join("\n") };
          },
        }),
        "owner-code": cliCommand({
          summary: "Show owner_code status (use --reveal to print value)",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            reveal: { type: "boolean", description: "Print raw owner_code" },
          },
          async run(input) {
            const res = await service.getOwnerCode(input.options.host);
            if (!res.exists || !res.ownerCode) {
              return { exitCode: 1, stderr: `owner_code not yet generated in ${res.confDir} (start gateway first)` };
            }
            return {
              exitCode: 0,
              stdout: input.options.reveal
                ? res.ownerCode
                : `owner_code exists in ${res.confDir}/owner_code (pass --reveal to print)`,
            };
          },
        }),
        "rotate-code": cliCommand({
          summary: "Rotate owner_code immediately without restarting the gateway",
          options: {
            host: { type: "string", description: "Target BB host ID" },
          },
          async run(input) {
            await service.rotateOwnerCode(input.options.host);
            return { exitCode: 0, stdout: "Rotated owner_code successfully." };
          },
        }),
        clients: cliCommand({
          summary: "List registered OAuth clients and active token counts",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            json: { type: "boolean", description: "Emit JSON" },
          },
          async run(input) {
            const state = await service.getDashboard(input.options.host);
            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(state.clients, null, 2) };
            }
            if (state.clients.length === 0) {
              return { exitCode: 0, stdout: "No registered OAuth clients." };
            }
            const lines = state.clients.map(
              (c) => `${c.client_id}  ${c.client_name}  tokens=${c.access_tokens}/${c.refresh_tokens}  redirects=${c.redirect_uris.join(",")}`,
            );
            return { exitCode: 0, stdout: lines.join("\n") };
          },
        }),
        revoke: cliCommand({
          summary: "Revoke an OAuth client and all its tokens",
          positionals: [{ name: "clientId", description: "Client ID to revoke", required: true }],
          options: {
            host: { type: "string", description: "Target BB host ID" },
          },
          async run(input) {
            const res = await service.revokeClient(input.positionals.clientId, input.options.host);
            return { exitCode: 0, stdout: `Revoked ${res.clientId} (removed=${res.removed})` };
          },
        }),
        config: cliCommand({
          summary: "Update Gemini Commander gateway configuration",
          options: {
            "public-host": { type: "string", description: "Public HTTPS host (e.g. commander.example.com)" },
            "listen-host": { type: "string", description: "Local bind address (default 127.0.0.1)" },
            "listen-port": {
              type: "integer",
              min: 1024,
              max: 65535,
              description: "Local bind port (default 8025)",
            },
            "allowed-dirs": { type: "string", description: "Comma-separated allowed workspace directories" },
            "tunnel-mode": { type: "enum", values: ["none", "cloudflared", "tailscale"], description: "HTTPS exposure mode" },
            "mcphub-url": { type: "string", description: "Optional MCPHub Smart Routing URL" },
            "upstream-url": { type: "string", description: "Optional upstream Streamable HTTP MCP URL to proxy" },
            "target-host": { type: "string", description: "Default BB host ID" },
            "auto-sync": { type: "boolean", description: "Automatically sync MCP to all signed-in Google accounts via ego-browser on start and every 6h" },
          },
          async run(input) {
            const updated = await service.saveConfig({
              publicHost: input.options["public-host"],
              listenHost: input.options["listen-host"],
              listenPort: input.options["listen-port"],
              allowedDirectories: input.options["allowed-dirs"],
              tunnelMode: input.options["tunnel-mode"],
              mcphubUrl: input.options["mcphub-url"],
              upstreamUrl: input.options["upstream-url"],
              targetHostId: input.options["target-host"],
              autoSyncAccounts: input.options["auto-sync"],
            });
            return { exitCode: 0, stdout: JSON.stringify(updated, null, 2) };
          },
        }),
        "connect-accounts": cliCommand({
          summary: "Automatically connect Gemini Commander MCP to all signed-in Google accounts in ego-browser",
          options: {
            host: { type: "string", description: "Target BB host ID" },
            "skip-always-allow": { type: "boolean", description: "Leave default per-tool ask permissions instead of Always allow" },
            emails: { type: "string", description: "Optional comma-separated email filter" },
            json: { type: "boolean", description: "Emit machine-readable JSON" },
          },
          async run(input) {
            const onlyEmails = input.options.emails
              ? input.options.emails.split(",").map((s) => s.trim()).filter(Boolean)
              : undefined;
            const report = await service.connectAccounts({
              hostId: input.options.host,
              alwaysAllow: !input.options["skip-always-allow"],
              onlyEmails,
            });
            if (input.options.json) {
              return { exitCode: report.ok ? 0 : 1, stdout: JSON.stringify(report, null, 2) };
            }
            if (report.error && report.accounts.length === 0) {
              return { exitCode: 1, stderr: report.error };
            }
            const lines = report.accounts.map(
              (a) => `[u/${a.index}] ${a.email || "(unknown)"}  ${a.status.toUpperCase()}  ${a.detail}`,
            );
            return { exitCode: report.ok ? 0 : 1, stdout: lines.join("\n") };
          },
        }),
      },
    }),
  );

  bb.agents.registerTool({
    name: "gemini_commander_status",
    description: "Inspect the Rust Gemini Commander OAuth 2.1 + Desktop Commander MCP gateway status, public HTTPS URL, connected clients, and recent tool audit log.",
    parameters: z.object({
      hostId: z.string().optional().describe("Optional BB host ID"),
    }),
    async execute(args) {
      const state = await service.getDashboard(args.hostId);
      const summary = {
        selectedHostId: state.selectedHostId,
        running: state.status?.running ?? false,
        publicUrl: state.status?.publicUrl ?? null,
        toolsCount: state.status?.toolsCount ?? 0,
        clientsCount: state.status?.clientsCount ?? 0,
        activeAccessTokens: state.status?.activeAccessTokens ?? 0,
        activeRefreshTokens: state.status?.activeRefreshTokens ?? 0,
        mcphubBridge: state.status?.mcphubBridge ?? false,
        lastSelfTestOk: state.lastSelfTest?.ok ?? null,
        error: state.error,
      };
      return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] };
    },
  });

  bb.agents.registerTool({
    name: "gemini_commander_self_test",
    description: "Run the empirical 16-check OAuth 2.1 + MCP E2E self-test against the running Gemini Commander Rust gateway.",
    parameters: z.object({
      hostId: z.string().optional().describe("Optional BB host ID"),
    }),
    async execute(args) {
      const report = await service.selfTest(args.hostId);
      return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
    },
  });

  bb.agents.registerTool({
    name: "gemini_commander_connect_accounts",
    description: "Automatically scan all signed-in Google accounts in ego-browser, connect Gemini Commander MCP via ?hl=en + OAuth 2.1, and set all tools to Always allow.",
    parameters: z.object({
      hostId: z.string().optional().describe("Optional BB host ID"),
      alwaysAllow: z.boolean().optional().describe("Set all 27 actions to Always allow (default true)"),
      onlyEmails: z.array(z.string()).optional().describe("Optional subset of Google emails to connect"),
    }),
    async execute(args) {
      const report = await service.connectAccounts({
        hostId: args.hostId,
        alwaysAllow: args.alwaysAllow ?? true,
        onlyEmails: args.onlyEmails,
      });
      return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
    },
  });

  bb.log.info("Gemini Commander plugin loaded");
}
