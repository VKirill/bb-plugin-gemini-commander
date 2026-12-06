// Automated multi-account Google Gemini Custom App (MCP) connector via ego-browser.
// Reads configuration from environment variables:
//   GC_MCP_URL       - Public HTTPS MCP endpoint (e.g. https://host.tailnet.ts.net/mcp)
//   GC_CONF_DIR      - Directory containing owner_code (e.g. ~/.config/bb-gemini-commander)
//   GC_APP_NAME      - Desired Custom App display name (default: "Bb Gemini Commander")
//   GC_ALWAYS_ALLOW  - "1" to set all actions to Always allow (default: "1")
//   GC_MAX_ACCOUNTS  - Max Google account indices u/0..u/N-1 to scan (default: 10)
//   GC_ONLY_EMAILS   - Optional comma-separated email filter

const fs = await import("node:fs");
const path = await import("node:path");
const os = await import("node:os");

const __cfg = globalThis.__GC_CONFIG__ || (() => {
  try {
    const f = path.join(os.homedir(), ".config", "bb-gemini-commander", "autoconnect-job.json");
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return {};
  }
})();

const MCP_URL = String(__cfg.mcpUrl || process.env.GC_MCP_URL || "").trim();
const CONF_DIR = String(__cfg.confDir || process.env.GC_CONF_DIR || path.join(os.homedir(), ".config", "bb-gemini-commander")).trim();
const APP_NAME = String(__cfg.appName || process.env.GC_APP_NAME || "Bb Gemini Commander").trim();
const ALWAYS_ALLOW = __cfg.alwaysAllow !== undefined ? Boolean(__cfg.alwaysAllow) : (process.env.GC_ALWAYS_ALLOW || "1") !== "0";
const MAX_ACCOUNTS = Math.max(1, Math.min(20, Number(__cfg.maxAccounts || process.env.GC_MAX_ACCOUNTS || 10) || 10));
const ONLY_EMAILS = (Array.isArray(__cfg.onlyEmails) ? __cfg.onlyEmails : String(__cfg.onlyEmails || process.env.GC_ONLY_EMAILS || "").split(","))
  .map((s) => String(s).trim().toLowerCase())
  .filter(Boolean);

if (!MCP_URL || !MCP_URL.startsWith("https://")) {
  console.log(JSON.stringify({ ok: false, error: "GC_MCP_URL must be an https:// URL", accounts: [] }));
  process.exit(1);
}

const mcpHost = (() => {
  try {
    return new URL(MCP_URL).host;
  } catch {
    return "";
  }
})();

function readOwnerCode() {
  try {
    return fs.readFileSync(path.join(CONF_DIR, "owner_code"), "utf8").trim();
  } catch {
    return "";
  }
}

async function ensureAlwaysAllow(p, cardLabel) {
  // Open the connected custom app card and switch master permission dropdown to "Always allow"
  const opened = await p.evaluate((name) => {
    const cards = [...document.querySelectorAll("customize-card button, button")];
    const target = cards.find((b) => {
      const label = ((b.getAttribute("aria-label") || "") + " " + (b.innerText || "")).trim();
      return label.toLowerCase().includes(name.toLowerCase()) && !/More options|Другие варианты|Disconnect|Удалить/i.test(label);
    });
    if (target) {
      target.setAttribute("data-gc-open-card", "1");
      return true;
    }
    return false;
  }, cardLabel);
  if (!opened) return { set: false, reason: "card_not_found" };

  await p.click('[data-gc-open-card="1"]');
  await p.waitForTimeout(2200);

  // Check current master permission button (e.g. aria-label="Write / delete, Always ask" or "Write / delete, Custom")
  const masterState = await p.evaluate(() => {
    const btns = [...document.querySelectorAll("button")];
    const master = btns.find((b) => {
      const aria = b.getAttribute("aria-label") || "";
      return /Write\s*\/\s*delete/i.test(aria) || /Запись|удален/i.test(aria);
    });
    const askCount = btns.filter((b) => /^(Always ask|Всегда спрашивать)$/i.test((b.innerText || "").trim())).length;
    if (master) {
      master.setAttribute("data-gc-perm-master", "1");
      return { found: true, aria: master.getAttribute("aria-label") || "", askCount };
    }
    return { found: false, aria: "", askCount };
  });

  if (!masterState.found) {
    return { set: masterState.askCount === 0, reason: "master_dropdown_not_found" };
  }
  if (/Always allow|Разрешать всегда/i.test(masterState.aria) && masterState.askCount === 0) {
    return { set: true, reason: "already_always_allow" };
  }

  await p.click('[data-gc-perm-master="1"]');
  await p.waitForTimeout(800);

  const picked = await p.evaluate(() => {
    const opts = [...document.querySelectorAll('.cdk-overlay-container [role="menuitem"], .cdk-overlay-container [role="menuitemradio"], .cdk-overlay-container button')];
    const opt = opts.find((el) => /Always allow|Разрешать всегда/i.test(el.innerText || ""));
    if (opt) {
      opt.setAttribute("data-gc-always-all", "1");
      return true;
    }
    return false;
  });

  if (!picked) {
    return { set: false, reason: "always_allow_option_missing" };
  }
  await p.click('[data-gc-always-all="1"]');
  await p.waitForTimeout(1500);
  return { set: true, reason: "updated_to_always_allow" };
}

async function inspectExistingAppCard(p, expectedName, expectedUrl) {
  // Check if a custom app with matching name already exists in the Custom apps section
  const cards = await p.evaluate(() => {
    const sec = [...document.querySelectorAll("section")].find((s) => /Custom apps|Свои приложения/i.test(s.innerText));
    if (!sec) return [];
    return [...sec.querySelectorAll("customize-card")].map((c) => {
      const title = c.querySelector(".title-text")?.innerText?.trim() || c.innerText.trim().split("\n")[0];
      return title;
    });
  });

  const exactName = cards.find((c) => c.toLowerCase() === expectedName.toLowerCase());
  if (exactName) return { found: true, matchedName: exactName };

  // Also check if another card points to the exact same MCP URL (e.g. renamed)
  for (const name of cards) {
    const clicked = await p.evaluate((n) => {
      const btn = [...document.querySelectorAll("customize-card button.card-primary-action")].find(
        (b) => (b.getAttribute("aria-label") || "").trim().toLowerCase() === n.toLowerCase(),
      );
      if (btn) {
        btn.setAttribute("data-gc-inspect-card", "1");
        return true;
      }
      return false;
    }, name);
    if (!clicked) continue;
    await p.click('[data-gc-inspect-card="1"]');
    await p.waitForTimeout(1800);
    const hasUrl = await p.evaluate((targetUrl) => {
      const text = (document.querySelector(".content-container") || document.body).innerText || "";
      return text.includes(targetUrl) || text.includes(targetUrl.replace(/\/mcp$/, ""));
    }, expectedUrl);
    // Go back to connectors list
    const back = await p.evaluate(() => {
      const b = document.querySelector('button[aria-label="Back to Connectors"], button[aria-label*="Назад"]');
      if (b) { b.setAttribute("data-gc-back", "1"); return true; }
      return false;
    });
    if (back) {
      await p.click('[data-gc-back="1"]');
      await p.waitForTimeout(1500);
    }
    if (hasUrl) return { found: true, matchedName: name };
  }

  return { found: false, matchedName: null, existingCards: cards };
}

const task = await taskSpace("gemini-commander-auto-connect");
const p = task.page("p1");
const accounts = [];
const seenEmails = new Set();

try {
  for (let idx = 0; idx < MAX_ACCOUNTS; idx++) {
    const connectorsUrl = `https://gemini.google.com/u/${idx}/customize/connectors?hl=en`;
    await p.goto(connectorsUrl, { waitUntil: "domcontentloaded" });
    await p.waitForTimeout(3000);

    // Handle first-time Gemini welcome landing page if present
    const landed = await p.evaluate(() => {
      const chatBtn = [...document.querySelectorAll("button, a")].find((el) => /^Chat with Gemini$/i.test((el.innerText || "").trim()));
      if (chatBtn) { chatBtn.setAttribute("data-gc-welcome-chat", "1"); return "chat"; }
      return "none";
    });
    if (landed === "chat") {
      await p.click('[data-gc-welcome-chat="1"]');
      await p.waitForTimeout(3000);
      const useBtn = await p.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((el) => /^Use Gemini$/i.test((el.innerText || "").trim()));
        if (b) { b.setAttribute("data-gc-use-gem", "1"); return true; }
        return false;
      });
      if (useBtn) {
        await p.click('[data-gc-use-gem="1"]');
        await p.waitForTimeout(3500);
      }
      await p.goto(connectorsUrl, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);
    }

    const pageInfo = await p.evaluate(() => {
      const url = location.href;
      const accEl = document.querySelector('a[aria-label*="Google Account"], a[aria-label*="Аккаунт Google"]');
      const acc = accEl ? accEl.getAttribute("aria-label") || "" : "";
      const emailMatch = acc.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      const email = emailMatch ? emailMatch[0].toLowerCase() : "";
      const createBtn = [...document.querySelectorAll("button")].find((b) =>
        /Create custom app/i.test(b.getAttribute("aria-label") || "") && /Custom/i.test(b.innerText || ""),
      );
      return {
        url,
        email,
        signedOut: /accounts\.google\.com/i.test(url) || !email,
        hasCreateBtn: Boolean(createBtn),
      };
    });

    if (pageInfo.signedOut) {
      if (idx === 0) {
        accounts.push({ index: idx, email: "", status: "error", appName: null, alwaysAllowSet: false, detail: "Not signed in to Google in ego-browser" });
      }
      break;
    }

    if (seenEmails.has(pageInfo.email)) {
      // Google wraps u/N back to u/0 once all signed-in accounts have been visited
      break;
    }
    seenEmails.add(pageInfo.email);

    if (ONLY_EMAILS.length > 0 && !ONLY_EMAILS.includes(pageInfo.email)) {
      accounts.push({ index: idx, email: pageInfo.email, status: "skipped", appName: null, alwaysAllowSet: false, detail: "Excluded by email filter" });
      continue;
    }

    // 1. Check if already connected
    const existing = await inspectExistingAppCard(p, APP_NAME, MCP_URL);
    if (existing.found) {
      let alwaysAllowSet = false;
      let permNote = "skipped";
      if (ALWAYS_ALLOW) {
        const perm = await ensureAlwaysAllow(p, existing.matchedName);
        alwaysAllowSet = perm.set;
        permNote = perm.reason;
      }
      accounts.push({
        index: idx,
        email: pageInfo.email,
        status: "already_connected",
        appName: existing.matchedName,
        alwaysAllowSet,
        detail: `Already connected (${permNote})`,
      });
      continue;
    }

    if (!pageInfo.hasCreateBtn) {
      accounts.push({
        index: idx,
        email: pageInfo.email,
        status: "skipped",
        appName: null,
        alwaysAllowSet: false,
        detail: "Create custom app button is not available for this Google account",
      });
      continue;
    }

    // 2. Connect new custom app!
    try {
      await p.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((el) =>
          /Create custom app/i.test(el.getAttribute("aria-label") || "") && /Custom/i.test(el.innerText || ""),
        );
        if (b) b.setAttribute("data-gc-custom-btn", "1");
      });
      await p.click('[data-gc-custom-btn="1"]');
      await p.waitForTimeout(1500);

      await p.fill('.cdk-overlay-container input[name="url"]', MCP_URL);
      await p.waitForTimeout(300);
      await p.evaluate(() => {
        const b = [...document.querySelectorAll(".cdk-overlay-container button")].find((el) => /^Next$/i.test((el.innerText || "").trim()));
        if (b) b.setAttribute("data-gc-next-btn", "1");
      });
      await p.click('[data-gc-next-btn="1"]');
      await p.waitForTimeout(4500);

      // Risk confirmation modal
      await p.click('.cdk-overlay-container input[type="checkbox"]');
      await p.waitForTimeout(400);
      await p.evaluate(() => {
        const b = [...document.querySelectorAll(".cdk-overlay-container button")].find((el) => /^Connect$/i.test((el.innerText || "").trim()));
        if (b) b.setAttribute("data-gc-connect-btn", "1");
      });
      await p.click('[data-gc-connect-btn="1"]');
      await p.waitForTimeout(4500);

      // Click "Agree and continue" inside Google Account Linking iframe
      const agreeClicked = await p.click('div[jsname="uRHG6"] button').then(() => true).catch(() => false);
      if (agreeClicked) {
        await p.waitForTimeout(4500);
      }

      // Now we should be on our Rust /oauth/authorize approval screen
      const onAuthPage = await p.evaluate((host) => ({
        url: location.href,
        matchesHost: host ? location.href.includes(host) : location.href.includes("/oauth/authorize"),
        hasOwnerCode: Boolean(document.querySelector('input[name="owner_code"]')),
        hasApprove: Boolean(document.querySelector('button[value="approve"]')),
      }), mcpHost);

      if (!onAuthPage.matchesHost || !onAuthPage.hasApprove) {
        throw new Error(`Did not reach OAuth approval screen (url=${onAuthPage.url.slice(0, 120)})`);
      }

      if (onAuthPage.hasOwnerCode) {
        const ownerCode = readOwnerCode();
        if (!ownerCode) throw new Error(`owner_code not found in ${CONF_DIR}`);
        await p.fill('input[name="owner_code"]', ownerCode);
      }
      await p.click('button[value="approve"]');
      await p.waitForTimeout(7500);

      // Now back on Gemini "Save your custom app" modal!
      const saveReady = await p.evaluate((desiredName) => {
        const inputs = [...document.querySelectorAll(".cdk-overlay-container input")];
        const nameInput = inputs.find((i) => i.type !== "checkbox" && i.placeholder !== "Search");
        const connectBtn = [...document.querySelectorAll(".cdk-overlay-container button")].find((el) => /^Connect$/i.test((el.innerText || "").trim()));
        if (connectBtn) connectBtn.setAttribute("data-gc-final-connect", "1");
        return {
          hasConnect: Boolean(connectBtn),
          currentName: nameInput ? nameInput.value : desiredName,
        };
      }, APP_NAME);

      if (!saveReady.hasConnect) {
        throw new Error(`Save Custom App modal did not appear (url=${(await p.url()).slice(0, 120)})`);
      }

      await p.click('[data-gc-final-connect="1"]');
      await p.waitForTimeout(4500);

      // Reload connectors page cleanly so overlay clears, then set Always allow
      await p.goto(connectorsUrl, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(3000);

      const finalName = saveReady.currentName || APP_NAME;
      let alwaysAllowSet = false;
      if (ALWAYS_ALLOW) {
        const perm = await ensureAlwaysAllow(p, finalName);
        alwaysAllowSet = perm.set;
      }

      accounts.push({
        index: idx,
        email: pageInfo.email,
        status: "connected",
        appName: finalName,
        alwaysAllowSet,
        detail: `Connected ${finalName} (${alwaysAllowSet ? "Always allow" : "default permissions"})`,
      });
    } catch (err) {
      accounts.push({
        index: idx,
        email: pageInfo.email,
        status: "error",
        appName: null,
        alwaysAllowSet: false,
        detail: String(err?.message || err).slice(0, 300),
      });
    }
  }
} finally {
  await task.finish({ keep: [] }).catch(() => {});
}

const ok = accounts.length > 0 && accounts.every((a) => a.status !== "error");
console.log(
  JSON.stringify({
    ok,
    mcpUrl: MCP_URL,
    checkedAt: new Date().toISOString(),
    accounts,
  }),
);
