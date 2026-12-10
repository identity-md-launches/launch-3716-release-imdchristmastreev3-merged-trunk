// Revision 6 regression (finding d0dead1): an archive fallback on another branch must not verify a
// referral credit. Every provider whose eth_getLogs answer is used must itself have the requested
// hash at the target height, before its range (even an empty one) is accepted and again before the
// scan is promoted to verified. Mocked read-only RPC only; no live chain is touched.
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { cacheKey, EarningsTracker, loadCheckpoint, resetLearnedProviders, RpcError, scanReferralLogs, ScanError, type RpcFn, type Store } from "../src/referrals";

const CONTRACT = "0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f";
const REF = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9";
const TOPIC = "0x9c0ed359659dac26abcbf7b6cf9fc92e9d38f7e66c84faabeb9c5b7a653665e5";
const PN = "https://ethereum-sepolia-rpc.publicnode.com", PANDA = "https://rpc.sepolia.ethpandaops.io";
const KEY = cacheKey(11155111, CONTRACT, REF);
const PRICES = [1000n, 2000n, 3000n, 4000n, 5000n, 6000n, 7000n];
const A = `0x${"a".repeat(64)}`, B = `0x${"b".repeat(64)}`, H = 12288195n;
const hex = (n: bigint) => `0x${n.toString(16)}`;
const topic = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;
const mem = (): Store => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }; };

/**
 * PublicNode answers eth_getBlockByNumber but refuses eth_getLogs with code 4444 (pruned);
 * ethpandaops serves logs from its own branch. Each node has its own hash at H and its own purchases.
 */
function nodes() {
  const s = { pn: { hash: A, buys: [] as bigint[] }, panda: { hash: A, buys: [H] as bigint[] }, calls: 0, pandaHashAfter: null as null | { after: number; hash: string } };
  let pandaBlockReads = 0;
  const rpc: RpcFn = async (url, method, params) => {
    s.calls++;
    const n = url === PN ? s.pn : s.panda;
    if (method === "eth_getBlockByNumber") {
      const b = BigInt(params[0] as string);
      if (url === PANDA && s.pandaHashAfter && ++pandaBlockReads > s.pandaHashAfter.after) n.hash = s.pandaHashAfter.hash;
      return { hash: b === H ? n.hash : hex(b).padEnd(66, "c") };
    }
    if (url === PN) throw new RpcError("pruned history unavailable", 200, 4444);
    const f = params[0] as { fromBlock: string; toBlock: string };
    return n.buys.filter((b) => b >= BigInt(f.fromBlock) && b <= BigInt(f.toBlock)).map((b, i) => ({
      address: CONTRACT, topics: [TOPIC, topic(hex(1n)), topic(REF), topic(REF)], data: `0x${"1".padStart(64, "0")}${"0".repeat(192)}`,
      blockNumber: hex(b), blockHash: b === H ? n.hash : hex(b).padEnd(66, "c"), transactionHash: `0x${(i + 1).toString().repeat(64)}`, logIndex: "0x0",
    }));
  };
  return { s, rpc };
}
const opts = (rpc: RpcFn, store: Store) => ({ rpcUrls: [PN, PANDA], contract: CONTRACT, referrer: REF, store, key: KEY, rpc, sleep: async () => {}, timeoutMs: 100, attempts: 2, prices: PRICES });

afterEach(() => resetLearnedProviders());

describe("finding d0dead1: archive fallback on another branch", () => {
  it("keeps 250 wei stale while the fallback is still on A, then verifies 0 on B once it catches up", async () => {
    const { s, rpc } = nodes();
    const store = mem();
    const t = new EarningsTracker({ ...opts(rpc, store), onChange: () => {} });
    t.request(H, A);
    await expect.poll(() => t.state.status).toBe("ok");
    expect(t.state.verified).toEqual({ total: 250n, count: 1, block: H });
    // same-height reorg: PublicNode moves to B (no purchases); the archive fallback is still on A
    s.pn.hash = B;
    t.request(H, B);
    await expect.poll(() => t.state.status).toBe("error");
    expect(t.state.error).toMatch(/another branch/);
    expect(t.state.verifiedHash).toBe(A); // shown as the stale total at A, never as B's
    expect(t.state.verified).toEqual({ total: 250n, count: 1, block: H });
    expect(loadCheckpoint(store, KEY)!.verified!.hash).toBe(A);
    // the fallback catches up to B, where the purchase does not exist: Retry rescans and verifies 0
    s.panda = { hash: B, buys: [] };
    const before = s.calls;
    t.retry();
    await expect.poll(() => t.state.status).toBe("ok");
    expect(s.calls).toBeGreaterThan(before);
    expect(t.state.verifiedHash).toBe(B);
    expect(t.state.verified).toEqual({ total: 0n, count: 0, block: H });
  });
  it("reverse: a fresh scan at B with an empty range on the A fallback is unavailable, not 0", async () => {
    const { s, rpc } = nodes();
    s.pn = { hash: B, buys: [H] }; // B has the purchase, but PublicNode cannot serve its logs
    s.panda = { hash: A, buys: [] };
    const store = mem();
    const t = new EarningsTracker({ ...opts(rpc, store), onChange: () => {} });
    t.request(H, B);
    await expect.poll(() => t.state.status).toBe("error");
    expect(t.state.verified).toBeNull(); // unavailable: no total at all rather than a wrong 0
    expect(loadCheckpoint(store, KEY)?.verified ?? null).toBeNull();
    // once the fallback serves the B branch, the credit is verified from it
    s.panda = { hash: B, buys: [H] };
    t.retry();
    await expect.poll(() => t.state.status).toBe("ok");
    expect(t.state.verified).toEqual({ total: 250n, count: 1, block: H });
  });
  it("rejects a range whose logs carry another hash at the target height", async () => {
    const { s, rpc } = nodes();
    s.pn.hash = B; s.panda.hash = B;
    const bad: RpcFn = async (...a) => { const r = await rpc(...a); return Array.isArray(r) ? r.map((l) => ({ ...l, blockHash: A })) : r; };
    const err = await scanReferralLogs({ ...opts(bad, mem()), toBlock: H, toHash: B, signal: new AbortController().signal }).catch((e) => e);
    expect(err).toBeInstanceOf(ScanError);
    expect(err.message).toMatch(/returned a log from another branch/);
  });
  it("re-checks each contributing provider before promoting: a reorg on the fallback mid-scan is not verified", async () => {
    const { s, rpc } = nodes();
    s.pandaHashAfter = { after: 1, hash: B }; // confirmed on A once, then the fallback reorgs to B
    const store = mem();
    const err = await scanReferralLogs({ ...opts(rpc, store), toBlock: H, toHash: A, signal: new AbortController().signal }).catch((e) => e);
    expect(err).toBeInstanceOf(ScanError);
    expect(err.message).toMatch(/reorganisation on rpc\.sepolia\.ethpandaops\.io/);
    const cp = loadCheckpoint(store, KEY)!;
    expect(cp.hash).toBeNull();
    expect(cp.verified ?? null).toBeNull();
  });
});

describe("finding 8f7dbb6: the phone header keeps the whole site name", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
  it("lets the name wrap in the phone rule instead of clipping it with an ellipsis", () => {
    const rule = /\.brand h1, \.brand-name \{([^}]*)\}/.exec(phone)?.[1] ?? "";
    expect(rule).toMatch(/white-space:\s*normal/);
    expect(rule).toMatch(/overflow:\s*visible/);
    expect(rule).toMatch(/text-overflow:\s*clip/);
    expect(phone).toMatch(/\.top-actions \{ flex-shrink: 0; \}/); // Guide and Connect stay whole and reachable
  });
  it("uses the short Guide label for the header link", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    const link = app.slice(app.indexOf('className="btn btn-ghost guide-link"'));
    expect(link.slice(0, link.indexOf("</a>") + 4)).toMatch(/>Guide<\/a>$/);
    expect(app).toMatch(/<h1>IMD Christmas Tree<\/h1>/);
  });
});
