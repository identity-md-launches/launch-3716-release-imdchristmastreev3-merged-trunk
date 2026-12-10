// Live, read-only eth_getLogs against the RPCs in deployments/network.json, with the referral
// topic/address filter, from the deploy block to the confirmed head. Opt-in: LIVE_RPC=1 npx vitest run tests/live-rpc.test.ts
// No transaction is sent; nothing is signed. Results go to docs/frontend-validation.md.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { classify, DEPLOY_BLOCK, fetchRpc, ORNAMENT_BOUGHT_TOPIC, resetLearnedProviders, scanReferralLogs, type Store } from "../src/referrals";

const live = process.env.LIVE_RPC === "1";
const net = JSON.parse(readFileSync("../deployments/network.json", "utf8")).network as { rpcUrls: string[] };
const CONTRACT = JSON.parse(readFileSync("../deployments/handoff.json", "utf8")).contracts?.[0]?.address ?? "0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f";
const REFS = ["0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9"];
const mem = (): Store => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }; };
const rpc = fetchRpc();
const sig = () => AbortSignal.timeout(120_000);

describe.skipIf(!live)("live read-only eth_getLogs on the configured providers", () => {
  it("records each provider's answer to the old 50,000-block request and to a 1,000-block request", async () => {
    const head = BigInt(await rpc(net.rpcUrls[1], "eth_blockNumber", [], sig()) as string) - 2n;
    const topics = [ORNAMENT_BOUGHT_TOPIC, null, null, `0x${REFS[0].slice(2).toLowerCase().padStart(64, "0")}`];
    for (const url of net.rpcUrls) {
      for (const [from, to] of [[DEPLOY_BLOCK, DEPLOY_BLOCK + 49_999n > head ? head : DEPLOY_BLOCK + 49_999n], [DEPLOY_BLOCK, DEPLOY_BLOCK + 999n], [head - 999n, head]] as const) {
        const r = await rpc(url, "eth_getLogs", [{ address: CONTRACT, topics, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }], sig())
          .then((v) => `ok ${(v as unknown[]).length} logs`, (e) => `error ${classify(e).kind}: ${(e as Error).message}`);
        console.log(`[live] ${new URL(url).host} ${from}-${to} (${to - from + 1n} blocks): ${r}`);
      }
    }
  }, 120_000);
  it("scans deploy block to confirmed head through every provider and with the fallback list", async () => {
    const head = BigInt(await rpc(net.rpcUrls[1], "eth_blockNumber", [], sig()) as string) - 2n;
    const blk = await rpc(net.rpcUrls[1], "eth_getBlockByNumber", [`0x${head.toString(16)}`, false], sig()) as { hash: string };
    const results: Record<string, string> = {};
    for (const urls of [...net.rpcUrls.map((u) => [u]), net.rpcUrls]) {
      resetLearnedProviders();
      const name = urls.length > 1 ? "fallback list" : new URL(urls[0]).host;
      const t0 = Date.now();
      try {
        const r = await scanReferralLogs({ rpcUrls: urls, contract: CONTRACT, referrer: REFS[0], toBlock: head, toHash: blk.hash, store: mem(), key: "k", signal: sig(), attempts: 2 });
        results[name] = `complete to ${r.block}: ${r.logs.length} credited purchase logs (${Date.now() - t0} ms)`;
      } catch (e) { results[name] = `failed: ${(e as Error).message} (${Date.now() - t0} ms)`; }
      console.log(`[live] ${name}: ${results[name]}`);
    }
    expect(results["fallback list"]).toMatch(/^complete/);
  }, 300_000);
});
