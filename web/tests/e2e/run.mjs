// Browser validation of the built export (web/dist), served under /preview/ by this script.
//   IMD_PLAYWRIGHT=/path/to/playwright/index.mjs node tests/e2e/run.mjs [outDir] [flows,perf,og]
// Reads go to public Sepolia RPCs. The EIP-6963 wallet mock rejects every send.
// See review-fixture.mjs for deterministic receipt and account regressions.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { measureFrames } from "../../tools/hosted-check/measurement.mjs";

const pw = process.env.IMD_PLAYWRIGHT ? await import(pathToFileURL(process.env.IMD_PLAYWRIGHT).href) : await import("@playwright/test");
const dist = fileURLToPath(new URL("../../dist/", import.meta.url));
const out = resolve(process.argv[2] ?? "../test/scratch/e2e-out");
await mkdir(out, { recursive: true });
const manifest = JSON.parse(await readFile(join(dist, "imd-deployment.json"), "utf8"));
const OWNER = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9"; // the deployed owner(), read from chain
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".gltf": "model/gltf+json", ".webp": "image/webp" };
const PARTS = new Set((process.argv[3] ?? "flows,perf,og").split(","));
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (!url.pathname.startsWith("/preview/")) { res.writeHead(404); return res.end(); }
  const p = url.pathname.slice("/preview/".length) || "index.html";
  try { const b = await readFile(join(dist, p)); res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}/preview/`;
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } : undefined;
const browser = await pw.chromium.launch({ proxy, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const results = { base: BASE, browser: `Chromium ${browser.version()} headless, SwiftShader software WebGL (no GPU), emulated viewports`, checks: [], perf: [] };
const check = (name, passed, detail = "") => { results.checks.push({ name, passed, detail }); console.log(`${passed ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`); };

function walletInit({ account, chainId }) {
  const listeners = {};
  const w = (window.__wallet = { calls: [], chainId, account, added: false });
  const emit = (ev, v) => (listeners[ev] ?? []).forEach((f) => f(v));
  const provider = {
    on: (ev, f) => { (listeners[ev] ??= []).push(f); }, removeListener: (ev, f) => { listeners[ev] = (listeners[ev] ?? []).filter((g) => g !== f); },
    async request({ method, params }) {
      w.calls.push({ method, params });
      switch (method) {
        case "eth_requestAccounts": w.authorized = true; return [w.account];
        case "eth_accounts": return w.authorized ? [w.account] : [];
        case "eth_chainId": return w.chainId;
        case "wallet_switchEthereumChain":
          if (!w.added && params[0].chainId !== "0x1") throw Object.assign(new Error("Unrecognized chain ID"), { code: 4902 });
          w.chainId = params[0].chainId; emit("chainChanged", w.chainId); return null;
        case "wallet_addEthereumChain": w.added = true; return null;
        case "eth_sendTransaction":
          throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        case "wallet_requestPermissions": return [{ parentCapability: "eth_accounts" }];
        case "wallet_getPermissions": return [{ parentCapability: "eth_accounts" }];
        default: throw Object.assign(new Error(`mock wallet: ${method} unsupported`), { code: 4200 });
      }
    },
  };
  const info = { uuid: "6f0e3d1c-0000-4000-8000-000000000001", name: "IMD Test Wallet", icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' fill='%23f2c14e'/%3E%3C/svg%3E", rdns: "fun.imd.testwallet" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

const shot = (page, name) => page.screenshot({ path: join(out, name), timeout: 90000 }).catch((e) => console.log(`screenshot ${name} skipped: ${String(e).split("\n")[0]}`));
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const watch = (page) => { const errs = []; page.on("console", (m) => m.type() === "error" && errs.push(m.text())); page.on("pageerror", (e) => errs.push(String(e))); page.on("requestfailed", (r) => r.url().startsWith(BASE) && r.failure()?.errorText !== "net::ERR_ABORTED" && errs.push(`failed ${r.url()}`)); return errs; };

try {
  // ---- A. visitor without a wallet, phone width, live chain reads
  if (PARTS.has("flows")) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await ctx.newPage(); const errs = watch(page);
    await page.goto(BASE);
    await page.getByText(/of 10,000 ornaments hung/).waitFor();
    await page.getByText("Sales closed", { exact: true }).waitFor();
    await page.getByText(/Confirmed state at block \d+/).waitFor({ timeout: 30000 });
    check("live read: sale state shown", true, await page.locator(".pill").innerText());
    check("live read: confirmed block shown", await page.getByText(/Confirmed state at block \d+/).isVisible());
    const buy = page.getByRole("button", { name: /^Buy for/ });
    check("buy disabled; sale-state reason shown before the wallet reason", await buy.isDisabled() && await page.getByText("The owner must approve terms and call launch(). A site update must enable entries.").isVisible());
    {
      // the blocking reason is on the first phone screen together with the disabled Buy, directly above it
      const nb = await page.locator("#buy-note").boundingBox(), bb = await buy.boundingBox();
      const top = await page.locator(".panel").evaluate((el) => el.scrollTop);
      check("buy prerequisites fully visible beside Buy at 390x844 (panel scrollTop 0)", top === 0 && nb.y + nb.height <= 844 && bb.y + bb.height <= 844 && nb.y + nb.height <= bb.y, `note ${nb.y.toFixed(1)}-${(nb.y + nb.height).toFixed(1)}, buy ${bb.y.toFixed(1)}-${(bb.y + bb.height).toFixed(1)}`);
    }
    check("main action within first screen at 390x844", (await buy.boundingBox()).y + 44 <= 844, JSON.stringify(await buy.boundingBox()));
    check("no horizontal scroll at 390", (await overflow(page)) <= 0);
    await page.waitForFunction(() => !document.querySelector(".scene-msg"), null, { timeout: 60000 });
    await shot(page, "visitor-390.png");
    // Type control shows its full label (no clipping)
    const typeFit = await page.locator("select").first().evaluate((el) => ({ client: el.clientWidth, text: el.options[el.selectedIndex].text }));
    check("Type control spans the row at 390", typeFit.client >= 300, JSON.stringify(typeFit));
    // Connect dialog: top layer, rows hit-test to themselves, focus contained, Escape returns focus
    await page.getByRole("button", { name: "Connect" }).click();
    const dlg = page.locator("dialog.sheet");
    await dlg.waitFor();
    const hits = await page.evaluate(() => [...document.querySelectorAll("dialog.sheet .row")].map((r) => { const b = r.getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { top: Math.round(b.y), self: !!e && (e === r || r.contains(e)) }; }));
    check("wallet rows are on top (each row's centre hit-tests to the row)", hits.length > 0 && hits.every((h) => h.self), JSON.stringify(hits));
    const box = await dlg.boundingBox();
    check("wallet sheet is bottom-aligned on phones", Math.abs(box.y + box.height - 844) <= 1, JSON.stringify(box));
    let escaped = 0;
    for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); if (!(await page.evaluate(() => !!document.activeElement?.closest("dialog.sheet")))) escaped++; }
    check("Tab stays inside the open wallet dialog", escaped === 0, `${escaped} of 12 tabs left the dialog`);
    await shot(page, "connect-390.png");
    await page.keyboard.press("Escape");
    check("Escape closes the dialog and returns focus to Connect", !(await dlg.evaluate((d) => d.open)) && (await page.evaluate(() => document.activeElement?.textContent)) === "Connect");
    // Slot field: invalid or blank clears the selection
    const slotInput = page.getByLabel("Slot", { exact: true });
    await slotInput.fill("4500");
    await page.waitForTimeout(1500);
    const sel4500 = await page.evaluate(() => window.__tree.highlight.visible);
    // focus framing: the highlighted slot is drawn in the unobstructed area, not under the panel
    const proj = await page.evaluate(() => { const t = window.__tree, r = t.slots.slots[4500]; const p = t.project(r[3], r[4], r[5]); const e = document.elementFromPoint(p.x, p.y); const panelTop = document.querySelector(".panel").getBoundingClientRect().top; return { x: Math.round(p.x), y: Math.round(p.y), panelTop: Math.round(panelTop), hit: e?.tagName + "." + e?.className }; });
    check("focused slot projects above the panel onto the canvas at 390", proj.y < proj.panelTop && proj.hit.startsWith("CANVAS"), JSON.stringify(proj));
    await shot(page, "focus-4500-390.png");
    await slotInput.fill("10000");
    const after10000 = await page.evaluate(() => window.__tree.highlight.visible);
    const invalid = await slotInput.getAttribute("aria-invalid");
    await slotInput.fill("");
    const afterBlank = await page.evaluate(() => window.__tree.highlight.visible);
    check("slot 4500 selected, then 10000 and blank clear the selection; Buy stays disabled", sel4500 && !after10000 && invalid === "true" && !afterBlank && await buy.isDisabled(), JSON.stringify({ sel4500, after10000, invalid, afterBlank }));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.waitForTimeout(300);
    check("no horizontal scroll at 320", (await overflow(page)) <= 0);
    await shot(page, "visitor-320.png");
    // wish text and long values wrap; the find tab lists nothing on an empty tree
    await page.getByRole("button", { name: "Find" }).click();
    await page.getByLabel(/Slot number, owner address/).fill("1234");
    check("search runs on confirmed state", await page.getByText(/\d+ found/).isVisible());
    await page.getByRole("button", { name: "Wish" }).click();
    check("wish note explains the closed entries first", await page.getByText("Sales and wish entries are closed. They open only after the owner approves the published terms and calls launch()").isVisible());
    await page.getByRole("button", { name: "Rules" }).click();
    check("rules show V1 configuration and liabilities", await page.getByRole("heading", { name: "Funds held, same block" }).isVisible());
    check("no console errors or failed local requests (visitor)", errs.length === 0, errs.join(" | "));
    await ctx.close();
  }
  // ---- B-E. mocked wallet as the deployed owner, starting on the wrong chain
  if (PARTS.has("flows")) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript({ content: `try { (${walletInit.toString()})(${JSON.stringify({ account: OWNER, chainId: "0x1" })}); } catch (e) { console.error("wallet init", e); }` });
    const page = await ctx.newPage(); const errs = watch(page); page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300)));
    await page.goto(BASE);
    await page.getByRole("button", { name: "Connect" }).click();
    const row = page.getByRole("button", { name: /IMD Test Wallet/ });
    await row.waitFor({ timeout: 10000 }).catch(() => {});
    check("EIP-6963 wallet listed by its own name", await row.isVisible());
    check("generic 'Injected' row hidden", !(await page.getByText(/Injected/).count()));
    await row.click();
    await page.getByRole("button", { name: "Switch to Sepolia" }).waitFor();
    check("wrong chain shows one Switch control", true);
    check("transactions disabled on wrong chain", await page.getByRole("button", { name: /^Buy for/ }).isDisabled());
    await page.getByRole("button", { name: "Switch to Sepolia" }).click();
    await page.getByRole("button", { name: /Disconnect/ }).waitFor();
    const calls = await page.evaluate(() => window.__wallet.calls.filter((c) => c.method.startsWith("wallet_") && c.method.includes("Chain")));
    check("switch -> 4902 -> wallet_addEthereumChain with network.json params -> switch", calls.map((c) => c.method).join(",") === "wallet_switchEthereumChain,wallet_addEthereumChain,wallet_switchEthereumChain" && JSON.stringify(calls[1].params[0]) === JSON.stringify(manifest.walletAddChain), calls.map((c) => c.method).join(","));
    await page.getByRole("button", { name: "Owner" }).click();
    check("owner has no term setup or launch shortcuts", await page.getByRole("button", { name: /approve refund|^launch|set judge/i }).count() === 0);
    const sent = await page.evaluate(() => window.__wallet.calls.filter((c) => c.method === "eth_sendTransaction").length);
    check("no transaction sent during owner inspection", sent === 0);
    await page.getByRole("button", { name: "Hang" }).click();
    check("buy stays closed after network switch", await page.getByRole("button", { name: /^Buy for/ }).isDisabled());
    await shot(page, "owner-1440.png");
    check("no console errors (wallet flows)", errs.length === 0, errs.join(" | "));
    await ctx.close();
  }
  // ---- F/G. labelled fixtures: performance and both LOD populations
  const VPS = (process.env.IMD_VP ?? "desktop,mobile").split(",");
  for (const vp of PARTS.has("perf") ? [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }].filter((v) => VPS.includes(v.name)) : []) {
    for (const n of [0, 100, 10000]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      try {
        const page = await ctx.newPage();
        const t0 = Date.now();
        await page.goto(`${BASE}#fixture=${n}`);
        await page.waitForFunction(() => window.__tree && !document.querySelector(".scene-msg"), null, { timeout: 120000 });
        const loadMs = Date.now() - t0;
        const bytes = await page.evaluate(() => [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")]
          .filter((e) => e.name.startsWith(location.origin)).reduce((n, e) => n + (e.encodedBodySize || 0), 0));
        const count = await page.evaluate(() => window.__tree.ornamentCounts());
        check(`fixture ${n} ${vp.name}: label and both LOD populations`,
          await page.getByText(`Fixture: ${n.toLocaleString("en-US")} synthetic ornaments`, { exact: false }).isVisible()
          && count.levels.length === 2 && count.levels.every((population) => population === n));
        const sample = async () => ({
          frames: await page.evaluate(measureFrames, { warmupMs: 500, sampleMs: 5000 }),
          render: await page.evaluate(() => window.__tree.stats()),
        });
        const orbit = await sample();
        await page.getByRole("button", { name: "Close", exact: true }).click();
        const closeUp = await sample();
        await shot(page, `fixture-${n}-${vp.name}-closeup.png`);
        results.perf.push({ viewport: `${vp.width}x${vp.height}`, ornaments: n, loadMs, transferredBytes: bytes, orbit, closeUp });
        console.log(JSON.stringify(results.perf.at(-1)));
      } catch (e) { check(`fixture ${n} ${vp.name}: measured`, false, String(e).slice(0, 300)); }
      finally { await ctx.close(); }
    }
  }
  // OG image: the existing scene at 1200x630, whole tree and topper in view, interactive controls hidden
  if (PARTS.has("og")) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(`${BASE}#fixture=0`);
    await page.waitForFunction(() => window.__tree && !document.querySelector(".scene-msg"), null, { timeout: 120000 });
    await page.addStyleTag({ content: ".panel,.fixture,.fixture-pill,.views,.toast{display:none!important}" });
    await page.waitForTimeout(800);
    await shot(page, "og.png");
    await ctx.close();
  }
} finally {
  await writeFile(join(out, "results.json"), JSON.stringify(results, null, 2));
  await browser.close(); server.close();
}
const failed = results.checks.filter((c) => !c.passed).length;
console.log(`${results.checks.length - failed}/${results.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
