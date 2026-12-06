import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  hostContract,
  type ConnectAccountsReport,
  type HostGatewayStatus,
  type OAuthClientInfo,
  type SelfTestReport,
} from "../../../contracts/host.js";
import type {
  DashboardState,
  HostInfo,
  PluginConfigView,
} from "../../../contracts/rpc.js";
import {
  DEFAULT_ACCESS_TTL_DAYS,
  DEFAULT_LISTEN_HOST,
  DEFAULT_LISTEN_PORT,
  DEFAULT_TRUSTED_REDIRECT_HOSTS,
  buildGatewayInput,
} from "../models.js";

const CONFIG_KV_KEY = "gateway-config";
const LAST_SELFTEST_PREFIX = "last-selftest:";
const LAST_AUTOCONNECT_PREFIX = "last-autoconnect:";
export const CHANGED_CHANNEL = "changed";

export interface StoredGatewayConfig {
  targetHostId: string;
  listenHost: string;
  listenPort: number;
  publicHost: string;
  allowedDirectories: string;
  trustedRedirectHosts: string;
  accessTtlDays: number;
  refreshRotate: boolean;
  tunnelMode: "none" | "cloudflared" | "tailscale";
  upstreamUrl: string;
  mcphubUrl: string;
  autoSyncAccounts: boolean;
}

const DEFAULT_STORED_CONFIG: StoredGatewayConfig = {
  targetHostId: "",
  listenHost: DEFAULT_LISTEN_HOST,
  listenPort: DEFAULT_LISTEN_PORT,
  publicHost: "",
  allowedDirectories: "",
  trustedRedirectHosts: DEFAULT_TRUSTED_REDIRECT_HOSTS,
  accessTtlDays: DEFAULT_ACCESS_TTL_DAYS,
  refreshRotate: false,
  tunnelMode: "cloudflared",
  upstreamUrl: "",
  mcphubUrl: "http://10.8.0.1:12009/mcp/smart",
  autoSyncAccounts: false,
};

export interface GatewayServiceDeps {
  bb: BbPluginApi;
  getSecretKey: () => Promise<string>;
}

export function createGatewayService({ bb, getSecretKey }: GatewayServiceDeps) {
  const hostClient = bb.hosts.experimental_client({ contract: hostContract });

  async function loadConfig(): Promise<StoredGatewayConfig> {
    const saved = await bb.storage.kv.get<Partial<StoredGatewayConfig>>(CONFIG_KV_KEY);
    return { ...DEFAULT_STORED_CONFIG, ...(saved ?? {}) };
  }

  async function saveConfig(patch: Partial<StoredGatewayConfig>): Promise<PluginConfigView> {
    const cur = await loadConfig();
    const next: StoredGatewayConfig = {
      ...cur,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    };
    await bb.storage.kv.set(CONFIG_KV_KEY, next);
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "config" });
    return toConfigView(next, Boolean(await getSecretKey()));
  }

  function toConfigView(cfg: StoredGatewayConfig, hasMcphubApiKey: boolean): PluginConfigView {
    return {
      ...cfg,
      hasMcphubApiKey,
    };
  }

  async function listHosts(): Promise<HostInfo[]> {
    try {
      const hosts = await bb.sdk.hosts.list();
      return hosts.map((h) => ({
        id: h.id,
        name: h.name || h.id,
        connected: h.status === "connected",
      }));
    } catch {
      return [];
    }
  }

  async function resolveHostId(explicit?: string): Promise<{ hosts: HostInfo[]; hostId: string }> {
    const hosts = await listHosts();
    const cfg = await loadConfig();
    const pick =
      explicit?.trim() ||
      cfg.targetHostId.trim() ||
      hosts.find((h) => h.connected && /mac mini|work server/i.test(h.name))?.id ||
      hosts.find((h) => h.connected)?.id ||
      hosts[0]?.id ||
      "";
    return { hosts, hostId: pick };
  }

  async function getDashboard(explicitHostId?: string): Promise<DashboardState> {
    const { hosts, hostId } = await resolveHostId(explicitHostId);
    const cfg = await loadConfig();
    const secret = await getSecretKey();
    const configView = toConfigView(cfg, Boolean(secret));

    let status: HostGatewayStatus | null = null;
    let clients: OAuthClientInfo[] = [];
    let error: string | null = null;

    if (hostId) {
      try {
        status = await hostClient.call(
          "status",
          {
            listenHost: cfg.listenHost,
            listenPort: cfg.listenPort,
            publicHost: cfg.publicHost,
            tunnelMode: cfg.tunnelMode,
          },
          { hostId },
        );
        if (status.running) {
          const res = await hostClient.call(
            "listClients",
            { listenHost: cfg.listenHost, listenPort: cfg.listenPort },
            { hostId },
          );
          clients = res.clients;
        }
      } catch (e: any) {
        error = String(e?.message || e);
      }
    } else {
      error = "No connected BB host available.";
    }

    const lastSelfTest = hostId
      ? (await bb.storage.kv.get<SelfTestReport>(`${LAST_SELFTEST_PREFIX}${hostId}`)) ?? null
      : null;
    const lastAutoConnect = hostId
      ? (await bb.storage.kv.get<ConnectAccountsReport>(`${LAST_AUTOCONNECT_PREFIX}${hostId}`)) ?? null
      : null;

    return {
      hosts,
      selectedHostId: hostId,
      config: configView,
      status,
      clients,
      lastSelfTest,
      lastAutoConnect,
      error,
    };
  }

  async function start(explicitHostId?: string): Promise<DashboardState> {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    const cfg = await loadConfig();
    const secret = await getSecretKey();
    const input = buildGatewayInput(toConfigView(cfg, Boolean(secret)), secret);
    await hostClient.call("start", input, { hostId });
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "start", hostId });
    const dash = await getDashboard(hostId);
    if (cfg.autoSyncAccounts && dash.status?.running && dash.status.publicUrl.startsWith("https://")) {
      void connectAccounts({ hostId, alwaysAllow: true }).catch((err) => {
        bb.log.warn(`Auto-connect on start failed: ${String(err)}`);
      });
    }
    return dash;
  }

  async function stop(explicitHostId?: string): Promise<DashboardState> {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    const cfg = await loadConfig();
    await hostClient.call(
      "stop",
      { listenHost: cfg.listenHost, listenPort: cfg.listenPort },
      { hostId },
    );
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "stop", hostId });
    return getDashboard(hostId);
  }

  async function restart(explicitHostId?: string): Promise<DashboardState> {
    await stop(explicitHostId);
    return start(explicitHostId);
  }

  async function buildRust(explicitHostId?: string) {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    const res = await hostClient.call("buildRust", {}, { hostId });
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "build", hostId });
    return res;
  }

  async function selfTest(explicitHostId?: string): Promise<SelfTestReport> {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    const cfg = await loadConfig();
    const baseUrl = `http://${cfg.listenHost}:${cfg.listenPort}`;
    const report = await hostClient.call("selfTest", { baseUrl }, { hostId });
    await bb.storage.kv.set(`${LAST_SELFTEST_PREFIX}${hostId}`, report);
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "selfTest", hostId });
    return report;
  }

  async function getOwnerCode(explicitHostId?: string) {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    return hostClient.call("getOwnerCode", {}, { hostId });
  }

  async function rotateOwnerCode(explicitHostId?: string) {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    const cfg = await loadConfig();
    const res = await hostClient.call(
      "rotateOwnerCode",
      { listenHost: cfg.listenHost, listenPort: cfg.listenPort },
      { hostId },
    );
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "rotateOwnerCode", hostId });
    return res;
  }

  async function revokeClient(clientId: string, explicitHostId?: string) {
    const { hostId } = await resolveHostId(explicitHostId);
    if (!hostId) throw new Error("No target BB host selected");
    const cfg = await loadConfig();
    const res = await hostClient.call(
      "revokeClient",
      { clientId, listenHost: cfg.listenHost, listenPort: cfg.listenPort },
      { hostId },
    );
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "revokeClient", hostId });
    return res;
  }

  async function connectAccounts(opts?: {
    hostId?: string;
    alwaysAllow?: boolean;
    maxAccounts?: number;
    onlyEmails?: string[];
  }): Promise<ConnectAccountsReport> {
    const { hostId } = await resolveHostId(opts?.hostId);
    if (!hostId) throw new Error("No target BB host selected");
    const dash = await getDashboard(hostId);
    if (!dash.status?.running) {
      throw new Error("Gateway must be running before auto-connecting Google Gemini accounts.");
    }
    const mcpUrl = dash.status.publicUrl;
    if (!mcpUrl.startsWith("https://")) {
      throw new Error(`Public MCP URL must be https:// (got ${mcpUrl}). Enable Tailscale Funnel or reverse proxy first.`);
    }
    const report = await hostClient.call(
      "connectAccounts",
      {
        mcpUrl,
        confDir: dash.status.confDir,
        alwaysAllow: opts?.alwaysAllow ?? true,
        maxAccounts: opts?.maxAccounts ?? 10,
        onlyEmails: opts?.onlyEmails,
      },
      { hostId },
    );
    await bb.storage.kv.set(`${LAST_AUTOCONNECT_PREFIX}${hostId}`, report);
    bb.realtime.publish(CHANGED_CHANNEL, { reason: "connectAccounts", hostId });
    return report;
  }

  return {
    loadConfig,
    saveConfig,
    getDashboard,
    start,
    stop,
    restart,
    buildRust,
    selfTest,
    getOwnerCode,
    rotateOwnerCode,
    revokeClient,
    connectAccounts,
  };
}
