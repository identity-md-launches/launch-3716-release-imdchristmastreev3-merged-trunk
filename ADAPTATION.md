# Launch adaptation

What changed to launch `ImdChristmasTreeV3` as the sole standalone application
contract on Ethereum mainnet (chain 1), and why. The launch deploys that one
contract with the constructor argument `$owner`, zero value and no follow-up
call. Evidence for the checks named here is in
[docs/contracts/RELEASE.md](docs/contracts/RELEASE.md).

## What the launch rules required

Nothing in the contract. `ImdChristmasTreeV3` already met them as it arrived:

- One nonpayable constructor, `constructor(address initialOwner)`, which stores
  the argument as both immutable `owner` and immutable `feeBeneficiary`. It is
  kept exactly. It makes no external call, so it runs on an empty chain, and it
  never reads `msg.sender` or `tx.origin`.
- No token, pool, proxy, DELEGATECALL, CALLCODE, SELFDESTRUCT, pause, mint,
  upgrade or initializer. Both libraries are internal, so the bytecode has no
  link references.
- Runtime 19,090 bytes and init code 19,342 bytes with its argument, inside
  EIP-170 and EIP-3860.

No `launch.json` is written here. The manifest lists one contract,
`ImdChristmasTreeV3`, with `constructorArgs: ["$owner"]`.

`src/ImdChristmasTree.sol` (V1) stays in the tree unchanged as the legacy
reference its 73 tests exercise. The launch does not deploy it and imports
nothing from it. `foundry.toml`, `remappings.txt` and `lib/` are untouched.

## Changes

### 1. `startAttempt()` is owner-only

File: `src/ImdChristmasTreeV3.sol`, `startAttempt()`.
Reason: audit findings 746ccae3 (high) and a610a973 (medium), both reproduced.

Before, any address could take the single judging attempt after the cutoff and
bind any unused nonzero Goal UUID. A bound attempt has no time-only expiry, so
a UUID that names no Goal held the whole gift pool with no exit: the supplied
proof failed with the attempt still held after ten years. Separately, a caller
that never bound could void its expired reservation and take the next in one
transaction every hour: 721 consecutive attempts by one contract over 30 days,
with the owner refused each time.

Now `startAttempt()` reverts `Unauthorized()` unless `msg.sender == owner`.
`bindGoal` was already starter-only, so binding is the owner's as well.
`voidExpiredAttempt()` and `settle()` stay open to anyone: the first only
releases an unbound reservation at or after one hour, and the second acts only
on the frozen signer's signature. The rule that a bound attempt has no
time-only expiry is unchanged. The ABI of `startAttempt()` is unchanged.

**This is a scope decision for the requester to confirm.** `DESIGN.md` said
anyone could start an attempt; it now says the owner does. The audit offered
two minimal fixes. The other was a signature from `oracleSigner` over the
attempt and Goal in `bindGoal`. It was not taken because it changes the
`bindGoal` ABI, depends on a signing message the judging service has not been
shown to produce (if it never does, no attempt could ever be bound), and
leaves the hourly squatting open without a further cooldown. The cost of the
fix taken is that starting an attempt now needs the owner's key. The owner
cannot take the pool either way.

Tests: `testStrangerCannotReserveOrBindTheOnlyAttempt`,
`testUnboundReservationsCannotBeChainedByAnotherCaller`,
`testBindAndVoidBoundariesAtOneHour`,
`testAuthenticatedFailureKeepsGiftsReservedForARetry` in
`test/v3/TreeV3Settlement.t.sol`; the factory and launch wallet are refused in
`testFactoryLaunchLeavesAClosedUnconfiguredSaleOwnedByTheRecipient`; the
invariant handler tries a non-owner start on every `start` call.

### 2. `setJudgingTerms` accepts at most 16 definitions

Files: `src/ImdChristmasTreeV3.sol` (new constant `MAX_DEFINITIONS = 16`, used
in place of the literal 32), `judging/protocol/terms.mjs` (the off-chain
encoder's matching limit).
Reason: audit finding 57e68e52 (low), reproduced.

With the old limit of 32, full-size terms needed 16,881,639 execution gas at
25 entries and 21,043,113 at 32, above the 16,777,216-gas transaction cap on
Ethereum mainnet (EIP-7825). The contract accepted terms that could not be
mined on the release chain. With 16 entries the largest accepted terms cost
11,744,996 gas as a whole transaction, 30% under the cap. The landed protocol
terms use 8 entries. The per-entry and question byte limits are unchanged.
`MAX_DEFINITIONS()` is the one addition to the ABI.

Tests: `testLargestAcceptedTermsFitTheMainnetTransactionGasCap` in
`test/v3/TreeV3Sales.t.sol`; `testSettlementWithLargestTermsFitsTheTransactionGasCap`
in `test/v3/TreeV3Settlement.t.sol`; the 17-entry case in the existing
`testTermsServiceLimits`; "Question accepts at most the 16 frozen definitions
the contract accepts" in `judging/protocol/protocol.test.mjs`.

### 3. Existing V3 tests start attempts as the owner

Files: `test/v3/ImdChristmasTreeV3.t.sol`.
Reason: change 1. The suite started and bound attempts from the test contract,
which is no longer allowed. Each `startAttempt()` and `bindGoal()` call is now
pranked as the owner, and the over-limit case in `testTermsServiceLimits` uses
17 entries instead of 33 (change 2). No assertion was removed.
`test/v3/ProtocolVector.t.sol` needed no change: its owner is the test
contract.

### 4. V3 test suites for the released contract

Files: `test/v3/TreeV3Fixture.sol`, `test/v3/TreeV3Sales.t.sol`,
`test/v3/TreeV3Settlement.t.sol`, `test/v3/TreeV3Invariant.t.sol`.
Reason: audit finding 61bcea89 (info), reproduced: the invariant,
claim-callback and wallet-gas suites deploy V1, and V3 had 17 tests. The new
suites add 29 tests on V3: the liability invariant over random call sequences,
a payee that re-enters or refuses during `claim()`, the same-block slot race,
the bind and void boundaries, a settler that is not the starter, terms and
settlement gas against the transaction cap, and the fixtures the brief lists
(seven prices, both splits, referral eligibility, one paid wish per purchase,
exclusive cutoff, frozen terms, pull claims, delays, failure and retry,
tampering, replay, min(10,N) payout with dust, zero wishes). All run on trees
deployed inside the test with a local test signer.

### 5. Launch and mainnet fork rehearsal

File: `test/release/V3LaunchRehearsal.t.sol`.
Reason: the brief's pinned mainnet fork rehearsal, and audit finding e6b9721d.
Four local tests mirror the launch's protected floor at this project's compiler
version: CREATE2 deployment of the exact init code by a factory probe, the
runtime size and opcode scan, and that neither the factory nor the sending
wallet holds a role. Three fork tests repeat the constructor and closed-sale
checks on Ethereum mainnet block 26598605 and are skipped unless
`IMD_MAINNET_FORK_RPC_URL` is set.

### 6. ABI and documents

Files: `docs/abi/ImdChristmasTreeV3.json` (regenerated from the build; adds
`MAX_DEFINITIONS()`), `docs/contracts/DESIGN.md` (owner-only attempts, the
16-entry limit, pointer to the release report), `docs/contracts/RELEASE.md`
(new: review, bytecode identity, test outcomes, fork block, recipient and
predecessor checks, limitations, pending deployment record), `README.md`
(layout, V3 launch section, constants, steps after launch).

## Audit findings left without a source change

- **e6b9721d, compiler pin (low).** Reproduces as stated: copying
  `Contracts.protected.t.sol` into this tree stops the build with "No compiler
  version exists that matches the version requirement: =0.8.26". The pin is in
  `foundry.toml`, which is protected, and changing it would change the
  bytecode. The floor takes creation code from its environment, so it compiles
  in its own project. Its checks are mirrored here (change 5). Nothing else was
  changed for it.
- **e330d3ca, recipient check (info).** The check could not be made by the
  auditor because `$owner` was not visible to them. It is given for this
  launch: `0x48e4e74fe1d0c14404ceb57b9fec5b21329c6ec9`, the same address
  `DESIGN.md` records. No constructor guard was added: the brief keeps the
  constructor's single argument as it is, and the comparison belongs on the
  manifest before broadcast and on `owner()` and `feeBeneficiary()` after it.

## Not done here

- No deployment, broadcast or verification. The transaction, address, block
  and block-pinned reads are pending in the release report.
- No judging terms, signer or sale opening. Those are the owner's steps after
  launch, and Swarm activation stays pending until then.
- Slither and Mythril were not run: neither is installed on this machine.
