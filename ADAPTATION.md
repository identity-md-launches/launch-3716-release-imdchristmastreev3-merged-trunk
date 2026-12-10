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
- Runtime 19,486 bytes and init code 19,738 bytes with its argument, inside
  EIP-170 and EIP-3860 (19,090 and 19,342 before changes 7 and 8).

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
has no function that moves the pool either way: only a result signed by the
frozen signer does, which protects buyers only while that signer is
independent of the owner (see the release report's limitations).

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
11,750,262 gas as a whole transaction (measured on the current build), 30% under the cap. The landed protocol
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
(Unchanged in the second round; run again on the new build.)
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

## Changes of the second review round

An independent review of the accepted work reported nine findings. Each was
reproduced before it was acted on. Changes 7 and 8 alter the bytecode: the
runtime code hash for the recorded recipient is now
`0xca2246b2ae1aadab03e2e90a4011d54cafa0d1c41648cfe2bf8a42cbfdd2b6f5`. The ABI is
unchanged.

### 7. An attestation needs more than half of its panel in agreement

File: `src/ImdChristmasTreeV3.sol`, `settle()` and `setJudgingTerms()`.
Reason: review finding 73b782b7 (medium), reproduced with the supplied proof,
which failed on the earlier build and passes now.

An attestation's `panelSize` and `quorum` are the request's, not part of the
signed question, and anyone can buy a request for this contract. The frozen
terms were three independent minimums, so under 50/50/50 terms a 100-seat
panel in which 50 seats agreed settled the whole gift pool, and the same
numbers on an all-ff failure voided the owner's bound attempt, from any wallet.

`settle()` now also reverts `InvalidAttestation()` when
`2 * agreed <= panelSize`. 50 of 50, 50 of 99 and 51 of 100 are accepted; 50
of 100 is not. `setJudgingTerms()` refuses terms that are not themselves a
majority (`2 * agreed <= panel`, which within the existing limits is only
panel 100 with agreed 50), so the frozen numbers never describe a result the
contract would refuse.

**This is a scope decision for the requester to confirm.** `DESIGN.md` stated
only the three minimums; it now states the majority rule. The alternative was
to freeze an agreed-to-panel ratio. It was not taken because 50/50/50 terms
would then demand unanimity from every panel, which is the fragility finding
de3fc3f3 describes. The trusted party is unchanged.

Tests: `testHalfOfTheAttestedPanelNeitherSettlesNorVoids` and
`testFuzzOnlyAMajorityOfTheAttestedPanelAboveTheFrozenFloorsSettles` in
`test/v3/TreeV3Settlement.t.sol`; `testTermsMustFreezeAStrictMajorityOfThePanel`
and `testFuzzTermsAcceptOnlyAMajorityWithinTheLimits` in
`test/v3/TreeV3Sales.t.sol`. Two existing tests set 100/50/50 terms as a valid
case (`testTermsServiceLimits`, and the gas test's `_fullTerms`); they now use
100/51/51, and `testTermsServiceLimits` asserts that 100/50/50 is refused.

### 8. Terms refuse an upper-case address or 32-byte hex value

Files: `src/v3/CanonicalText.sol` (`safe`, new private `upperHexWord`),
`judging/protocol/terms.mjs` (`safeText`).
Reason: review finding 47995710 (low), reproduced: `setJudgingTerms` accepted
the definition value `0x5598AA9146215BC13EB26F2C692AD1461FD32982`.

The oracle service's documentation says its intake lowercases a value that is
exactly an address or a 32-byte hex string before it hashes the question
document. The contract writes frozen text byte for byte, so such a value with
an upper-case digit would freeze terms whose question hash no attestation
could match, with no exit once sales open. A question, key or value that is
exactly `0x` and 40 or 64 hex digits with an upper-case digit is now refused
with `InvalidConfiguration()`, in the contract and in the encoder. Lower-case
values, and addresses inside longer text, are accepted as before. The landed
terms are not affected. The rule comes from the documentation; it was not
exercised with a live quote.

Tests: `testUpperCaseAddressOrHashTextIsRefusedBeforeItCanFreeze` in
`test/v3/TreeV3Sales.t.sol`; "Question refuses an address or 32-byte hex value
the oracle intake would lowercase" in `judging/protocol/protocol.test.mjs`.

### 9. The oracle request asks for a panel larger than its quorum

File: `judging/protocol/terms.mjs` (`ORACLE_PANEL`, `MAX_PANEL_SIZE`,
`oracleRequest`). No contract change, and `PANEL_TERMS` stays 50/50/50.
Reason: review finding de3fc3f3 (low), reproduced: the request was 50 seats
with a quorum of 50, which the service signs only if every seat answers
identically, and a bound attempt has no exit without a signature.

`oracleRequest` now asks by default for `ORACLE_PANEL`, 75 seats with a quorum
of 50: the frozen 50 matching seats, two thirds of the panel. It takes other
values as a third argument and refuses a request whose signed result the
contract could not accept (panel outside 50 to 100, quorum under 50, or a
quorum that is not more than half the panel). 75 is a value chosen here and
listed in the README; a larger panel may be quoted a higher fee, which the
owner approves at the quote as before.

Tests: "Oracle request asks for a panel larger than its quorum and only for
results the contract accepts" in `judging/protocol/protocol.test.mjs`.

### 10. Documents

Files: `docs/judging/PROTOCOL.md` (finding 78d3a5fe: the 14-day void and
settlement deadline described the predecessor; a bound attempt has no
time-only expiry, and the request panel and lower-case rule are described),
`docs/contracts/DESIGN.md` (majority rule, lower-case rule, signer
independence, identical wishes), `docs/contracts/RELEASE.md` (this build's
sizes, hashes, test counts, fork run, predecessor recheck, second-round
findings, limitations), `README.md` (constants and steps after launch).

### Second-round findings without a source change

- **c8228e62, release evidence (low). Not reproducible on this tree.** Here the
  rehearsal reads `IMD_MAINNET_FORK_RPC_URL`, pins block 26598605 with hash
  `0x9d10...bb5f` and has 3 fork tests, as the documents say; the documented
  command ran them (3 passed, 0 skipped). There is no `launch.json` or
  `test/release/REVIEW.md` in this tree. The counts and hashes are restated
  for this build, and the report now says that a run with the fork tests
  skipped is not a rehearsal.
- **6d135d4d, signer independence (info).** A trust assumption of the
  requested design, not a bypass. The sentence is restated with its condition.
- **193d2127, copied wishes (info).** Behaves as designed; changing the frozen
  ranking is the requester's decision. Recorded as an accepted limitation.
- **4a96b192, V1 judge can become owner (info).** Reproduces by reading the
  source. V1 is not deployed by this launch and is kept unchanged as the
  legacy reference. Recorded as a limitation.
- **ec6805b1, protected suite pragma (info).** Same condition as e6b9721d
  below. It cannot be changed here and stays a gate for the launch service.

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
