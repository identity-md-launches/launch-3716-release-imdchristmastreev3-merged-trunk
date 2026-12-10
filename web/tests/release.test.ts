import { describe, expect, it, vi } from "vitest";
import type { Hash, PublicClient, WalletClient } from "viem";
import { sendTx, watchTx, type TxPhase } from "../src/chain";
import type { Runtime } from "../src/config";
import { canDispatch, refundAmounts } from "../src/release";

const rt = { abi: [] } as unknown as Runtime;
const hash = `0x${"aa".repeat(32)}` as Hash;

describe("closed release dispatch", () => {
  it.each([
    "buy", "submitWish", "launch", "freezeTerms", "setDeadline", "setJudge", "setWinnerSharesBps",
    "setSettlementWindow", "setFailureRule", "setJudgingPolicy", "setSlotData", "unknown",
  ])("blocks %s before simulation, phase updates or signing", async (functionName) => {
    const simulateContract = vi.fn();
    const writeContract = vi.fn();
    const onPhase = vi.fn();
    await expect(sendTx({ simulateContract } as unknown as PublicClient, { writeContract } as unknown as WalletClient,
      rt, { functionName, label: functionName }, onPhase)).rejects.toThrow("closed in this release");
    expect(simulateContract).not.toHaveBeenCalled();
    expect(writeContract).not.toHaveBeenCalled();
    expect(onPhase).not.toHaveBeenCalled();
  });

  it.each(["claim", "refund", "transferOwnership", "acceptOwnership", "settle", "declareShortfall"])(
    "retains %s on the live route and blocks it in fixtures", async (functionName) => {
      const simulateContract = vi.fn().mockResolvedValue({ request: { functionName } });
      const writeContract = vi.fn().mockResolvedValue(hash);
      const client = {
        simulateContract,
        waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: "success", transactionHash: hash, blockNumber: 12n, logs: [] }),
      };
      const phases: TxPhase[] = [];
      await sendTx(client as unknown as PublicClient, { writeContract } as unknown as WalletClient, rt,
        { functionName, label: functionName }, (phase) => phases.push(phase));
      expect(canDispatch(functionName, true)).toBe(false);
      expect(simulateContract).toHaveBeenCalledOnce();
      expect(writeContract).toHaveBeenCalledWith({ functionName });
      expect(phases.map(({ phase }) => phase)).toEqual(["simulating", "signing", "pending", "done"]);
    },
  );

  it("rejects a legacy action if the account or network changed during simulation", async () => {
    const simulateContract = vi.fn().mockResolvedValue({ request: { functionName: "claim" } });
    const writeContract = vi.fn();
    const onPhase = vi.fn();
    await expect(sendTx({ simulateContract } as unknown as PublicClient, { writeContract } as unknown as WalletClient,
      rt, { functionName: "claim", label: "Claim" }, onPhase, () => false)).rejects.toThrow("wallet or network changed");
    expect(writeContract).not.toHaveBeenCalled();
    expect(onPhase).toHaveBeenCalledExactlyOnceWith({ phase: "simulating", label: "Claim" });
  });

});

describe("V1 gift refunds", () => {
  it.each([
    [false, 0, false, 60n, 0n, 0n],
    [true, 0, false, 60n, 0n, 60n],
    [true, 0, true, 85n, 85n, 0n],
    [true, 2, true, 60n, 60n, 0n],
    [true, 2, true, 0n, 0n, 0n],
    [true, 1, false, 85n, 0n, 0n],
    [true, 1, true, 85n, 0n, 0n],
  ])("launched=%s outcome=%s available=%s contribution=%s", (launched, outcome, refundsAvailable, contribution, refundable, contingent) => {
    expect(refundAmounts({ launched, outcome, refundsAvailable }, contribution)).toEqual({ refundable, contingent });
  });
});

describe("resuming V1 receipts", () => {
  it.each([
    ["cancelled", "success", "cancelled"],
    ["replaced", "success", "cancelled"],
    ["repriced", "success", "done"],
    ["repriced", "reverted", "reverted"],
    [undefined, "reverted", "reverted"],
  ])("resumes %s with %s receipt as %s", async (reason, status, phase) => {
    const blockNumber = 123n;
    const waitForTransactionReceipt = vi.fn().mockResolvedValue({ status, transactionHash: hash, blockNumber, logs: [] });
    const onPhase = vi.fn();
    await watchTx({ waitForTransactionReceipt } as unknown as PublicClient, rt,
      { hash, label: "Request refund", functionName: "refund", reason }, onPhase);
    expect(waitForTransactionReceipt).toHaveBeenCalledWith(expect.objectContaining({ hash }));
    expect(onPhase).toHaveBeenCalledTimes(1);
    expect(onPhase).toHaveBeenCalledWith(expect.objectContaining({ hash, block: blockNumber, phase }));
  });

  it("keeps a cancellation terminal when its replacement transaction is sped up", async () => {
    const replacement = `0x${"bb".repeat(32)}` as Hash;
    const waitForTransactionReceipt = vi.fn(async ({ onReplaced }) => {
      onReplaced({ reason: "repriced", transaction: { hash: replacement } });
      return { status: "success", transactionHash: replacement, blockNumber: 124n, logs: [] };
    });
    const onPhase = vi.fn();
    await watchTx({ waitForTransactionReceipt } as unknown as PublicClient, rt,
      { hash, label: "Request refund", functionName: "refund", reason: "cancelled" }, onPhase);
    expect(onPhase).toHaveBeenNthCalledWith(1, expect.objectContaining({ phase: "replaced", reason: "cancelled", hash: replacement }));
    expect(onPhase).toHaveBeenNthCalledWith(2, expect.objectContaining({
      phase: "cancelled", hash: replacement, message: "Refund cancelled in your wallet. Nothing was credited.",
    }));
  });

});
