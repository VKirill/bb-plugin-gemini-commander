import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";

// Pure unit tests of contract/models behavior + optional live Rust binary E2E check when built.
test("package.json declares valid bb-plugin manifest", () => {
  const pkg = JSON.parse(
    fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(pkg.name, "bb-plugin-gemini-commander");
  assert.ok(pkg.keywords.includes("bb"));
  assert.ok(pkg.keywords.includes("bb-plugin"));
  assert.equal(pkg.bb.server, "./server.ts");
  assert.equal(pkg.bb.host, "./host.ts");
  assert.equal(pkg.bb.app, "./app.tsx");
  assert.ok(pkg.engines?.bb);
  assert.ok(pkg.engines?.bbPluginSdk);
});

test("skills/gemini-commander/SKILL.md exists with valid frontmatter", () => {
  const skill = fs.readFileSync(
    new URL("../skills/gemini-commander/SKILL.md", import.meta.url),
    "utf8",
  );
  assert.ok(skill.startsWith("---\n"));
  assert.match(skill, /name:\s*gemini-commander/);
});

test("Rust bb-gemini-mcp binary passes 16-check OAuth 2.1 + MCP E2E self-test when present", async (t) => {
  const binName = process.platform === "win32" ? "bb-gemini-mcp.exe" : "bb-gemini-mcp";
  const candidates = [
    path.resolve(new URL("../rust/target/release", import.meta.url).pathname, binName),
    path.join(os.homedir(), ".local", "bin", binName),
  ];
  const bin = candidates.find((p) => fs.existsSync(p));
  if (!bin) {
    t.skip("Rust binary not built in this environment");
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bb-gcmd-test-"));
  const port = 18900 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn(
    bin,
    [
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--public-host",
      baseUrl,
      "--conf-dir",
      tmpDir,
      "--allowed-dirs",
      tmpDir,
    ],
    { stdio: "ignore" },
  );

  try {
    // Wait until /healthz responds
    const deadline = Date.now() + 8000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${baseUrl}/healthz`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, "bb-gemini-mcp failed to start");

    const out = await new Promise((resolve, reject) => {
      const st = spawn(bin, ["self-test", baseUrl, "--conf-dir", tmpDir], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      st.stdout.on("data", (d) => (stdout += d.toString()));
      st.stderr.on("data", (d) => (stderr += d.toString()));
      st.on("exit", (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`self-test exited ${code}: ${stdout}\n${stderr}`));
      });
    });

    const report = JSON.parse(String(out));
    assert.equal(report.ok, true, JSON.stringify(report, null, 2));
    assert.equal(report.failed, 0);
    assert.ok(report.passed >= 16);
  } finally {
    proc.kill("SIGTERM");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
