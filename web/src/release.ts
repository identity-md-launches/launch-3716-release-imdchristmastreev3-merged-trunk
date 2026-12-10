// This export keeps entries and term configuration closed independently of chain state.
const enabledActions = new Set(["claim", "refund", "transferOwnership", "acceptOwnership", "settle", "declareShortfall"]);

export const RELEASE_CLOSED = "Sales and wish entries are closed in this release.";

/** Shown next to the disabled Buy and Enter wish controls: what has to happen before entries open. */
export const RELEASE_CLOSED_NOTE =
  "Sales and wish entries are closed. They open only after the owner approves the published terms and calls launch(), and a reviewed site release enables entries; see Rules.";

/** The same prerequisites, short enough to sit beside the disabled Buy on a phone's first screen. */
export const RELEASE_CLOSED_BUY_NOTE = "The owner must approve terms and call launch(). A site update must enable entries.";

export function canDispatch(functionName: string, fixture = false): boolean {
  return !fixture && enabledActions.has(functionName);
}

export function refundAmounts(
  { launched, outcome, refundsAvailable }: { launched: boolean; outcome: number; refundsAvailable: boolean },
  contribution: bigint,
) {
  const eligible = launched && outcome !== 1; // V1 Settled can retain historical contribution records.
  return {
    refundable: eligible && refundsAvailable ? contribution : 0n,
    contingent: eligible && outcome === 0 && !refundsAvailable ? contribution : 0n,
  };
}
