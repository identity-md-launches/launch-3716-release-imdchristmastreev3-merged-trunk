// Revision 4 review findings, replayed against the built export. The setup below (static server, mocked
// Sepolia RPC fixture, mocked EIP-6963 wallet) is copied from review-fixture.mjs. Usage: node tests/e2e/revision4.mjs
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, extname, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { decodeFunctionData, encodeFunctionResult, toHex } from "viem";

const pw = process.env.IMD_PLAYWRIGHT ? await import(pathToFileURL(process.env.IMD_PLAYWRIGHT).href) : await import("@playwright/test");
const dist = process.env.DIST ? resolve(process.env.DIST) : fileURLToPath(new URL("../../dist/", import.meta.url));
const manifest = JSON.parse(await readFile(join(dist, "imd-deployment.json"), "utf8"));
const abi = JSON.parse(await readFile(join(dist, manifest.contracts[0].abiPath), "utf8"));
const CONTRACT = manifest.contracts[0].address.toLowerCase();
const slotBytes = await readFile(join(dist, "slots/slots-v1.json"));
const slotFile = JSON.parse(slotBytes);
const slotSha = "0x" + createHash("sha256").update(slotBytes).digest("hex");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".glb": "model/gltf-binary", ".wasm": "application/wasm" };
const server = createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname.replace(/^\/preview\//, "") || "index.html";
  try { const b = await readFile(join(dist, p)); res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}/preview/`;
const browser = await pw.chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const mockContext = (options = {}) => browser.newContext({ reducedMotion: "reduce", ...options });
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`); };

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const ZERO = "0x0000000000000000000000000000000000000000";
const HEAD = 12288773n, CONFIRMED = 12288771n;
const AA = "0x" + "aa".repeat(32), BB = "0x" + "bb".repeat(32);

/** A chain fixture: state, which block hash is canonical at CONFIRMED, and hooks for holding calls. */
function makeChain({ deadlinePassed = false, wishes = [], owner, outcome = 0, refundsAvailable = false, contribution = 0n, claimable = 0n } = {}) {
  const now = 1765000000n;
  const c = {
    canonical: AA, forkText: null, honorHash: true, calls: [], onCall: null, receipt: null,
    state: {
      owner: owner ?? "0x2222222222222222222222222222222222222222", pendingOwner: ZERO, feeBeneficiary: "0x3333333333333333333333333333333333333333",
      judge: "0x4444444444444444444444444444444444444444", launched: true, deadline: deadlinePassed ? now - 1000n : now + 86400n * 10n,
      settlementWindow: 86400n * 14n, settlementEnd: now + 86400n * 14n - 1000n, failureRule: 0, failureRuleConfigured: true, judgingPolicySha256: "0x" + "cd".repeat(32),
      judgingPolicyURI: "", slotData: [slotFile.version, slotSha], outcome, refundsAvailable, treasury: outcome === 1 ? 0n : contribution, totalClaimable: claimable,
      prices: [1, 2, 3, 5, 8, 12, 20].map((m) => BigInt(m) * 10n ** 15n), ornamentCount: 0n, wishCount: BigInt(wishes.length),
    },
    wishes, now,
  };
  const block = (n, hash) => ({ number: toHex(n), hash, parentHash: "0x" + "11".repeat(32), timestamp: toHex(now - (HEAD - n) * 12n), nonce: "0x0000000000000000",
    difficulty: "0x0", totalDifficulty: "0x0", gasLimit: "0x1c9c380", gasUsed: "0x0", miner: ZERO, extraData: "0x", baseFeePerGas: "0x1", logsBloom: "0x" + "0".repeat(512),
    transactions: [], size: "0x220", stateRoot: "0x" + "22".repeat(32), receiptsRoot: "0x" + "33".repeat(32), transactionsRoot: "0x" + "44".repeat(32),
    sha3Uncles: "0x" + "55".repeat(32), uncles: [], mixHash: "0x" + "66".repeat(32) });
  c.answer = (it) => {
    const ok = (result) => ({ jsonrpc: "2.0", id: it.id, result });
    const err = (code, message) => ({ jsonrpc: "2.0", id: it.id, error: { code, message } });
    switch (it.method) {
      case "eth_chainId": return ok("0xaa36a7");
      case "eth_blockNumber": return ok(toHex(HEAD));
      case "eth_getBlockByNumber": { const n = it.params[0] === "latest" ? HEAD : BigInt(it.params[0]); return ok(block(n, n === CONFIRMED ? c.canonical : "0x" + n.toString(16).padStart(64, "0"))); }
      case "eth_getTransactionReceipt": return ok(c.receipt ? {
        transactionHash: it.params[0], blockHash: AA, blockNumber: toHex(CONFIRMED),
        status: c.receipt, from: ACCOUNT, to: CONTRACT, transactionIndex: "0x0",
        cumulativeGasUsed: "0x5208", effectiveGasPrice: "0x1", gasUsed: "0x5208",
        logs: [], logsBloom: "0x" + "0".repeat(512), contractAddress: null, type: "0x2",
      } : null);
      case "eth_getBalance": return ok("0xde0b6b3a7640000");
      case "eth_gasPrice": case "eth_maxPriorityFeePerGas": return ok("0x1");
      case "eth_estimateGas": return ok("0x30000");
      case "eth_call": {
        const [tx, tag] = it.params;
        if (tx.to?.toLowerCase() !== CONTRACT) return err(-32000, "unknown contract");
        const { functionName, args } = decodeFunctionData({ abi, data: tx.data });
        c.calls.push({ functionName, args, tag, from: tx.from, value: tx.value });
        if (tag && typeof tag === "object" && tag.blockHash && c.honorHash && tag.blockHash !== c.canonical) return err(-32001, `block not found: canonical hash ${tag.blockHash}`);
        const s = c.state;
        let v;
        switch (functionName) {
          case "slotData": v = s.slotData; break;
          case "prices": v = s.prices; break;
          case "winnerSharesBps": v = 1000; break;
          case "ornamentsPage": v = []; break;
          case "wishesPage": {
            const [start, n] = args.map(Number);
            v = c.wishes.slice(start, start + n).map((w) => ({ author: ACCOUNT, wish: c.forkText ? c.forkText(w) : w }));
            break;
          }
          case "ornaments": v = [ZERO, 0, 0, 0, ""]; break;
          case "claimable": v = args[0].toLowerCase() === ACCOUNT ? claimable : 0n; break;
          case "treasuryContribution": v = args[0].toLowerCase() === ACCOUNT ? contribution : 0n; break;
          case "hasWish": v = false; break;
          case "slotsOf": v = []; break;
          case "buy": case "submitWish": case "claim": case "refund": return ok("0x");
          default: v = s[functionName];
        }
        return ok(encodeFunctionResult({ abi, functionName, result: v }));
      }
      default: return err(-32601, `fixture: ${it.method} unsupported`);
    }
  };
  return c;
}

async function routeChain(page, chain) {
  for (const u of manifest.network.rpcUrls) {
    await page.route(`${u}**`, async (route) => {
      const body = JSON.parse(route.request().postData() ?? "null");
      const items = Array.isArray(body) ? body : [body];
      const res = [];
      for (const it of items) {
        if (chain.onCall) await chain.onCall(it);
        res.push(chain.answer(it));
      }
      return route.fulfill({ json: Array.isArray(body) ? res : res[0] });
    });
  }
}

function walletInit({ account, chainId, name, legacy }) {
  const listeners = {};
  const w = (window.__wallet = { calls: [], chainId, account, added: false, authorized: false });
  const emit = (ev, v) => (listeners[ev] ?? []).forEach((f) => f(v));
  w.changeAccount = (address) => { w.account = address; emit("accountsChanged", [address]); };
  w.changeChain = (chainId) => { w.chainId = chainId; emit("chainChanged", chainId); };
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
        case "eth_sendTransaction": throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        case "wallet_requestPermissions": case "wallet_getPermissions": return [{ parentCapability: "eth_accounts" }];
        default: throw Object.assign(new Error(`mock wallet: ${method} unsupported`), { code: 4200 });
      }
    },
  };
  if (legacy) window.ethereum = provider;
  const info = { uuid: "6f0e3d1c-0000-4000-8000-000000000002", name, icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' fill='%23f2c14e'/%3E%3C/svg%3E", rdns: "test.review.wallet" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

async function connected(chain, { chainId = "0xaa36a7" } = {}) {
  const ctx = await mockContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  await ctx.addInitScript(walletInit, { account: ACCOUNT, chainId, name: "IMD Test Wallet", legacy: false });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror", String(e)));
  await routeChain(page, chain);
  await page.goto(BASE);
  await page.getByTestId("strip-round").waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("button", { name: /IMD Test Wallet/ }).click();
  await page.getByRole("button", { name: /Disconnect/ }).waitFor({ timeout: 15000 });
  return { ctx, page };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REF = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9";
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
async function fixture(n, options = MOBILE) {
  const ctx = await mockContext(options);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror", String(e)));
  await page.goto(`${BASE}?fixture=${n}`);
  await page.waitForFunction(() => window.__tree?.slots && document.querySelector('[data-testid="rendered-count"]')?.textContent !== "…", null, { timeout: 90000 });
  await page.waitForTimeout(800);
  return { ctx, page };
}
const rect = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null; }, sel);
const active = (page) => page.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, focus: a?.getAttribute("data-focus"), id: a?.id, text: a?.textContent?.slice(0, 40), inPick: !!a?.closest('[data-testid="pick-bar"]'), inChoices: !!a?.closest('[data-testid="pick-choices"]') }; });
/** A slot of `want` (free or sold) whose projection lands inside [y0, y1] and that a tap there resolves to exactly. */
const findTap = (page, want, y0, y1, step) => page.evaluate(({ want, y0, y1, step }) => {
  const t = window.__tree, rows = t.slots.slots, sold = new Set(Array.from({ length: 100 }, (_, i) => i * 100));
  let tries = 0;
  for (let i = 0; i < rows.length && tries < 400; i += step) {
    if ((want === "sold") !== sold.has(i)) continue;
    const p = t.project(rows[i][3], rows[i][4], rows[i][5]);
    if (p.y < y0 || p.y > y1 || p.x < 30 || p.x > innerWidth - 30) continue;
    tries++;
    const hit = t.pickScreenAt(p.x, p.y, false);
    if (hit.slot === i || (want === "free" && hit.choices[0] === i)) return { slot: i, x: p.x, y: p.y, ambiguous: hit.slot == null };
  }
  return null;
}, { want, y0, y1, step });

try {
  // finding 44174e5f: desktop, panel closed: the camera bar sits above the dock
  {
    const { ctx, page } = await fixture(100, { viewport: { width: 1440, height: 900 } });
    await page.getByTestId("close-panel").click(); await page.waitForTimeout(400);
    const v = await rect(page, ".views"), d = await rect(page, ".dock");
    check("44174e5f desktop closed panel: camera bar ends 8 px above the dock", v.bottom <= d.top - 7, `views ${v.top}-${v.bottom}, dock top ${d.top}`);
    await ctx.close();
  }
  // finding 2c150ef6: phone landscape: intrinsic camera bar, right-anchored side panel
  {
    const { ctx, page } = await fixture(100, { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });
    let v = await rect(page, ".views");
    check("2c150ef6 landscape: camera bar has its intrinsic size", v.w < 360 && v.h < 70, JSON.stringify(v));
    await page.getByTestId("open-panel").click(); await page.waitForTimeout(400);
    const p = await rect(page, ".panel"); v = await rect(page, ".views"); const d = await rect(page, ".dock");
    check("2c150ef6 landscape: panel is a 360 px side panel at the right", p.left >= 667 - 380 && p.right <= 667 && p.h < 375, JSON.stringify(p));
    check("2c150ef6 landscape: camera bar and dock stay left of the panel, bar above dock", v.right <= p.left && d.right <= p.left + 1 && v.bottom <= d.top - 7, `views ${JSON.stringify(v)} dock ${JSON.stringify(d)}`);
    await ctx.close();
  }
  // finding 2c150ef6 portrait: camera bar below the measured header
  {
    const { ctx, page } = await fixture(100);
    const v = await rect(page, ".views"), t = await rect(page, ".top-actions");
    check("2c150ef6 portrait: camera bar starts below the header controls", v.top >= t.bottom, `views top ${v.top}, header controls bottom ${t.bottom}`);
    await ctx.close();
  }
  // finding 481afc31: a full tree offers no branch
  {
    const { ctx, page } = await fixture(10000);
    await page.getByTestId("open-panel").click();
    const b = page.getByTestId("choose-branch");
    check("481afc31 10,000 sold: branch selection disabled and says so", await b.isDisabled() && /All 10,000 branches are taken/.test(await b.textContent()), await b.textContent());
    await ctx.close();
  }
  // findings 481afc31, ce94ae1a, ad2b6b34 at 390 x 844 with 100 sold
  {
    const { ctx, page } = await fixture(100);
    await page.getByTestId("open-panel").click(); await page.waitForTimeout(300);
    const clear = page.getByRole("button", { name: "Clear the chosen branch" });
    if (await clear.count()) await clear.click();
    await page.getByTestId("choose-branch").focus();
    await page.keyboard.press("Enter"); await page.waitForTimeout(400);
    let a = await active(page);
    check("ce94ae1a keyboard: focus moves into the branch-selection bar", a.inPick, JSON.stringify(a));
    const soldOffered = await page.evaluate(() => {
      const t = window.__tree, rows = t.slots.slots; let bad = 0, probed = 0;
      for (let i = 0; i < 100; i++) { const s = i * 100, p = t.project(rows[s][3], rows[s][4], rows[s][5]); if (p.y < 0 || p.y > innerHeight) continue;
        probed++; const h = t.pickScreenAt(p.x, p.y, true); if ((h.slot != null && h.slot % 100 === 0 && h.slot < 10000) || h.choices.some((c) => c % 100 === 0)) bad++; }
      return { bad, probed, pickEmpty: t.pickEmpty };
    });
    check("481afc31 branch mode never offers a sold slot", soldOffered.pickEmpty && soldOffered.bad === 0 && soldOffered.probed > 20, JSON.stringify(soldOffered));
    await page.getByTestId("type-slot").press("Enter"); await page.waitForTimeout(400);
    a = await active(page);
    check("ce94ae1a keyboard route: Type a slot reopens the sheet on the slot field", a.id === "slot-input" && !(await page.getByTestId("panel").isHidden()), JSON.stringify(a));
    await page.getByTestId("choose-branch").click(); await page.waitForTimeout(400);
    const bar = await rect(page, '[data-testid="pick-bar"]'), dock = await rect(page, ".dock");
    const target = await findTap(page, "free", bar.bottom + 10, dock.top - 10, 13);
    if (!target) check("ad2b6b34 found a free slot to tap", false);
    else {
      await page.mouse.click(target.x, target.y); await page.waitForTimeout(800);
      if (target.ambiguous) {
        a = await active(page);
        check("ce94ae1a ambiguous pick: focus on the first candidate", a.inChoices, JSON.stringify(a));
        await page.keyboard.press("Enter");
      }
      await page.waitForTimeout(1500);
      a = await active(page);
      check("ce94ae1a after the pick the sheet returns with focus on the Branch control", !(await page.getByTestId("panel").isHidden()) && a.focus === "branch", JSON.stringify(a));
      const framed = await page.evaluate((slot) => {
        const t = window.__tree, r = t.slots.slots[slot], c = t.camera.position, d = Math.hypot(c.x - r[3], c.y - r[4], c.z - r[5]);
        const panelTop = document.querySelector(".panel").getBoundingClientRect().top, p = t.project(r[3], r[4], r[5]);
        const px = 0.056 * 1.25 * innerHeight / (2 * d * Math.tan(20 * Math.PI / 180));
        return { slot, d, px, y: p.y, panelTop };
      }, target.slot);
      check("ad2b6b34 the chosen branch is framed above the sheet at 32 px or more", framed.px >= 32 && framed.y < framed.panelTop && framed.y > 0, JSON.stringify(framed));
    }
    await ctx.close();
  }
  // finding 6c60ce3d: tapping a confirmed ornament opens its details; Find results keep them visible at 44 px
  {
    const { ctx, page } = await fixture(100);
    const dock = await rect(page, ".dock"), views = await rect(page, ".views");
    const target = await findTap(page, "sold", views.bottom + 10, dock.top - 10, 100);
    if (!target) check("6c60ce3d found a sold slot to tap", false);
    else {
      await page.mouse.click(target.x, target.y); await page.waitForTimeout(800);
      const a = await active(page);
      check("6c60ce3d tapping an ornament opens the sheet on its details", !(await page.getByTestId("panel").isHidden()) && a.focus === "selected" && (await page.getByText(`Fixture wish ${target.slot / 100}`, { exact: true }).isVisible()), JSON.stringify(a));
    }
    await page.getByRole("button", { name: "Find", exact: true }).click();
    await page.getByRole("searchbox").fill("200");
    const res = page.locator(".list .link").first(); const h = (await res.boundingBox()).height;
    await res.click(); await page.waitForTimeout(800);
    check("6c60ce3d Find result: 44 px target, details visible in the open sheet", h >= 44 && !(await page.getByTestId("panel").isHidden()) && (await page.getByText("Fixture wish 2", { exact: true }).isVisible()), `height ${h}`);
    // finding 931688e2: no export in a fixture
    await page.getByRole("button", { name: "Export", exact: true }).click();
    check("931688e2 fixture: export unavailable, no download button", (await page.getByTestId("export-fixture").isVisible()) && (await page.getByRole("button", { name: "Download wish export" }).count()) === 0);
    // finding 37e2f37e: guide claim wording
    await page.goto(`${BASE}#guide`); await page.waitForTimeout(500);
    check("37e2f37e guide: claim step promises no payment", (await page.getByText(/If you receive a credit, you can claim it/).count()) === 1 && (await page.getByText(/Each of the ten authors is credited/).count()) === 0);
    await ctx.close();
  }
  // finding b2e6ec93: wallet-only failure leaves the strip fresh; account panel shows the error with Retry; Share without Web Share
  {
    const chain = makeChain();
    const acct = ACCOUNT.slice(2).toLowerCase(), orig = chain.answer;
    chain.answer = (it) => it.method === "eth_call" && JSON.stringify(it.params).toLowerCase().includes(acct) ? { jsonrpc: "2.0", id: it.id, error: { code: -32000, message: "wallet read refused" } } : orig(it);
    const { ctx, page } = await connected(chain);
    await page.evaluate(() => { try { delete Navigator.prototype.share; } catch {} });
    await page.waitForTimeout(3000);
    const strip = await page.locator(".strip").textContent();
    check("b2e6ec93 wallet-only failure: strip shows the pool and is not stale", /Gift pool now/.test(strip) && !/Stale/.test(strip), strip);
    await page.getByTestId("open-panel").click().catch(() => {});
    await page.getByRole("button", { name: "Account", exact: true }).click();
    check("b2e6ec93 account panel: explicit wallet-read error and Retry", await page.getByTestId("account-error").isVisible() && await page.getByRole("button", { name: "Retry", exact: true }).isVisible());
    await page.getByRole("button", { name: "Refer", exact: true }).click();
    const share = page.getByTestId("share-ref");
    check("12c7cb1b Share is offered without native Web Share", await share.isVisible());
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    await share.click(); await page.waitForTimeout(300);
    check("12c7cb1b Share falls back to copying and says so", (await page.getByText("Referral link copied. Paste it where you want to share.").count()) === 1);
    await ctx.close();
  }
  // finding ee3987679: failed referrer lookup quotes no split; an invalid edit is visibly unapplied and blocks
  {
    const chain = makeChain();
    const ref = REF.slice(2).toLowerCase(), orig = chain.answer;
    chain.answer = (it) => it.method === "eth_call" && JSON.stringify(it.params).toLowerCase().includes(ref) ? { jsonrpc: "2.0", id: it.id, error: { code: -32000, message: "lookup refused" } } : orig(it);
    const ctx = await mockContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await routeChain(page, chain);
    await page.goto(`${BASE}?ref=${REF}`);
    await page.getByTestId("strip-round").waitFor({ timeout: 30000 });
    await page.getByTestId("open-panel").click();
    await page.waitForTimeout(1500);
    const gift = await page.getByTestId("summary-gift").textContent(), who = await page.getByTestId("summary-ref").textContent();
    check("ee398767 failed lookup: no 60/85% quoted", /Couldn’t verify eligibility/.test(gift) && !/85%|60%/.test(gift) && /couldn’t verify/.test(who), `${who} | ${gift}`);
    await page.getByText("Advanced: slot number and referrer").click();
    await page.getByTestId("ref-input").fill("incomplete");
    await page.getByRole("button", { name: "Find", exact: true }).click();
    await page.getByRole("button", { name: "Hang", exact: true }).click(); await page.waitForTimeout(300);
    const field = page.getByTestId("ref-input");
    check("ee398767 invalid edit stays visible and unapplied after switching tabs", (await field.isVisible()) && (await field.inputValue()) === "incomplete" && /edit not applied/.test(await page.getByTestId("summary-ref").textContent()));
    await ctx.close();
  }
  // finding b2e6ec93: a slow provider (each request held 3 s; one tree read is several sequential
  // requests, so it outlasts the 24 s refresh timer) still delivers its snapshot
  if (!process.env.SKIP_SLOW) {
    const chain = makeChain();
    let requests = 0;
    chain.onCall = () => { requests++; return sleep(3000); };
    const ctx = await mockContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await routeChain(page, chain);
    const t0 = Date.now();
    await page.goto(BASE);
    let shown = false;
    try { await page.locator('[data-testid="strip-pool"]').waitFor({ timeout: 100000 }); shown = true; } catch {}
    check("b2e6ec93 slow provider: the first snapshot is shown, not abandoned", shown, `after ${Math.round((Date.now() - t0) / 1000)} s, ${requests} requests`);
    await ctx.close();
  }
} finally {
  await browser.close(); server.close();
  console.log(failed ? `${failed} check(s) failed` : "all revision 4 checks passed");
  process.exitCode = failed ? 1 : 0;
}
