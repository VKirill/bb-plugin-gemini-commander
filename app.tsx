import { useCallback, useEffect, useState } from "react";
import {
  definePluginApp,
  useRealtime,
  useRpc,
  UrlLink,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { rpcContract } from "./src/contracts/rpc.js";
import type { DashboardState, PluginConfigView } from "./src/contracts/rpc.js";
import { formatUptime, maskSecret } from "./src/modules/gateway/models.js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./app.css";

function GeminiCommanderPage() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<DashboardState | null>(null);
  const [selectedHost, setSelectedHost] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [ownerCode, setOwnerCode] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [form, setForm] = useState<PluginConfigView | null>(null);

  const load = useCallback(
    async (hostId?: string) => {
      try {
        const res = await rpc.call("dashboard", hostId ? { hostId } : {});
        setData(res);
        setSelectedHost(res.selectedHostId);
        setForm((prev) => prev ?? res.config);
      } catch (e: any) {
        toast.error(String(e?.message || e));
      }
    },
    [rpc],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useRealtime("changed", () => {
    void load(selectedHost || undefined);
  });

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e: any) {
      toast.error(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const handleRevealCode = async () => {
    if (revealed) {
      setRevealed(false);
      return;
    }
    await runAction("code", async () => {
      const res = await rpc.call("getOwnerCode", { hostId: selectedHost || undefined });
      if (!res.exists || !res.ownerCode) {
        toast.info("Start the gateway once to generate owner_code.");
        return;
      }
      setOwnerCode(res.ownerCode);
      setRevealed(true);
    });
  };

  const handleCopyCode = async () => {
    await runAction("copy-code", async () => {
      const res = await rpc.call("getOwnerCode", { hostId: selectedHost || undefined });
      if (!res.ownerCode) {
        toast.info("owner_code not generated yet.");
        return;
      }
      setOwnerCode(res.ownerCode);
      await copyText(res.ownerCode, "owner_code");
    });
  };

  const status = data?.status ?? null;
  const selfTest = data?.lastSelfTest ?? null;
  const autoConnect = data?.lastAutoConnect ?? null;

  return (
    <div className="gc-page">
      <div className="gc-header">
        <div className="gc-title-group">
          <h1 className="gc-title">Gemini Commander</h1>
          <p className="gc-subtitle">
            Rust OAuth 2.1 + Desktop Commander MCP gateway for Google Gemini Custom Apps (separate quota from Antigravity).
          </p>
        </div>

        <div className="gc-actions">
          {data && data.hosts.length > 0 && (
            <select
              className="gc-select"
              value={selectedHost}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedHost(next);
                setOwnerCode(null);
                setRevealed(false);
                void load(next);
              }}
            >
              {data.hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} {h.connected ? "" : "(offline)"}
                </option>
              ))}
            </select>
          )}

          {status?.running ? (
            <>
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  runAction("restart", async () => {
                    const res = await rpc.call("restart", { hostId: selectedHost || undefined });
                    setData(res);
                    toast.success("Gateway restarted");
                  })
                }
              >
                Restart
              </Button>
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  runAction("stop", async () => {
                    const res = await rpc.call("stop", { hostId: selectedHost || undefined });
                    setData(res);
                    toast.success("Gateway stopped");
                  })
                }
              >
                Stop
              </Button>
            </>
          ) : (
            <Button
              disabled={busy !== null}
              onClick={() =>
                runAction("start", async () => {
                  const res = await rpc.call("start", { hostId: selectedHost || undefined });
                  setData(res);
                  toast.success("Gateway started");
                })
              }
            >
              {busy === "start" ? "Starting..." : "Start Gateway"}
            </Button>
          )}

          <Button
            variant="outline"
            disabled={busy !== null || !status?.running}
            onClick={() =>
              runAction("selftest", async () => {
                const report = await rpc.call("selfTest", { hostId: selectedHost || undefined });
                await load(selectedHost || undefined);
                if (report.ok) {
                  toast.success(`Self-test PASSED (${report.passed}/${report.checks.length})`);
                } else {
                  toast.error(`Self-test FAILED (${report.failed} failed)`);
                }
              })
            }
          >
            {busy === "selftest" ? "Testing..." : "Run Self-Test"}
          </Button>

          <Button
            variant="outline"
            disabled={busy !== null || !status?.cargoAvailable}
            onClick={() =>
              runAction("build", async () => {
                const res = await rpc.call("buildRust", { hostId: selectedHost || undefined });
                if (res.ok) {
                  toast.success(`Built ${res.binaryPath}`);
                  await load(selectedHost || undefined);
                } else {
                  toast.error(res.output || "Rust build failed");
                }
              })
            }
          >
            {busy === "build" ? "Building..." : "Build Rust"}
          </Button>
        </div>
      </div>

      {data?.error && (
        <div className="gc-card">
          <span className="gc-pill gc-pill-err">Error: {data.error}</span>
        </div>
      )}

      <div className="gc-grid">
        <div className="gc-stat">
          <span className="gc-stat-label">Status</span>
          <span className="gc-stat-value">
            <span className={`gc-pill ${status?.running ? "gc-pill-ok" : "gc-pill-stop"}`}>
              {status?.running ? "Running" : "Stopped"}
            </span>
          </span>
        </div>
        <div className="gc-stat">
          <span className="gc-stat-label">Engine</span>
          <span className="gc-stat-value">{status?.binaryVersion ?? "Not built"}</span>
        </div>
        <div className="gc-stat">
          <span className="gc-stat-label">Tools / Uptime</span>
          <span className="gc-stat-value">
            {status?.toolsCount ?? 0} tools · {formatUptime(status?.uptimeSecs ?? null)}
          </span>
        </div>
        <div className="gc-stat">
          <span className="gc-stat-label">OAuth Clients / Tokens</span>
          <span className="gc-stat-value">
            {status?.clientsCount ?? 0} clients · {status?.activeAccessTokens ?? 0} access / {status?.activeRefreshTokens ?? 0} refresh
          </span>
        </div>
      </div>

      <div className="gc-card">
        <h2 className="gc-card-title">Connect to Google Gemini Custom Apps</h2>
        <div className="gc-row">
          <span className="gc-code">{status?.publicUrl ?? "Start gateway to get public MCP URL"}</span>
          {status?.publicUrl && (
            <Button size="sm" variant="outline" onClick={() => copyText(status.publicUrl, "MCP URL")}>
              Copy URL
            </Button>
          )}
          <Button
            size="sm"
            disabled={busy !== null || !status?.running || !status?.publicUrl.startsWith("https://")}
            onClick={() =>
              runAction("autoconnect", async () => {
                const report = await rpc.call("connectAccounts", {
                  hostId: selectedHost || undefined,
                  alwaysAllow: true,
                });
                await load(selectedHost || undefined);
                if (report.ok) {
                  const connectedCount = report.accounts.filter((a) => a.status === "connected" || a.status === "already_connected").length;
                  toast.success(`Synced ${connectedCount}/${report.accounts.length} Google accounts`);
                } else {
                  toast.error(report.error || "Some Google accounts failed to connect");
                }
              })
            }
          >
            {busy === "autoconnect" ? "Connecting accounts..." : "Auto-Connect All Accounts"}
          </Button>
          <UrlLink href="https://gemini.google.com/customize/connectors?hl=en">
            Open Gemini Connectors
          </UrlLink>
        </div>
        <div className="gc-row">
          <span className="gc-code">
            owner_code: {revealed ? ownerCode ?? "—" : maskSecret(ownerCode || (status?.ownerCodeExists ? "stored-secret" : null))}
          </span>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={handleRevealCode}>
            {revealed ? "Hide" : "Reveal"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={handleCopyCode}>
            Copy Code
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null || !status?.running}
            onClick={() =>
              runAction("rotate", async () => {
                const res = await rpc.call("rotateOwnerCode", { hostId: selectedHost || undefined });
                setOwnerCode(res.ownerCode);
                setRevealed(true);
                toast.success("owner_code rotated");
              })
            }
          >
            Rotate Code
          </Button>
        </div>
        <p className="gc-subtitle">
          1) Click Auto-Connect All Accounts to automatically attach this MCP to every signed-in Google account in ego-browser (with Always allow). 2) Or open Gemini Connectors (?hl=en) → Custom → add URL above and approve with owner_code.
        </p>
      </div>

      {autoConnect && (
        <div className="gc-card">
          <div className="gc-row" style={{ justifyContent: "space-between" }}>
            <h2 className="gc-card-title">Connected Google Accounts ({autoConnect.accounts.length})</h2>
            <span className={`gc-pill ${autoConnect.ok ? "gc-pill-ok" : "gc-pill-err"}`}>
              {autoConnect.ok ? "Synced" : "Needs attention"}
            </span>
          </div>
          {autoConnect.accounts.length === 0 ? (
            <p className="gc-subtitle">{autoConnect.error || "No accounts scanned yet."}</p>
          ) : (
            <table className="gc-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Status</th>
                  <th>App</th>
                  <th>Permissions</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {autoConnect.accounts.map((a) => (
                  <tr key={`${a.index}-${a.email}`}>
                    <td>
                      <strong>{a.email || `u/${a.index}`}</strong>
                    </td>
                    <td>
                      <span
                        className={`gc-pill ${
                          a.status === "connected" || a.status === "already_connected"
                            ? "gc-pill-ok"
                            : a.status === "error"
                              ? "gc-pill-err"
                              : "gc-pill-stop"
                        }`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td>{a.appName ?? "—"}</td>
                    <td>{a.alwaysAllowSet ? "Always allow" : "Default"}</td>
                    <td className="gc-subtitle">{a.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {selfTest && (
        <div className="gc-card">
          <div className="gc-row" style={{ justifyContent: "space-between" }}>
            <h2 className="gc-card-title">Last E2E Self-Test</h2>
            <span className={`gc-pill ${selfTest.ok ? "gc-pill-ok" : "gc-pill-err"}`}>
              {selfTest.ok ? `ALL PASS (${selfTest.passed}/${selfTest.checks.length})` : `${selfTest.failed} FAILED`}
            </span>
          </div>
          <div className="gc-checks">
            {selfTest.checks.map((c) => (
              <div key={c.name} className="gc-check">
                <span>
                  {c.ok ? "✓" : "✗"} <strong>{c.name}</strong>
                </span>
                <span className="gc-subtitle">{c.detail}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {form && (
        <div className="gc-card">
          <h2 className="gc-card-title">Gateway Configuration</h2>
          <div className="gc-form-grid">
            <div className="gc-field">
              <label>HTTPS Exposure Mode</label>
              <select
                className="gc-select"
                value={form.tunnelMode}
                onChange={(e) =>
                  setForm({ ...form, tunnelMode: e.target.value as PluginConfigView["tunnelMode"] })
                }
              >
                <option value="cloudflared">Cloudflare Quick Tunnel (auto HTTPS)</option>
                <option value="none">Custom Reverse Proxy / Caddy</option>
                <option value="tailscale">Tailscale Funnel</option>
              </select>
            </div>
            <div className="gc-field">
              <label>Public Host (optional for Cloudflare Quick Tunnel)</label>
              <Input
                value={form.publicHost}
                placeholder="commander.example.com"
                onChange={(e) => setForm({ ...form, publicHost: e.target.value })}
              />
            </div>
            <div className="gc-field">
              <label>Listen Host : Port</label>
              <div className="gc-row">
                <Input
                  style={{ flex: 2 }}
                  value={form.listenHost}
                  onChange={(e) => setForm({ ...form, listenHost: e.target.value })}
                />
                <Input
                  style={{ flex: 1 }}
                  type="number"
                  value={String(form.listenPort)}
                  onChange={(e) => setForm({ ...form, listenPort: Number(e.target.value) || 8025 })}
                />
              </div>
            </div>
            <div className="gc-field">
              <label>Allowed Directories (comma-separated, empty = full user access)</label>
              <Input
                value={form.allowedDirectories}
                placeholder="/Users/you/workspace"
                onChange={(e) => setForm({ ...form, allowedDirectories: e.target.value })}
              />
            </div>
            <div className="gc-field">
              <label>MCPHub Smart Routing URL (optional bridge)</label>
              <Input
                value={form.mcphubUrl}
                placeholder="http://10.8.0.1:12009/mcp/smart"
                onChange={(e) => setForm({ ...form, mcphubUrl: e.target.value })}
              />
            </div>
            <div className="gc-field">
              <label>Upstream Proxy URL (leave empty for built-in Rust Desktop Commander)</label>
              <Input
                value={form.upstreamUrl}
                placeholder="http://127.0.0.1:8010/mcp"
                onChange={(e) => setForm({ ...form, upstreamUrl: e.target.value })}
              />
            </div>
            <div className="gc-field">
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={form.autoSyncAccounts}
                  onChange={(e) => setForm({ ...form, autoSyncAccounts: e.target.checked })}
                />
                Auto-sync all signed-in Google accounts (on start + every 6h via ego-browser)
              </label>
            </div>
          </div>
          <div className="gc-row">
            <Button
              disabled={busy !== null}
              onClick={() =>
                runAction("save", async () => {
                  const saved = await rpc.call("saveConfig", {
                    targetHostId: selectedHost || form.targetHostId,
                    listenHost: form.listenHost,
                    listenPort: form.listenPort,
                    publicHost: form.publicHost,
                    allowedDirectories: form.allowedDirectories,
                    trustedRedirectHosts: form.trustedRedirectHosts,
                    accessTtlDays: form.accessTtlDays,
                    refreshRotate: form.refreshRotate,
                    tunnelMode: form.tunnelMode,
                    upstreamUrl: form.upstreamUrl,
                    mcphubUrl: form.mcphubUrl,
                    autoSyncAccounts: form.autoSyncAccounts,
                  });
                  setForm(saved);
                  toast.success("Configuration saved (restart gateway to apply)");
                })
              }
            >
              Save Config
            </Button>
          </div>
        </div>
      )}

      <div className="gc-card">
        <h2 className="gc-card-title">Connected OAuth Clients ({data?.clients.length ?? 0})</h2>
        {!data || data.clients.length === 0 ? (
          <p className="gc-subtitle">No OAuth clients registered yet.</p>
        ) : (
          <table className="gc-table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Redirect URIs</th>
                <th>Tokens (AT / RT)</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {data.clients.map((c) => (
                <tr key={c.client_id}>
                  <td>
                    <strong>{c.client_name}</strong>
                    <div className="gc-subtitle">{c.client_id}</div>
                  </td>
                  <td style={{ wordBreak: "break-all" }}>{c.redirect_uris.join(", ")}</td>
                  <td>
                    {c.access_tokens} / {c.refresh_tokens}
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() =>
                        runAction(`revoke-${c.client_id}`, async () => {
                          await rpc.call("revokeClient", {
                            clientId: c.client_id,
                            hostId: selectedHost || undefined,
                          });
                          await load(selectedHost || undefined);
                          toast.success(`Revoked ${c.client_name}`);
                        })
                      }
                    >
                      Revoke
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="gc-card">
        <h2 className="gc-card-title">Recent Tool Call Audit ({status?.audit.length ?? 0})</h2>
        {!status || status.audit.length === 0 ? (
          <p className="gc-subtitle">No tool calls recorded yet.</p>
        ) : (
          <table className="gc-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Tool</th>
                <th>Arguments</th>
                <th>Duration</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {status.audit.slice(0, 25).map((entry, idx) => (
                <tr key={`${entry.timestamp}-${idx}`}>
                  <td>{entry.timestamp.slice(11, 19)}</td>
                  <td>
                    <code>{entry.tool}</code>
                  </td>
                  <td style={{ wordBreak: "break-all" }}>{entry.args_summary}</td>
                  <td>{entry.duration_ms}ms</td>
                  <td>
                    <span className={`gc-pill ${entry.ok ? "gc-pill-ok" : "gc-pill-err"}`}>
                      {entry.ok ? "ok" : "err"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function GeminiCommanderSettings() {
  return (
    <div className="gc-card">
      <p className="gc-subtitle">
        Open the <strong>Gemini Commander</strong> sidebar page to start/stop the Rust OAuth 2.1 + Desktop Commander MCP server, reveal or rotate owner_code, run the 16-check E2E self-test, and view connected Gemini clients.
      </p>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "gemini-commander",
    title: "Gemini Commander",
    icon: "Terminal",
    path: "gemini-commander",
    component: GeminiCommanderPage,
  });
  app.slots.settingsSection({
    id: "gemini-commander-settings",
    title: "Gemini Commander",
    description: "Rust OAuth 2.1 + Desktop Commander MCP gateway for Google Gemini Custom Apps.",
    component: GeminiCommanderSettings,
  });
});
