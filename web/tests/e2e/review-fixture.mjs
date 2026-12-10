// Revision 3 review findings, replayed against the built export (web/dist) with a fully mocked,
// launched Sepolia RPC fixture and a mocked EIP-6963 wallet that rejects every send. Nothing reaches
// a real chain and nothing is signed.
//   IMD_PLAYWRIGHT=/path/to/playwright/index.mjs node tests/e2e/review-fixture.mjs
// Checks the closed release against an open chain snapshot, legacy credits and refunds, receipt resumption,
// hash-pinned wish export, and phone discovery of announced EIP-6963 wallets.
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
  await page.getByText("Sales closed", { exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("button", { name: /IMD Test Wallet/ }).click();
  await page.getByRole("button", { name: /Disconnect/ }).waitFor({ timeout: 15000 });
  return { ctx, page };
}

try {
  const nav = (page, name) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name, exact: true });
  const sends = (page) => page.evaluate(() => window.__wallet.calls.filter((c) => c.method === "eth_sendTransaction").length);
  {
    const chain = makeChain({ owner: ACCOUNT });
    const { ctx, page } = await connected(chain);
    const slot = page.getByLabel("Slot", { exact: true });
    await slot.fill("4500");
    const buy = page.getByRole("button", { name: /^Buy for/ });
    check("valid slot on a launched round still cannot be purchased", await buy.isDisabled());
    // Simulate a tampered DOM control. The handler and dispatch still enforce the release.
    await buy.evaluate((button) => { button.disabled = false; button.click(); });
    await slot.fill("");
    await nav(page, "Wish").click();
    await page.getByRole("textbox", { name: /Wish/ }).fill("Warm coats for everyone");
    const wish = page.getByRole("button", { name: "Enter wish" });
    check("valid free wish on a launched round remains closed", await wish.isDisabled());
    await wish.evaluate((button) => { button.disabled = false; button.click(); });
    await nav(page, "Owner").click();
    check("owner sees ownership controls with no setup or launch shortcut",
      await page.getByRole("button", { name: "Offer ownership" }).count() === 1 &&
      await page.getByRole("button", { name: /launch|approve|set deadline|commit this site/i }).count() === 0);
    check("no availability check, sale simulation or wallet send", await sends(page) === 0 &&
      !chain.calls.some(({ functionName }) => ["ornaments", "buy", "submitWish", "launch", "setFailureRule"].includes(functionName)));
    await ctx.close();
  }

  for (const { outcome, available } of [{ outcome: 0, available: false }, { outcome: 2, available: true }, { outcome: 1, available: false }]) {
    const chain = makeChain({ outcome, refundsAvailable: available, contribution: 600000000000000n, claimable: 250000000000000n });
    const { ctx, page } = await connected(chain);
    await nav(page, "Account").click();
    const refundable = page.getByTestId("refundable");
    const contingent = page.getByTestId("contingent");
    await refundable.waitFor();
    const refund = page.getByRole("button", { name: /Request refund/ });
    const claim = page.getByRole("button", { name: /^Claim / });
    check(`refund display for V1 outcome ${outcome}`, await refundable.innerText() === (available ? "0.0006 ETH" : "0 ETH") &&
      await contingent.innerText() === (outcome === 0 ? "0.0006 ETH" : "0 ETH") && await refund.isEnabled() === available);
    check(`claim stays enabled for V1 outcome ${outcome}`, await claim.isEnabled());
    if (available) {
      await refund.click();
      await page.locator(".tx.error").waitFor();
      await claim.click();
      await page.locator(".tx.error").waitFor();
      check("refund and claim reach mock signing, with wallet rejection and no live write", await sends(page) === 2 &&
        chain.calls.some(({ functionName }) => functionName === "refund") && chain.calls.some(({ functionName }) => functionName === "claim"));
      await page.evaluate(() => window.__wallet.changeChain("0x1"));
      await page.getByRole("button", { name: "Switch to Sepolia" }).waitFor();
      await claim.waitFor();
      check("network change disables both account writes", await claim.isDisabled() && await refund.isDisabled());
      await page.evaluate(() => window.__wallet.changeAccount("0x5555555555555555555555555555555555555555"));
      await page.getByRole("button", { name: "Claim 0 ETH" }).waitFor();
      check("new account does not display previous wallet credits", await refundable.innerText() === "0 ETH");
    }
    await ctx.close();
  }

  for (const { reason, status, phase } of [
    { reason: "cancelled", status: "0x1", phase: "cancelled" },
    { reason: "repriced", status: "0x0", phase: "reverted" },
  ]) {
    const chain = makeChain();
    chain.receipt = status;
    const ctx = await mockContext();
    const page = await ctx.newPage();
    await routeChain(page, chain);
    await page.goto(BASE);
    await page.evaluate(({ reason, hash }) => localStorage.setItem("imd-tree-pending-tx",
      JSON.stringify({ hash, label: "Request refund", functionName: "refund", reason })), { reason, hash: BB });
    await page.reload();
    await page.locator(`.tx.${phase}`).waitFor();
    check(`reload resumes ${reason} refund as ${phase} and clears terminal receipt`,
      await page.evaluate(() => localStorage.getItem("imd-tree-pending-tx")) === null);
    await ctx.close();
  }

  // ---------------- finding 76f0…: export across a replacement block
  for (const variant of ["node refuses stale hash", "node ignores hash (serves fork)", "no reorg"]) {
    const chain = makeChain({ deadlinePassed: true, wishes: ["Warm coats for everyone"] });
    chain.honorHash = variant === "node refuses stale hash";
    const ctx = await mockContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const page = await ctx.newPage();
    await routeChain(page, chain);
    await page.goto(BASE);
    await page.getByText("Sales closed").waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: "Export" }).click();
    if (variant !== "no reorg") {
      chain.onCall = async (it) => {
        if (it.method !== "eth_call") return;
        const { functionName } = decodeFunctionData({ abi, data: it.params[0].data });
        if (functionName === "wishesPage") { chain.canonical = BB; chain.forkText = (w) => `Fork B: ${w}`; chain.onCall = null; }
      };
    }
    let downloads = 0, content = null;
    page.on("download", async (d) => { downloads++; content = JSON.parse(await readFile(await d.path(), "utf8")); });
    chain.calls.length = 0;
    await page.getByRole("button", { name: "Download wish export" }).click();
    await page.waitForTimeout(3000);
    const status = await page.locator("#export-h ~ p.note[role=status]").innerText();
    const hashed = chain.calls.filter((c) => ["wishCount", "wishesPage", "deadline", "judgingPolicySha256", "judgingPolicyURI"].includes(c.functionName));
    const allByHash = hashed.length >= 5 && hashed.every((c) => c.tag && c.tag.blockHash === AA && c.tag.requireCanonical === true);
    if (variant === "no reorg") {
      check("control: export at a stable block downloads once with the AA hash and the wish text", downloads === 1 && content?.blockHash === AA && content?.wishes?.[0]?.text === "Warm coats for everyone" && allByHash, JSON.stringify({ downloads, blockHash: content?.blockHash, wishes: content?.wishes, status }));
    } else {
      check(`finding 76f0 (${variant}): count, pages and policy read by {blockHash: AA, requireCanonical}`, allByHash, JSON.stringify(hashed.map((c) => [c.functionName, c.tag])));
      check(`finding 76f0 (${variant}): no download; page says the block changed`, downloads === 0 && status.includes("The confirmed block changed. Refresh and download again."), JSON.stringify({ downloads, status }));
    }
    await ctx.close();
  }

  // ---------------- finding 3548…: phone sheet hides an announced EIP-6963 wallet
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  for (const mode of ["eip6963 only", "eip6963 + window.ethereum", "no provider", "desktop no provider"]) {
    const phone = mode !== "desktop no provider";
    const ctx = await mockContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, userAgent: phone ? IPHONE : undefined, isMobile: phone, hasTouch: phone });
    if (mode.startsWith("eip6963")) await ctx.addInitScript(walletInit, { account: ACCOUNT, chainId: "0x1", name: "Review Wallet", legacy: mode.includes("window.ethereum") });
    const page = await ctx.newPage();
    await routeChain(page, makeChain());
    await page.goto(BASE);
    await page.getByText("Sales closed", { exact: true }).waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: "Connect" }).click();
    await page.locator("dialog.sheet .row").first().waitFor();
    const rows = await page.locator("dialog.sheet .row").allInnerTexts();
    if (mode.startsWith("eip6963")) {
      const hasReview = rows.some((r) => r.includes("Review Wallet"));
      const noDeepLinks = !rows.some((r) => r.startsWith("Open in"));
      const noGeneric = !rows.includes("Browser wallet");
      await page.getByRole("button", { name: /Review Wallet/ }).click();
      await page.getByRole("button", { name: "Switch to Sepolia" }).click({ timeout: 15000 });
      await page.getByRole("button", { name: /Disconnect/ }).waitFor({ timeout: 15000 });
      const seq = await page.evaluate(() => window.__wallet.calls.map((c) => c.method).filter((m) => m.startsWith("wallet_") && m !== "wallet_getPermissions" && m !== "wallet_requestPermissions"));
      check(`finding 3548 (${mode}): Review Wallet row listed, no deep links or duplicate generic row`, hasReview && noDeepLinks && noGeneric, JSON.stringify(rows));
      check(`finding 3548 (${mode}): selecting it connects and runs switch → add Sepolia → switch`, JSON.stringify(seq) === JSON.stringify(["wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_switchEthereumChain"]), JSON.stringify(seq));
    } else if (phone) {
      check("phone with no provider: four open-in links plus Coinbase Smart Wallet, no dead Browser wallet row", rows.filter((r) => r.startsWith("Open in")).length === 4 && rows.includes("Coinbase Smart Wallet") && !rows.includes("Browser wallet"), JSON.stringify(rows));
    } else {
      check("desktop with no provider: unchanged (Browser wallet + Coinbase Wallet, no deep links)", rows.includes("Browser wallet") && !rows.some((r) => r.startsWith("Open in")), JSON.stringify(rows));
    }
    await ctx.close();
  }
} finally {
  await browser.close(); server.close();
}
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
