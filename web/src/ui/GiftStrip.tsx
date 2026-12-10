// The slim gift strip: the confirmed onchain gift pool (treasury(), never the contract balance or
// claimable credit), ornaments of 10,000, wish entries and the round status. A failed read is shown
// as failed, never as zero; an old read is marked stale with its block.
import type { TreeState } from "../chain";
import { formatEth } from "../lib";

export interface StripState { tree: TreeState | null; error: string | null; lastOk: number | null; fixture: boolean }
export const STALE_MS = 75_000;

export type Round = { label: string; tone: "closed" | "open" | "judging" | "settled" | "refund" };

/** Round status from confirmed state; pure, so the tests cover every branch. */
export function roundStatus(t: Pick<TreeState, "launched" | "deadline" | "blockTime" | "outcome" | "refundsAvailable">): Round {
  if (t.outcome === 1) return { label: "Settled: gifts credited to winners", tone: "settled" };
  if (t.outcome === 2 || t.refundsAvailable) return { label: "Refunds open", tone: "refund" };
  if (!t.launched) return { label: "Sales closed", tone: "closed" };
  if (t.deadline > 0n && t.blockTime >= t.deadline) return { label: "Entries closed, judging", tone: "judging" };
  return { label: "Entries open", tone: "open" };
}

/** What the pool figure is called: the treasury now, never "lifetime gifts". */
export function poolLabel(t: Pick<TreeState, "outcome" | "refundsAvailable">) {
  if (t.outcome === 1) return "Left in gift pool";
  if (t.outcome === 2 || t.refundsAvailable) return "Gift pool, refunding";
  return "Gift pool now";
}

export function stripView(s: StripState, now = Date.now()) {
  const t = s.tree;
  if (!t) return { phase: s.error ? "error" as const : "loading" as const };
  const stale = !s.fixture && (s.error != null || (s.lastOk != null && now - s.lastOk > STALE_MS));
  return {
    phase: stale ? "stale" as const : "ok" as const,
    pool: s.fixture ? "Synthetic" : formatEth(t.treasury, 6).replace(" ETH", ""),
    poolLabel: poolLabel(t),
    ornaments: Number(t.ornamentCount).toLocaleString("en-US"),
    wishes: t.wishCount.toLocaleString("en-US"),
    round: roundStatus(t),
    block: t.blockNumber,
  };
}

export function GiftStrip({ state, onRetry, chainName }: { state: StripState; onRetry: () => void; chainName: string }) {
  const v = stripView(state);
  if (v.phase === "loading") return <aside className="strip" aria-label="Gift pool" aria-busy="true"><span className="strip-item muted">Reading the gift pool from {chainName}…</span></aside>;
  if (v.phase === "error") return (
    <aside className="strip err" aria-label="Gift pool">
      <span className="strip-item" role="alert">Couldn’t read the gift pool from {chainName}.</span>
      <button className="link strip-retry" onClick={onRetry}>Retry</button>
    </aside>
  );
  if (!("round" in v) || !v.round) return null;
  return (
    <aside className={`strip ${v.phase}`} aria-label="Gift pool">
      <span className="strip-item" data-testid="strip-pool"><span className="strip-k">{v.poolLabel}</span> <strong className="num">{v.pool}</strong>{state.fixture ? "" : <> <abbr title={`${chainName} test ETH: no real-world value`}>{chainName} test ETH</abbr></>}</span>
      <span className="strip-item" data-testid="strip-ornaments"><strong className="num">{v.ornaments}</strong><span className="strip-k">/10,000 ornaments</span></span>
      <span className="strip-item" data-testid="strip-wishes"><strong className="num">{v.wishes}</strong> <span className="strip-k">wishes</span></span>
      <span className={`strip-item round ${v.round.tone}`} data-testid="strip-round">{state.fixture ? "Fixture: writes off" : v.round.label}</span>
      {v.phase === "stale" && <span className="strip-item stale-note" role="status">Stale, block {v.block.toString()} <button className="link strip-retry" onClick={onRetry}>Refresh</button></span>}
    </aside>
  );
}
