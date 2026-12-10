// Revision 5 regressions, one block per reopened finding:
//  - a same-height reorg (new hash, same block number) rescans and drops removed referral credits;
//    a completed scan is only verified after re-checking the target's canonical hash;
//  - a failure part-way through an incremental scan keeps the last verified total in the cache,
//    so a new tracker (Refer reopened, reload) still shows it with its block;
//  - Pepe and buyer colours are converted from sRGB once, so 3D colours match the cards.
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { cacheKey, EarningsTracker, loadCheckpoint, resetLearnedProviders, RpcError, scanReferralLogs, ScanError, type RpcFn, type Store } from "../src/referrals";
import { kindGeometries, PEPE_GREEN } from "../src/scene/ornaments";

const CONTRACT = "0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f";
const REF = "0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9";
const TOPIC = "0x9c0ed359659dac26abcbf7b6cf9fc92e9d38f7e66c84faabeb9c5b7a653665e5";
const SENTIO = "https://sepolia.rpc.sentio.xyz"; // a 1,000-block provider
const KEY = cacheKey(11155111, CONTRACT, REF);
const PRICES = [1000n, 2000n, 3000n, 4000n, 5000n, 6000n, 7000n];
const A = `0x${"a".repeat(64)}`, B = `0x${"b".repeat(64)}`;
const hex = (n: bigint) => `0x${n.toString(16)}`;
const topic = (a: string) => `0x${a.toLowerCase().slice(2).padStart(64, "0")}`;
const mem = (): Store & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }; };
const noSleep = async () => {};

/** A mutable mocked provider: canonical hashes per height, purchase logs, and an optional failure. */
function provider() {
  const w = {
    hashes: new Map<bigint, string>(), buys: [] as { block: bigint; kind: number; tx: string }[],
    fail: null as null | ((from: bigint, to: bigint) => Error | undefined),
    getLogs: [] as { from: bigint; to: bigint }[], getBlock: [] as bigint[],
  };
  const rpc: RpcFn = async (_url, method, params) => {
    if (method === "eth_getBlockByNumber") { const n = BigInt(params[0] as string); w.getBlock.push(n); return { hash: w.hashes.get(n) ?? hex(n).padEnd(66, "c") }; }
    const f = params[0] as { fromBlock: string; toBlock: string; topics: (string | null)[] };
    const from = BigInt(f.fromBlock), to = BigInt(f.toBlock);
    w.getLogs.push({ from, to });
    if (to - from + 1n > 1000n) throw new RpcError("public eth_getLogs is limited to 1000 blocks", 429, 8);
    const e = w.fail?.(from, to); if (e) throw e;
    return w.buys.filter((b) => b.block >= from && b.block <= to).map((b, i) => ({
      address: CONTRACT, topics: [TOPIC, topic(hex(1n)), topic(REF), f.topics[3]], data: `0x${b.kind.toString(16).padStart(64, "0")}${"0".repeat(192)}`,
      blockNumber: hex(b.block), blockHash: w.hashes.get(b.block) ?? A, transactionHash: b.tx, logIndex: hex(BigInt(i)),
    }));
  };
  return { w, rpc };
}
const opts = (rpc: RpcFn, store: Store) => ({ rpcUrls: [SENTIO], contract: CONTRACT, referrer: REF, store, key: KEY, rpc, sleep: noSleep, timeoutMs: 100, attempts: 2, prices: PRICES });

afterEach(() => resetLearnedProviders());

describe("finding 1f13910: same-height reorgs", () => {
  const H = 12288195n;
  it("rescans when the hash at the verified height changes, and verifies 0 at the replacement hash", async () => {
    const { w, rpc } = provider();
    w.hashes.set(H, A); w.buys = [{ block: H, kind: 1, tx: `0x${"1".repeat(64)}` }];
    const t = new EarningsTracker({ ...opts(rpc, mem()), onChange: () => {} });
    t.request(H, A);
    await expect.poll(() => t.state.status).toBe("ok");
    expect(t.state.verified).toEqual({ total: 250n, count: 1, block: H });
    const before = w.getLogs.length;
    // the reorg: same height, new canonical hash, the purchase is gone
    w.hashes.set(H, B); w.buys = [];
    t.request(H, B);
    await expect.poll(() => t.state.status === "ok" && t.state.verifiedHash === B).toBe(true);
    expect(w.getLogs.length).toBeGreaterThan(before);
    expect(t.state.verified).toEqual({ total: 0n, count: 0, block: H });
    t.retry(); // nothing left to do
    expect(t.state.status).toBe("ok");
  });
  it("re-checks the target's canonical hash before calling a fresh scan verified", async () => {
    const { w, rpc } = provider();
    w.hashes.set(H, B); // the provider's canonical block at H is B; the request says A
    const s = mem();
    const err = await scanReferralLogs({ ...opts(rpc, s), toBlock: H, toHash: A, signal: new AbortController().signal }).catch((e) => e);
    expect(err).toBeInstanceOf(ScanError);
    // revision 6: the provider is refused before its (empty) range is accepted, not only at the end
    expect(err.message).toMatch(/another branch|reorganisation/);
    expect(w.getBlock).toContain(H);
    const cp = loadCheckpoint(s, KEY); // revision 6: the off-branch range is not even kept as progress
    expect(cp?.hash ?? null).toBeNull(); // nothing recorded as verified
    expect(cp?.verified ?? null).toBeNull();
  });
  it("marks a tracker's old total as being re-checked, not verified, while the reorg rescan runs", async () => {
    const { w, rpc } = provider();
    w.hashes.set(H, A); w.buys = [{ block: H, kind: 1, tx: `0x${"1".repeat(64)}` }];
    const t = new EarningsTracker({ ...opts(rpc, mem()), onChange: () => {} });
    t.request(H, A);
    await expect.poll(() => t.state.status).toBe("ok");
    w.hashes.set(H, B); w.buys = []; w.fail = () => new RpcError("Bad Gateway", 502);
    t.request(H, B);
    await expect.poll(() => t.state.status).toBe("error");
    expect(t.state.verifiedHash).toBe(A); // labelled stale by its block in the UI, never as the new chain's total
    w.fail = null;
    t.retry();
    await expect.poll(() => t.state.status).toBe("ok");
    expect(t.state.verified).toEqual({ total: 0n, count: 0, block: H });
  });
});

describe("finding b00252a: a failed incremental scan keeps the persisted verified total", () => {
  it("restores 250 wei at 12288285 in a new tracker after ranges then HTTP 502", async () => {
    const { w, rpc } = provider();
    w.buys = [{ block: 12288195n, kind: 1, tx: `0x${"1".repeat(64)}` }];
    const s = mem();
    const t = new EarningsTracker({ ...opts(rpc, s), onChange: () => {} });
    t.request(12288285n, hex(12288285n).padEnd(66, "c"));
    await expect.poll(() => t.state.status).toBe("ok");
    expect(t.state.verified).toEqual({ total: 250n, count: 1, block: 12288285n });
    let ok = 0;
    w.fail = () => (ok++ < 2 ? undefined : new RpcError("Bad Gateway", 502));
    t.request(12292185n, hex(12292185n).padEnd(66, "c"));
    await expect.poll(() => t.state.status).toBe("error");
    t.stop();
    const cp = loadCheckpoint(s, KEY)!;
    expect(cp.scannedTo).toBe("12290285"); // resumable progress
    expect(cp.hash).toBeNull();
    expect(cp.verified?.block).toBe("12288285"); // kept apart from it
    const again = new EarningsTracker({ ...opts(rpc, s), onChange: () => {} });
    expect(again.state.verified).toEqual({ total: 250n, count: 1, block: 12288285n });
    expect(again.state.status).toBe("idle");
    // the resumed scan reads from the checkpoint (less the reorg window), not from deployment
    w.fail = null; const n = w.getLogs.length;
    again.request(12292185n, hex(12292185n).padEnd(66, "c"));
    await expect.poll(() => again.state.status).toBe("ok");
    expect(w.getLogs[n].from).toBe(12290286n - 64n);
    expect(again.state.verified).toEqual({ total: 250n, count: 1, block: 12292185n });
  });
  it("reads an older cache entry (hashed checkpoint, no verified field) as verified", () => {
    const s = mem();
    s.set(KEY, JSON.stringify({ scannedTo: "12288285", hash: A, logs: [{ id: "x:0", block: "12288195", kind: 1 }] }));
    const t = new EarningsTracker({ ...opts(provider().rpc, s), onChange: () => {} });
    expect(t.state.verified).toEqual({ total: 250n, count: 1, block: 12288285n });
  });
});

describe("finding c52c76a: one sRGB conversion", () => {
  it("round-trips the selected and fixed colours exactly", () => {
    for (const hexv of [0x4f9a3a, 0xc8102e, 0x1f5fbf, 0x8a3a2c]) expect(new THREE.Color().setHex(hexv).getHexString()).toBe(hexv.toString(16).padStart(6, "0"));
  });
  it("Pepe's fixed green in both LODs reads back as the card's #4f9a3a", () => {
    for (const g of kindGeometries(5)) {
      const acc = g.attributes.accent.array as Float32Array, col = g.attributes.color.array as Float32Array;
      const seen = new Set<string>();
      for (let i = 0; i < acc.length; i++) if (acc[i] === 1) seen.add(new THREE.Color(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]).getHexString());
      expect(seen.has(PEPE_GREEN.toString(16).padStart(6, "0"))).toBe(true);
    }
  });
  it("no colour site converts a second time", () => {
    for (const f of ["src/scene/ornaments.ts", "src/scene/TreeScene.ts"]) expect(readFileSync(f, "utf8")).not.toMatch(/convertSRGBToLinear/);
  });
});
