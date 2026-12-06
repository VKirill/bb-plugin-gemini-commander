import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const auditEntrySchema = z.object({
  timestamp: z.string(),
  tool: z.string(),
  args_summary: z.string(),
  duration_ms: z.number(),
  ok: z.boolean(),
  error: z.string().nullable().optional(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const oauthClientSchema = z.object({
  client_id: z.string(),
  client_name: z.string(),
  redirect_uris: z.array(z.string()),
  created_at: z.number(),
  access_tokens: z.number(),
  refresh_tokens: z.number(),
});
export type OAuthClientInfo = z.infer<typeof oauthClientSchema>;

export const selfTestCheckSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  detail: z.string(),
});

export const selfTestReportSchema = z.object({
  ok: z.boolean(),
  passed: z.number(),
  failed: z.number(),
  checks: z.array(selfTestCheckSchema),
});
export type SelfTestReport = z.infer<typeof selfTestReportSchema>;

export const gatewayConfigInputSchema = z.object({
  listenHost: z.string().default("127.0.0.1"),
  listenPort: z.number().int().min(1024).max(65535).default(8025),
  publicHost: z.string().default(""),
  confDir: z.string().default(""),
  allowedDirectories: z.string().default(""),
  trustedRedirectHosts: z.string().default("oauth-redirect.googleusercontent.com,gemini.google.com"),
  accessTtlDays: z.number().int().min(1).max(365).default(30),
  refreshRotate: z.boolean().default(false),
  tunnelMode: z.enum(["none", "cloudflared", "tailscale"]).default("none"),
  upstreamUrl: z.string().default(""),
  mcphubUrl: z.string().default(""),
  mcphubApiKey: z.string().default(""),
});
export type GatewayConfigInput = z.infer<typeof gatewayConfigInputSchema>;

export const hostStatusSchema = z.object({
  platform: z.string(),
  arch: z.string(),
  hostname: z.string(),
  binaryPath: z.string().nullable(),
  binaryVersion: z.string().nullable(),
  cargoAvailable: z.boolean(),
  cloudflaredAvailable: z.boolean(),
  tailscaleAvailable: z.boolean(),
  running: z.boolean(),
  pid: z.number().nullable(),
  listenUrl: z.string(),
  publicUrl: z.string(),
  tunnelMode: z.enum(["none", "cloudflared", "tailscale"]),
  tunnelUrl: z.string().nullable(),
  tunnelRunning: z.boolean(),
  uptimeSecs: z.number().nullable(),
  clientsCount: z.number(),
  activeAccessTokens: z.number(),
  activeRefreshTokens: z.number(),
  activeSessions: z.number(),
  toolsCount: z.number(),
  allowedDirs: z.array(z.string()),
  mcphubBridge: z.boolean(),
  upstreamProxy: z.boolean(),
  confDir: z.string(),
  ownerCodeExists: z.boolean(),
  audit: z.array(auditEntrySchema),
  lastError: z.string().nullable(),
});
export type HostGatewayStatus = z.infer<typeof hostStatusSchema>;

export const hostContract = defineRpcContract({
  status: {
    input: z.object({
      listenHost: z.string().optional(),
      listenPort: z.number().int().optional(),
      confDir: z.string().optional(),
      publicHost: z.string().optional(),
      tunnelMode: z.enum(["none", "cloudflared", "tailscale"]).optional(),
    }),
    output: hostStatusSchema,
  },
  start: {
    input: gatewayConfigInputSchema,
    output: hostStatusSchema,
  },
  stop: {
    input: z.object({
      listenHost: z.string().optional(),
      listenPort: z.number().int().optional(),
      confDir: z.string().optional(),
    }),
    output: hostStatusSchema,
  },
  buildRust: {
    input: z.object({
      pluginRoot: z.string().optional(),
    }),
    output: z.object({
      ok: z.boolean(),
      binaryPath: z.string().nullable(),
      output: z.string(),
    }),
  },
  selfTest: {
    input: z.object({
      baseUrl: z.string(),
      confDir: z.string().optional(),
    }),
    output: selfTestReportSchema,
  },
  getOwnerCode: {
    input: z.object({ confDir: z.string().optional() }),
    output: z.object({
      exists: z.boolean(),
      ownerCode: z.string().nullable(),
      confDir: z.string(),
    }),
  },
  rotateOwnerCode: {
    input: z.object({
      listenHost: z.string().optional(),
      listenPort: z.number().int().optional(),
      confDir: z.string().optional(),
    }),
    output: z.object({
      ok: z.boolean(),
      ownerCode: z.string(),
    }),
  },
  listClients: {
    input: z.object({
      listenHost: z.string().optional(),
      listenPort: z.number().int().optional(),
      confDir: z.string().optional(),
    }),
    output: z.object({
      clients: z.array(oauthClientSchema),
    }),
  },
  revokeClient: {
    input: z.object({
      clientId: z.string().min(1),
      listenHost: z.string().optional(),
      listenPort: z.number().int().optional(),
      confDir: z.string().optional(),
    }),
    output: z.object({
      ok: z.boolean(),
      removed: z.boolean(),
      clientId: z.string(),
    }),
  },
});
