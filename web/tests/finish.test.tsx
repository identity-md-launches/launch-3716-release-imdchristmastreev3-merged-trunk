// Finish release regressions: referral earnings over provider-limited eth_getLogs (mocked
// providers that answer exactly as PublicNode, ethpandaops and Sentio did on 2026-12-09), the
// tracker's states, a public refresh slower than the 24 s interval, Pepe's colours, the Refer
// panel's Copy/Share when earnings fail, and the referrer rules.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { parseEther, toEventSelector, type Abi } from "viem";
import {
  cacheKey, classify, DEPLOY_BLOCK, EarningsTracker, fetchRpc, ORNAMENT_BOUGHT_TOPIC, REORG_WINDOW, resetLearnedProviders,
  RpcError, scanReferralLogs, ScanError, totalsOf, type RpcFn, type RpcLog, type Store,
} from "../src/referrals";
import { SerialRead } from "../src/serial";
import { stripView, STALE_MS } from "../src/ui/GiftStrip";
import { buildKind, kindGeometries, PEPE_GREEN } from "../src/scene/ornaments";
import { OrnamentIcon, PEPE_GREEN as ICON_GREEN } from "../src/ui/OrnamentIcon";
import { checkReferrer, type TreeState } from "../src/chain";
import { REFRESH_MS, type Runtime } from "../src/config";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.hoisted(() => {
  const stub: unknown = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : stub), apply: () => stub, set: () => true });
  (HTMLCanvasElement.prototype as unknown as { getContext: (t: string) => unknown }).getContext = (t: string) => (t === "2d" ? stub : null);
});

const CONTRACT = "0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f";
const REF = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9";
const OTHER = "0x1111111111111111111111111111111111111111";
const PUBLICNODE = "https://ethereum-sepolia-rpc.publicnode.com", PANDA = "https://rpc.sepolia.ethpandaops.io", SENTIO = "https://sepolia.rpc.sentio.xyz";
const PRICES = ["0.001", "0.002", "0.003", "0.005", "0.008", "0.012", "0.020"].map((e) => parseEther(e));
const HEAD = DEPLOY_BLOCK + 13_000n;
const topic = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;
const hex = (n: bigint) => `0x${n.toString(16)}`;
const hashOf = (n: bigint, fork = "") => `0x${(fork + n.toString(16)).padStart(64, "a")}`;
const mem = (): Store & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }; };
const KEY = cacheKey(11155111, CONTRACT, REF);
const noSleep = vi.fn(async () => {});

interface Purchase { block: bigint; kind: number; tx: string; idx: number; ref: string }
const log = (p: Purchase): RpcLog => ({
  address: CONTRACT, topics: [ORNAMENT_BOUGHT_TOPIC, topic(hex(1n)), topic(OTHER), topic(p.ref)],
  data: `0x${p.kind.toString(16).padStart(64, "0")}${"0".repeat(64 * 3)}`, blockNumber: hex(p.block), blockHash: hashOf(p.block),
  transactionHash: p.tx, logIndex: hex(BigInt(p.idx)),
});

/**
 * A chain of purchases served by providers that behave like the three configured ones: PublicNode has
 * pruned history below `prunedBelow`, ethpandaops refuses more than 30,000 blocks, Sentio refuses more
 * than 1,000 with HTTP 429. Every eth_getLogs call is recorded.
 */
function chain(purchases: Purchase[], o: { prunedBelow?: bigint; fail?: (url: string, from: bigint, to: bigint, n: number) => unknown; fork?: string } = {}) {
  const calls: { url: string; method: string; from?: bigint; to?: bigint; filter?: { address: string; topics: (string | null)[] } }[] = [];
  let live = 0, maxLive = 0;
  const rpc: RpcFn = async (url, method, params, signal) => {
    if (method === "eth_getBlockByNumber") { calls.push({ url, method }); return { hash: hashOf(BigInt(params[0] as string), o.fork ?? "") }; }
    const f = params[0] as { address: string; topics: (string | null)[]; fromBlock: string; toBlock: string };
    const from = BigInt(f.fromBlock), to = BigInt(f.toBlock);
    calls.push({ url, method, from, to, filter: f });
    live++; maxLive = Math.max(maxLive, live);
    try {
      await Promise.resolve();
      if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      const injected = o.fail?.(url, from, to, calls.length);
      if (injected instanceof Error) throw injected;
      if (injected === "hang") return await new Promise((_r, rej) => signal.addEventListener("abort", () => rej(new Error("aborted"))));
      if (url === SENTIO && to - from + 1n > 1000n) throw new RpcError("public eth_getLogs is limited to 1000 blocks", 429, 8);
      if (url === PANDA && to - from + 1n > 30_000n) throw new RpcError("getLogs request exceeded max allowed range", 200, -32012, { details: { requestRange: Number(to - from + 1n), maxAllowedRange: 30000 } });
      if (url === PUBLICNODE && from < (o.prunedBelow ?? 0n)) throw new RpcError("pruned history unavailable", 200, 4444);
      return purchases.filter((p) => p.block >= from && p.block <= to && topic(p.ref) === f.topics[3]).map(log);
    } finally { live--; }
  };
  return { rpc, calls, get maxLive() { return maxLive; } };
}
const buys: Purchase[] = [
  { block: DEPLOY_BLOCK + 10n, kind: 1, tx: `0x${"1".repeat(64)}`, idx: 0, ref: REF },
  { block: DEPLOY_BLOCK + 4_321n, kind: 5, tx: `0x${"2".repeat(64)}`, idx: 3, ref: REF },
  { block: DEPLOY_BLOCK + 4_500n, kind: 7, tx: `0x${"3".repeat(64)}`, idx: 1, ref: OTHER },
  { block: DEPLOY_BLOCK + 12_990n, kind: 4, tx: `0x${"4".repeat(64)}`, idx: 0, ref: REF },
];
const expected = (PRICES[0] + PRICES[4] + PRICES[3]) * 25n / 100n; // per-purchase floors are exact for these prices
const base = (rpc: RpcFn, store: Store, urls = [PUBLICNODE, PANDA, SENTIO]) => ({ rpcUrls: urls, contract: CONTRACT, referrer: REF, store, key: KEY, rpc, sleep: noSleep, timeoutMs: 50 });

afterEach(() => { resetLearnedProviders(); noSleep.mockClear(); vi.useRealTimers(); });

describe("provider answers (verbatim from the configured RPCs)", () => {
  it("classifies range limits, pruned history, rate limits and outages", () => {
    expect(classify(new RpcError("public eth_getLogs is limited to 1000 blocks", 429, 8))).toEqual({ kind: "range", limit: 1000n });
    expect(classify(new RpcError("getLogs request exceeded max allowed range", 200, -32012, { details: { maxAllowedRange: 30000 } }))).toEqual({ kind: "range", limit: 30000n });
    expect(classify(new RpcError("pruned history unavailable", 200, 4444)).kind).toBe("pruned");
    expect(classify(new RpcError("Too Many Requests", 429)).kind).toBe("rate");
    expect(classify(new RpcError("Bad Gateway", 502)).kind).toBe("transient");
    expect(classify(new RpcError("block range extends beyond current head block", 200, -32602)).kind).toBe("transient");
  });
  it("reads HTTP 429 bodies that are not JSON-RPC (Sentio) as errors with their message", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ code: 8, message: "public eth_getLogs is limited to 1000 blocks", details: [] }), { status: 429 }));
    await expect(fetchRpc(f as never)(SENTIO, "eth_getLogs", [], new AbortController().signal)).rejects.toMatchObject({ status: 429, message: "public eth_getLogs is limited to 1000 blocks" });
  });
  it("filters by the contract, the OrnamentBought topic and the referrer as the third indexed topic", async () => {
    const abi = JSON.parse(readFileSync("public/abi/ImdChristmasTree.json", "utf8")) as Abi;
    const ev = abi.find((x) => x.type === "event" && x.name === "OrnamentBought")!;
    expect(toEventSelector(ev as never)).toBe(ORNAMENT_BOUGHT_TOPIC);
    expect((ev as unknown as { inputs: { name: string; indexed: boolean }[] }).inputs.filter((i) => i.indexed).map((i) => i.name)).toEqual(["slot", "buyer", "referrer"]);
    const c = chain(buys);
    await scanReferralLogs({ ...base(c.rpc, mem(), [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    const f = c.calls.find((x) => x.filter)!.filter!;
    expect(f.address).toBe(CONTRACT);
    expect(f.topics).toEqual([ORNAMENT_BOUGHT_TOPIC, null, null, topic(REF)]);
  });
});

describe("referral log scan", () => {
  it("reproduces the defect: the old 50,000-block request is refused by all three providers", async () => {
    const c = chain(buys, { prunedBelow: HEAD - 9_000n });
    for (const url of [PUBLICNODE, PANDA, SENTIO]) {
      await expect(c.rpc(url, "eth_getLogs", [{ address: CONTRACT, topics: [ORNAMENT_BOUGHT_TOPIC, null, null, topic(REF)], fromBlock: hex(DEPLOY_BLOCK), toBlock: hex(DEPLOY_BLOCK + 49_999n) }], new AbortController().signal)).rejects.toBeInstanceOf(RpcError);
    }
  });
  it("keeps every Sentio request at 1,000 blocks or fewer and finds every credited purchase", async () => {
    const c = chain(buys), s = mem();
    const r = await scanReferralLogs({ ...base(c.rpc, s, [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    const ranges = c.calls.filter((x) => x.filter); // eth_getBlockByNumber re-checks the target hash at the end
    expect(ranges.every((x) => x.to! - x.from! + 1n <= 1000n)).toBe(true);
    expect(ranges[0].from).toBe(DEPLOY_BLOCK); expect(ranges.at(-1)!.to).toBe(HEAD);
    expect(totalsOf(r.logs, PRICES, r.block)).toEqual({ total: expected, count: 3, block: HEAD });
  });
  it("splits adaptively when an unknown provider states a smaller limit, or none", async () => {
    const odd = "https://rpc.example.org";
    let refusals = 0;
    const c = chain(buys, { fail: (url, from, to) => (url === odd && to - from + 1n > 300n ? (refusals++, new RpcError(refusals % 2 ? "query exceeds max block range 300" : "block range too large", 200, -32005)) : undefined) });
    const r = await scanReferralLogs({ ...base(c.rpc, mem(), [odd]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(totalsOf(r.logs, PRICES, r.block).count).toBe(3);
    expect(refusals).toBeLessThan(4);
  });
  it("moves past PublicNode's pruned history to an archive-capable provider", async () => {
    const c = chain(buys, { prunedBelow: HEAD - 5_000n });
    const r = await scanReferralLogs({ ...base(c.rpc, mem(), [PUBLICNODE, SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(totalsOf(r.logs, PRICES, r.block).total).toBe(expected);
    expect(c.calls.filter((x) => x.url === PUBLICNODE).length).toBeLessThanOrEqual(2); // remembered as pruned after the first refusal
  });
  it("retries 429 and 5xx with backoff, then falls back, within a bound", async () => {
    let n = 0;
    const c = chain(buys, { fail: (url) => (url === PANDA && n++ < 2 ? new RpcError(n === 1 ? "Too Many Requests" : "Service Unavailable", n === 1 ? 429 : 503) : undefined) });
    const r = await scanReferralLogs({ ...base(c.rpc, mem(), [PANDA, SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(totalsOf(r.logs, PRICES, r.block).count).toBe(3);
    expect(noSleep).toHaveBeenCalledTimes(2);
    expect(c.calls.filter((x) => x.url === SENTIO)).toHaveLength(0);
  });
  it("times out a hung provider and finishes on the next one", async () => {
    const c = chain(buys, { fail: (url) => (url === PANDA ? "hang" : undefined) });
    const r = await scanReferralLogs({ ...base(c.rpc, mem(), [PANDA, SENTIO]), attempts: 1, toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(totalsOf(r.logs, PRICES, r.block).count).toBe(3);
  });
  it("fails loudly mid-scan, keeps confirmed progress, and resumes from it", async () => {
    let down = true;
    const c = chain(buys, { fail: (_u, from) => (down && from > DEPLOY_BLOCK + 6_000n ? new RpcError("Bad Gateway", 502) : undefined) });
    const s = mem();
    const err = await scanReferralLogs({ ...base(c.rpc, s, [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal }).catch((e) => e);
    expect(err).toBeInstanceOf(ScanError);
    expect(err.message).toMatch(/could not be read from any provider/);
    const cp = JSON.parse(s.get(KEY)!);
    expect(cp.hash).toBeNull(); // a partial checkpoint is never a verified total
    expect(BigInt(cp.scannedTo)).toBeLessThan(HEAD);
    down = false; c.calls.length = 0;
    const r = await scanReferralLogs({ ...base(c.rpc, s, [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(c.calls[0].from).toBe(BigInt(cp.scannedTo) + 1n - REORG_WINDOW); // re-reads the unverified tail only
    expect(totalsOf(r.logs, PRICES, r.block)).toEqual({ total: expected, count: 3, block: HEAD });
  });
  it("counts a log once when a provider repeats it or ranges overlap", async () => {
    const dup = [...buys, buys[1]];
    const c = chain(dup);
    const s = mem();
    await scanReferralLogs({ ...base(c.rpc, s, [SENTIO]), toBlock: HEAD - 100n, toHash: hashOf(HEAD - 100n), signal: new AbortController().signal });
    const c2 = chain(dup, { fork: "" });
    const r = await scanReferralLogs({ ...base(c2.rpc, s, [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(totalsOf(r.logs, PRICES, r.block).count).toBe(3);
  });
  it("is incremental: a verified checkpoint only reads newer blocks", async () => {
    const s = mem();
    await scanReferralLogs({ ...base(chain(buys).rpc, s, [SENTIO]), toBlock: HEAD - 2_000n, toHash: hashOf(HEAD - 2_000n), signal: new AbortController().signal });
    const c = chain(buys);
    await scanReferralLogs({ ...base(c.rpc, s, [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    const logs = c.calls.filter((x) => x.filter);
    expect(logs[0].from).toBe(HEAD - 2_000n + 1n);
    expect(logs).toHaveLength(2);
  });
  it("drops logs a reorg removed and re-reads the window when the checkpoint block changed", async () => {
    const s = mem();
    const before = [...buys, { block: HEAD - 10n, kind: 7, tx: `0x${"5".repeat(64)}`, idx: 0, ref: REF }];
    const r1 = await scanReferralLogs({ ...base(chain(before).rpc, s, [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(totalsOf(r1.logs, PRICES, r1.block).count).toBe(4);
    const c = chain(buys, { fork: "b" }); // block HEAD now has another hash, and the purchase at HEAD-10 is gone
    const r2 = await scanReferralLogs({ ...base(c.rpc, s, [SENTIO]), toBlock: HEAD + 5n, toHash: hashOf(HEAD + 5n, "b"), signal: new AbortController().signal });
    expect(c.calls.find((x) => x.filter)!.from).toBe(HEAD + 1n - REORG_WINDOW);
    expect(totalsOf(r2.logs, PRICES, r2.block)).toEqual({ total: expected, count: 3, block: HEAD + 5n });
  });
  it("ignores logs flagged removed and rejects logs outside the filter", async () => {
    const c = chain(buys);
    const rpc: RpcFn = async (...a) => { const r = await c.rpc(...a); return Array.isArray(r) ? r.map((l: RpcLog) => ({ ...l, removed: true })) : r; };
    const r = await scanReferralLogs({ ...base(rpc, mem(), [SENTIO]), toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal });
    expect(r.logs).toHaveLength(0);
    const bad: RpcFn = async (...a) => { const r = await c.rpc(...a); return Array.isArray(r) ? r.map((l: RpcLog) => ({ ...l, topics: [l.topics[0], l.topics[1], l.topics[2], topic(OTHER)] })) : r; };
    await expect(scanReferralLogs({ ...base(bad, mem(), [SENTIO]), attempts: 1, toBlock: HEAD, toHash: hashOf(HEAD), signal: new AbortController().signal })).rejects.toBeInstanceOf(ScanError);
  });
});

describe("earnings tracker", () => {
  const flush = async () => { for (let i = 0; i < 400; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
  it("shows progress, then a verified total with its block", async () => {
    const states: string[] = [];
    const t = new EarningsTracker({ ...base(chain(buys).rpc, mem(), [SENTIO]), prices: PRICES, onChange: (s) => states.push(s.status) });
    t.request(HEAD, hashOf(HEAD));
    await vi.waitFor(() => expect(t.state.status).toBe("ok"));
    expect(states[0]).toBe("scanning");
    expect(t.state.verified).toEqual({ total: expected, count: 3, block: HEAD });
  });
  it("keeps the last verified total through a failure (never zero) and recovers on Retry", async () => {
    let down = false;
    const s = mem();
    const c = chain(buys, { fail: () => (down ? new RpcError("Bad Gateway", 502) : undefined) });
    const t = new EarningsTracker({ ...base(c.rpc, s, [SENTIO]), prices: PRICES, onChange: () => {} });
    t.request(HEAD - 3_000n, hashOf(HEAD - 3_000n));
    await vi.waitFor(() => expect(t.state.status).toBe("ok"));
    const first = t.state.verified!;
    down = true;
    t.request(HEAD, hashOf(HEAD));
    await vi.waitFor(() => expect(t.state.status).toBe("error"));
    expect(t.state.verified).toEqual(first);
    expect(t.state.target).toBe(HEAD);
    down = false;
    t.retry();
    await vi.waitFor(() => expect(t.state.status).toBe("ok"));
    expect(t.state.verified).toEqual({ total: expected, count: 3, block: HEAD });
    // a reload starts from the cached verified total
    const again = new EarningsTracker({ ...base(c.rpc, s, [SENTIO]), prices: PRICES, onChange: () => {} });
    expect(again.state.verified).toEqual(t.state.verified);
  });
  it("never runs two scans at once and catches up to the newest requested block", async () => {
    const c = chain(buys);
    const t = new EarningsTracker({ ...base(c.rpc, mem(), [SENTIO]), prices: PRICES, onChange: () => {} });
    t.request(HEAD - 500n, hashOf(HEAD - 500n)); t.request(HEAD - 400n, hashOf(HEAD - 400n)); t.request(HEAD, hashOf(HEAD));
    await vi.waitFor(() => expect(t.state.status === "ok" && t.state.verified?.block === HEAD).toBe(true));
    expect(c.maxLive).toBe(1);
  });
  it("stops obsolete work when the wallet changes and keeps wallets apart", async () => {
    const c = chain(buys, { fail: () => "hang" });
    const changes: unknown[] = [];
    const s = mem();
    const t = new EarningsTracker({ ...base(c.rpc, s, [SENTIO]), timeoutMs: 60_000, prices: PRICES, onChange: (x) => changes.push(x) });
    t.request(HEAD, hashOf(HEAD));
    await flush();
    const n = changes.length;
    t.stop();
    await flush();
    expect(changes.length).toBe(n); // nothing reported after the stop
    expect(cacheKey(11155111, CONTRACT, OTHER)).not.toBe(KEY);
    expect(cacheKey(1, CONTRACT, REF)).not.toBe(KEY);
  });
});

describe("public refresh slower than the 24 s interval", () => {
  it("lets a 30 s read finish, shows it, and never starts a second read meanwhile", async () => {
    vi.useFakeTimers();
    let reads = 0, live = 0, maxLive = 0;
    let shown: { block: number; at: number } | null = null;
    const r = new SerialRead(async () => { reads++; live++; maxLive = Math.max(maxLive, live); await new Promise((res) => setTimeout(res, 30_000)); live--; return reads; },
      (block) => { shown = { block, at: Date.now() }; }, () => { throw new Error("no error expected"); });
    const start = Date.now();
    void r.run();
    const id = setInterval(() => void r.run(), REFRESH_MS);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(shown).toEqual({ block: 1, at: start + 30_000 });
    await vi.advanceTimersByTimeAsync(200_000);
    clearInterval(id);
    expect(maxLive).toBe(1);
    expect(shown!.block).toBeGreaterThan(3);
    // between reads the gift strip is never stale: the gap between successes stays under STALE_MS
    expect(2 * REFRESH_MS + 30_000).toBeLessThan(STALE_MS + 30_000);
  });
  it("a wallet-only failure does not mark the gift pool stale", () => {
    const t = { treasury: 1n, ornamentCount: 1n, wishCount: 0n, blockNumber: 9n, launched: false, deadline: 0n, blockTime: 0n, outcome: 0, refundsAvailable: false } as TreeState;
    expect(stripView({ tree: t, error: null, lastOk: 0, fixture: false }, 1000).phase).toBe("ok");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toMatch(/<GiftStrip state=\{\{ tree, error: publicError, lastOk, fixture: FIXTURE \}\}/); // accountError never reaches the strip
  });
});

describe("Pepe colours", () => {
  const green = new THREE.Color(PEPE_GREEN); // one sRGB -> linear conversion, as merge() in scene/ornaments.ts
  it("has a fixed green face and buyer-coloured accessories at both LODs", () => {
    const [near, far] = kindGeometries(5);
    for (const g of [near, far]) {
      const acc = g.attributes.accent.array as Float32Array, col = g.attributes.color.array as Float32Array;
      let greenFixed = 0, own = 0;
      for (let i = 0; i < acc.length; i++) {
        if (acc[i] === 0) own++;
        else if (Math.abs(col[i * 3] - green.r) < 1e-4 && Math.abs(col[i * 3 + 1] - green.g) < 1e-4 && Math.abs(col[i * 3 + 2] - green.b) < 1e-4) greenFixed++;
      }
      expect(greenFixed / acc.length).toBeGreaterThan(0.3); // the head and lids
      expect(own).toBeGreaterThan(20); // beret and bow tie take the chosen colour
      expect(own / acc.length).toBeLessThan(0.4);
    }
    expect(ICON_GREEN).toBe(`#${PEPE_GREEN.toString(16).padStart(6, "0")}`);
    expect(buildKind(5, 16).attributes.position.count).toBe(near.attributes.position.count);
  });
  it("draws the card thumbnail the same way", async () => {
    const el = document.createElement("div"); document.body.append(el);
    const root = createRoot(el);
    await act(async () => { root.render(<OrnamentIcon kind={5} color="#1f5fbf" />); });
    expect(el.querySelector("[data-part=face]")!.getAttribute("fill")).toBe(ICON_GREEN);
    expect(el.querySelector("[data-part=beret]")!.getAttribute("fill")).toBe("#1f5fbf");
    expect(el.querySelector("[data-part=bow]")!.getAttribute("fill")).toBe("#1f5fbf");
    expect(el.querySelectorAll("ellipse[fill='#f7f4ea']")).toHaveLength(2); // eye whites stay readable
    root.unmount(); el.remove();
  });
});

describe("referrer rules", () => {
  const rt = { address: CONTRACT, abi: [] } as unknown as Runtime;
  it("rejects self-referral without a read, and checks ownership at the given block", async () => {
    const read = vi.fn(async () => [3, 9]);
    const client = { readContract: read, getBlockNumber: vi.fn(async () => 77n) } as never;
    expect(await checkReferrer(client, rt, REF as never, REF.toLowerCase() as never)).toEqual({ status: "self" });
    expect(read).not.toHaveBeenCalled();
    expect(await checkReferrer(client, rt, REF as never, OTHER as never, 50n)).toEqual({ status: "eligible", owned: 2, block: 50n });
    // the pre-sign recheck passes no block: it reads at the latest head
    expect(await checkReferrer(client, rt, REF as never, OTHER as never)).toEqual({ status: "eligible", owned: 2, block: 77n });
    read.mockResolvedValueOnce([]);
    expect(await checkReferrer(client, rt, REF as never, OTHER as never, 51n)).toEqual({ status: "no-ornament", block: 51n });
    read.mockRejectedValueOnce(new Error("HTTP 503\nmore"));
    expect(await checkReferrer(client, rt, REF as never, OTHER as never, 52n)).toEqual({ status: "error", message: "HTTP 503" });
  });
});

describe("Refer panel", () => {
  it("copies and shares the link while the earnings read fails, and shows Unavailable rather than zero", async () => {
    const { ReferPanel } = await import("../src/App");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("Bad Gateway", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    localStorage.clear();
    const rt = { address: CONTRACT, abi: [], chain: { id: 11155111, name: "Sepolia" }, rpcUrls: [SENTIO], explorer: "https://sepolia.etherscan.io" } as unknown as Runtime;
    const tree = { blockNumber: HEAD, blockHash: hashOf(HEAD), prices: PRICES } as unknown as TreeState;
    const el = document.createElement("div"); document.body.append(el);
    const root = createRoot(el);
    const draft = { kind: 1, color: "#c8102e", wish: "", freeWish: "", slot: null, ref: "" };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => { root.render(<ReferPanel rt={rt} client={{} as never} tree={tree} acct={null} acctError="HTTP 502" onRetry={() => {}} address={REF as never} draft={draft} refEdit="" removeRef={() => {}} retryRef={() => {}} refCheck={null} />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(el.querySelector("[data-testid=ref-earnings]")!.textContent).toBe("Unavailable");
    expect(el.querySelector("[data-testid=ref-earnings-status]")!.textContent).toMatch(/Unavailable: no verified total yet/);
    expect(el.querySelector("[data-testid=ref-retry]")).toBeTruthy();
    expect(el.textContent).not.toMatch(/0 ETH from/);
    await act(async () => { (el.querySelector("[data-testid=copy-ref]") as HTMLButtonElement).click(); });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`ref=${REF}`));
    expect(el.textContent).toContain("Link copied.");
    await act(async () => { (el.querySelector("[data-testid=share-ref]") as HTMLButtonElement).click(); });
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain("Referral link copied.");
    expect(fetchMock.mock.calls.every(([url]) => url === SENTIO)).toBe(true); // public RPC only, no keys
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  });
});

describe("layout rules (static: no browser could start on this machine)", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const block = (q: string) => { const i = css.indexOf(q); let depth = 0, j = css.indexOf("{", i); const s = j; for (; j < css.length; j++) { if (css[j] === "{") depth++; else if (css[j] === "}" && --depth === 0) break; } return css.slice(s, j); };
  it("keeps the panel heading and Close sticky at the top of the scrolling panel", () => {
    expect(css).toMatch(/\.panel-head \{[^}]*position: sticky; top: calc\(-1 \* var\(--panel-pad\)\)/);
    expect(css).toMatch(/\.panel \{ position: fixed;[^}]*overflow-y: auto/);
  });
  it("collapses the camera bar into one View toggle on short landscape screens (667x375, 844x390) only", () => {
    const land = block("@media (min-width: 561px) and (max-height: 500px)");
    expect(land).toMatch(/\.views-toggle \{ display: inline-flex/);
    expect(land).toMatch(/\.views:not\(\.menu-open\) \.view-list \{ display: none; \}/);
    expect(css).toMatch(/\.views-toggle \{ display: none; \}/); // portrait and desktop keep the full bar
    for (const [w, h] of [[667, 375], [844, 390]]) expect(w >= 561 && h <= 500).toBe(true);
    for (const [w, h] of [[390, 844], [360, 780], [1440, 900]]) expect(w >= 561 && h <= 500).toBe(false);
  });
  it("the App wires the toggle with aria-expanded and closes it on Escape before the panel", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toMatch(/views-toggle" aria-expanded=\{viewsOpen\} aria-controls="view-list"/);
    expect(app.indexOf("if (viewsOpen) { setViewsOpen(false)")).toBeLessThan(app.indexOf("if (open) closePanel();"));
  });
});
