# ImdChristmasTreeV3: Ethereum mainnet release report

Prepared on 2026-12-10 for the launch of `ImdChristmasTreeV3` as the sole
standalone application contract on Ethereum mainnet (chain 1).

## Status

**Not broadcast.** Nothing in this report was signed or sent. The launch
deploys the contract through its factory after this work is reviewed; the
chain-1 transaction, address, block, and block-pinned reads do not exist yet
and are listed under [Deployment record](#deployment-record-pending) as
pending. Swarm activation is pending.

Checks required before broadcast, and where each stands:

| Gate | Result |
| --- | --- |
| Independent contract review | Done. Three audit findings reproduced and fixed, no further blocking finding. See [Review](#independent-review). |
| Local tests | 123 passed, 0 failed, 10 skipped (opt-in fork tests). See [Tests](#test-outcomes). |
| Pinned mainnet fork rehearsal | 3 passed at block 26598605. See [Fork rehearsal](#mainnet-fork-rehearsal). |
| Recipient check | `$owner` equals the recipient recorded in `DESIGN.md`. See [Recipient](#recipient-check). |
| Closed-sale check | `salesOpened` and `salesOpen()` false, judging terms unset, direct buy rejected, locally and on the fork. |
| Predecessor deployments and liabilities | One Sepolia test deployment, zero liabilities, nothing imported. See [Predecessors](#predecessor-deployments-and-liabilities). |

One decision in this adaptation is the requester's to confirm before
broadcast: `startAttempt()` is now owner-only, where `DESIGN.md` used to say
anyone could start an attempt. The reason and the alternative are in
[ADAPTATION.md](../../ADAPTATION.md), change 1.

## Reviewed source revision

Base revision: commit `832169693fcceab6e9babe193e85982157b4ec57`. The reviewed
tree is that commit plus the changes listed in `ADAPTATION.md`. The deployable
source is `src/ImdChristmasTreeV3.sol` with the internal libraries
`src/v3/OracleV2.sol` and `src/v3/CanonicalText.sol`. Source files may be
reformatted after this report, so the build is identified by its bytecode,
which carries no metadata and does not change with formatting.

| Item | Value |
| --- | --- |
| Compiler | solc 0.8.30+commit.73712a01, optimizer 200 runs, EVM cancun, `bytecode_hash = "none"`, `cbor_metadata = false` |
| Constructor | `constructor(address initialOwner)`, nonpayable; manifest argument `["$owner"]` |
| Creation code | 19,310 bytes, keccak256 `0x54def2f0c0c0576ee478e566790af21819ac40bb0f3caa600ddf7a72e7f20fb4` |
| Init code with the recipient argument | 19,342 bytes (29,810 under the EIP-3860 limit), keccak256 `0x178b4b3e0f1f613746f70983cce7b01f211e889562eeb1986424e1c9c91372dc` |
| Runtime | 19,090 bytes (5,486 under the EIP-170 limit) |
| Runtime code hash with the recipient as both immutables | `0xe00ecc78b179f06d74efb6f9e3f94a0ca8066e0313212f261b765b37bc4d36ff` |
| Link references | None. Both libraries are internal. |
| Reachable DELEGATECALL, CALLCODE, SELFDESTRUCT | None (the launch floor's opcode scan, run in `V3LaunchRehearsal.t.sol`) |

The runtime depends only on the constructor argument: the same hash results
from a direct deployment, from CREATE2 through a factory probe with two
different salts, and on the mainnet fork
(`testRuntimeDependsOnlyOnTheOwnerArgument`,
`testForkExactConstructorLeavesClosedSale`). The deployed code hash must equal
the runtime code hash above.

Verified ABI: [`docs/abi/ImdChristmasTreeV3.json`](../abi/ImdChristmasTreeV3.json),
regenerated with `forge inspect ImdChristmasTreeV3 abi --json` from this build.
Against the ABI at the base revision it adds one entry, the `MAX_DEFINITIONS()`
getter, and changes nothing else.

## Recipient check

`docs/contracts/DESIGN.md` records the intended Ethereum mainnet recipient as
`0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9`. The launch resolves `$owner` to
`0x48e4e74fe1d0c14404ceb57b9fec5b21329c6ec9`. The two are the same 20 bytes;
the design gives the EIP-55 checksummed form. The constructor stores that one
argument as both immutable `owner` and immutable `feeBeneficiary` and refuses
only the zero address, so the comparison has to be made on the manifest before
broadcast and on `owner()` and `feeBeneficiary()` after it.

The account at mainnet block 26598605: nonce 1570, balance
0.037907197698667767 ETH, code `0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b`,
which is an EIP-7702 delegation to `0x63c0c19a282a1b52b07dd5a65b58948a07dae32b`.
On the fork under Prague rules `claim()` paid that account a fee credit
(`testForkRecipientCanPullAFeeCreditFromAnIsolatedFixture`). The account holder
can change the delegation; a delegate that refuses ETH would make the fee claim
revert `TransferFailed()` until it is changed back, and would affect no other
claimant.

## Test outcomes

All runs used `FOUNDRY_FUZZ_SEED=0x8f27377fd2a2ddc4b8e708289f2874ab68f47d9a508a5d4cf282704b11deee59`.

| Command | Result |
| --- | --- |
| `forge build --sizes` | Compiles. V3 runtime 19,090 bytes, init code 19,310 bytes. |
| `forge test` | 133 tests: 123 passed, 0 failed, 10 skipped |
| `IMD_MAINNET_FORK_RPC_URL=<mainnet archive> forge test --match-path test/release/V3LaunchRehearsal.t.sol` | 7 passed, 0 failed, 0 skipped (4 local, 3 fork) |
| `IMD_SEPOLIA_FORK_RPC_URL=<sepolia archive> forge test --match-path 'test/sepolia/*'` | 7 passed, 0 failed, 0 skipped |
| `node --test judging/protocol/*.test.mjs judging/aggregate/*.test.mjs` | 27 passed, 0 failed, 0 skipped |

The 10 skips in the plain `forge test` run are the opt-in fork tests: 7 in
`test/sepolia/SepoliaForkLifecycle.t.sol` (V1 on Sepolia) and 3 in
`V3MainnetForkRehearsalTest`. They need an archive RPC and are skipped when
their environment variable is unset. Each was run with an RPC for this report
and passed.

Of the 123 passing tests, 73 exercise the V1 contract, which this launch does
not deploy. The 50 that exercise V3:

| Suite | Tests | Covers |
| --- | --- | --- |
| `test/v3/ImdChristmasTreeV3.t.sol` | 16 | The existing V3 suite, with attempts now started by the owner |
| `test/v3/ProtocolVector.t.sol` | 1 | The landed protocol vector |
| `test/v3/TreeV3Sales.t.sol` | 15 | Closed sale and direct-call buy rejection, seven prices, 85/10/5 and 25/60/10/5 splits, direct-referral eligibility, one nonempty paid wish per purchase including repeat buyers, same-block slot race, exclusive cutoff, frozen terms, terms gas under the transaction cap, pull claims, re-entering and refusing payees, forced ETH |
| `test/v3/TreeV3Settlement.t.sol` | 13 | Owner-only attempts, no chaining of unbound reservations, bind and void at start+3599 and start+3600, no time-only expiry of a bound attempt over ten years, authenticated failure and retry, every tampered field and signature, replay across contract, chain, request and after settlement, zero wishes, ten of twelve winners, deterministic dust, fuzzed min(10,N) payout with several wins per wallet, settlement gas with the largest terms |
| `test/v3/TreeV3Invariant.t.sol` | 1 | `balance == giftPool + totalClaimable` and five related properties over 64 runs of 150 random calls, 0 reverts |
| `test/release/V3LaunchRehearsal.t.sol` (local) | 4 | Init code shape, nonpayable constructor, factory-style CREATE2 launch, owner is neither factory nor launch wallet, runtime floor |

Every judging and payment test runs on a tree deployed inside the test with a
local test key as signer. None reads or writes a live round, a live signer or a
live Goal; the fork tests deploy their own rehearsal instances.

Measured gas, execution plus calldata and the 21,000 base:
`setJudgingTerms` with the largest accepted terms (16 entries of 64 and 512
bytes, 2,000-byte question) 11,744,996 on first use and 5,003,529 on
replacement, against the 16,777,216 cap. `settle` with those terms and ten
winners from twelve 280-byte wishes: 1,457,014 execution gas.

## Mainnet fork rehearsal

| Item | Value |
| --- | --- |
| Chain | 1 |
| Block | 26598605 (finalized when pinned) |
| Block hash | `0x9d10375604f927606be034fee311da1aa964cf29197d6d95cff2c399c3d1bb5f` |
| Block timestamp | 1796891351 (2026-12-10T08:29:11Z) |

The suite checks the chain ID, block number, timestamp and block hash before
each test. `testForkExactConstructorLeavesClosedSale` deploys the exact init
code (creation code plus the recipient argument) by CREATE2 with zero value and
no follow-up call, then asserts: `owner()` and `feeBeneficiary()` are the
recipient and are neither the factory nor the sending wallet; `salesOpened()`
and `salesOpen()` are false; `oracleSigner()` is zero; panel minimums,
`rulesHash`, `question` and the definitions are empty; `wishCount()`,
`giftPool()`, `totalClaimable()`, `attemptCount()` and the balance are zero;
the runtime passes the launch floor; and a direct `buy` call for each of the
seven kinds at its exact price returns `NotOpen()` with the buyer's ETH intact.

The rehearsal uses a probe that deploys as the launch's protected floor does.
Its address is not the launch address: the real factory and salt set that.

## Predecessor deployments and liabilities

`docs/legacy/BASELINE.md` names one earlier deployment, the V1 test contract
on Sepolia. Rechecked on 2026-12-10:

| Read at Sepolia block 12307813 (`0x51979e5719733851304667ecd03600715219b7d7fcd656d3bbe2b5b70092910a`) | Value |
| --- | --- |
| `0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f` code hash | `0xd9b4cb446c250276298d950e342e7cf2d8b3cc9672eb79dc2ca62ca719d4cd85`, as pinned in the Sepolia suite |
| Balance | 0 |
| `owner()`, `feeBeneficiary()` | `0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9` |
| `pendingOwner()`, `judge()` | zero address |
| `launched()` | false |
| `deadline()`, `outcome()` | 0 |
| `wishCount()`, `ornamentCount()` | 0 |
| `treasury()`, `totalClaimable()`, `claimable(owner)` | 0 |

The V1 contract was never launched and holds no ETH, entries or credits. The
same address has no code on Ethereum mainnet at block 26598605, and none on
chains 8453 and 4663 at their heads. There was no earlier mainnet deployment
of this project. V3 imports no balance, claim or state, and deploying it does
not close or alter V1.

The address `0x014dabf6f940c9c383d9ef48636f70d842f65d7a` in
`test/v3/oracle-fixture.json` has code on mainnet. It is the verifying contract
of the historical oracle attestation used as a signing-format fixture, it does
not expose `owner()`, and it is not a deployment of this project.

## Independent review

Scope: `src/ImdChristmasTreeV3.sol`, `src/v3/OracleV2.sol`,
`src/v3/CanonicalText.sol`, read line by line against `DESIGN.md`, the launch
rules and the supplied audit. Tools: Foundry 1.9.0 tests, fuzzing and
invariants. Slither and Mythril are not installed on this machine and were not
run.

Supplied audit findings:

| Finding | Reproduced | Disposition |
| --- | --- | --- |
| High, 746ccae3: any wallet reserves the only attempt and binds a Goal that does not exist | Yes, with the supplied proof | Fixed: `startAttempt()` is owner-only |
| Medium, a610a973: unbound attempts chained hourly | Yes, 721 attempts by one contract over 30 days | Fixed by the same change |
| Low, 57e68e52: accepted terms exceed the transaction gas cap | Yes, 16,881,639 gas at 25 entries and 21,043,113 at 32 | Fixed: `MAX_DEFINITIONS = 16` |
| Low, e6b9721d: compiler pin against the floor's pragma | Yes, as a build error when the floor file is copied into this tree | Not changed: `foundry.toml` is protected. The floor's checks are mirrored at 0.8.30 in `V3LaunchRehearsal.t.sol` |
| Info, 61bcea89: invariant and callback suites test V1 only | Yes | Fixed: V3 suites added |
| Info, e330d3ca: recipient check not completable | The check is completable now that `$owner` is given | Done above |

What the review confirmed in the contract as adapted:

- Access. `setJudgingTerms` and `openSales` are owner-only and only before
  sales open. `startAttempt` is owner-only. `bindGoal` is starter-only.
  `voidExpiredAttempt` is open but acts only on an unbound attempt at or after
  start plus one hour. `settle` is open and acts only on a signature of the
  frozen signer. `claim` pays only `msg.sender` its own credit. There is no
  receive, fallback, sweep, refund, pause, ownership transfer, proxy or
  upgrade.
- Value. Each purchase is split into credits and gifts that sum to
  `msg.value`. Settlement credits exactly the pool. The only external call is
  the payment in `claim`, made after the credit is cleared and under a guard
  that every state-changing function checks.
- Signatures. EIP-712 domain with chain ID and this contract; low-s and v of 27
  or 28 enforced; a zero recovery never matches the signer because sales cannot
  open without one. The question hash binds contract, chain, round, attempt,
  start, bind, Goal, snapshot, rules, wish count and K. A request ID is consumed
  by settlement and by signed failure.
- Launch rules. One nonpayable constructor with one address argument, no
  external call in it, no dependence on `msg.sender` or `tx.origin`.

## Limitations and trust assumptions

- **Owner.** The owner sets the signer and terms before sales open and cannot
  change them after. After this adaptation the owner is also the only account
  that can start an attempt. An owner that never starts one, or that binds a
  Goal the service never resolves, leaves the gift pool reserved. The owner
  cannot take the pool.
- **Oracle signer.** One key decides the winners and signs failures. The
  contract cannot check the panel, the reports or the block hash in an
  attestation. If the signer is lost after sales open, the gift pool cannot be
  paid; there is no refund path. `DESIGN.md` lists signer continuity as release
  work.
- **No production signer or pipeline is verified here.** The terms are unset
  at deployment by design. The tests use a local key.
- **Recipient is an EIP-7702 delegated account.** See the recipient check.
- **Fork evidence is a rehearsal.** It shows the constructor and closed-sale
  state at one pinned block with a probe factory. It does not show the launch
  transaction.
- **Static analysis.** Slither and Mythril were not run.
- **Compiler pin.** The launch's protected floor is written for solc 0.8.26
  and this project is pinned to 0.8.30 in the protected `foundry.toml`. The
  floor compiles only in its own project, taking this build's creation code.
- **Builder-adjustable time.** The cutoff and the one-hour bind window read
  `block.timestamp`, which a block builder can move by seconds.

## Deployment record (pending)

The launch has not been broadcast. These are to be filled from the confirmed
chain-1 transaction, with every read pinned to the deployment block:

| Item | Value |
| --- | --- |
| Chain-1 transaction | pending |
| Contract address | pending |
| Block number and hash | pending |
| Runtime code hash | pending; expected `0xe00ecc78b179f06d74efb6f9e3f94a0ca8066e0313212f261b765b37bc4d36ff` |
| Verification link | pending |
| `owner()` | pending; expected `0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9` |
| `feeBeneficiary()` | pending; expected `0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9` |
| `salesOpened()` | pending; expected false |
| `salesOpen()` | pending; expected false |
| `oracleSigner()` | pending; expected the zero address |
| `wishCount()` | pending; expected 0 |
| `giftPool()` | pending; expected 0 |
| `totalClaimable()` | pending; expected 0 |
| Swarm activation | pending |
