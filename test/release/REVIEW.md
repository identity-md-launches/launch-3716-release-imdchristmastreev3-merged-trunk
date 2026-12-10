# Independent V3 test review — 2026-12-10

This is the test-only supplement to the accepted trunk. No application source,
configuration, launch manifest, or dependency was changed. No transaction was
signed or broadcast. Swarm activation remains pending.

## Reviewed source and rebuilt artifacts

The reviewed deployable source is revision
`41290b95583fad204e3797a200668be4100d2fd7` (the merged trunk this round). It
differs from the previously reviewed `f0c8f0d` in two checks only: frozen terms and
attestations now require `2 * agreed > panelSize`, and `CanonicalText.safe`
refuses a value that is exactly `0x` and 40 or 64 hex digits with any upper-case
digit. Both were re-reviewed (see "Revision 41290b9" below). Review covered
`src/ImdChristmasTreeV3.sol`, `src/v3/OracleV2.sol`, and
`src/v3/CanonicalText.sol`, including every state-changing entry point,
constructor, custody transition, canonical question encoder and signature check.
V1, tokens, pools and proxies are not part of the deployable application.

| Source | SHA-256 |
| --- | --- |
| `src/ImdChristmasTreeV3.sol` | `3cc05b3c16ecb4b9e3b2ceddee02d91124c06b668fb196c349a36a058ccf7d95` |
| `src/v3/OracleV2.sol` | `1f766dd233ad6d748a4d3350a88628dd5db936a3a52440bdfabb1a6bb8f43293` |
| `src/v3/CanonicalText.sol` | `8742364c4dd6e95ebdf40caaf456d794f2123070d074594196c36a5b25d5442e` |

Rebuilt with the repository's solc 0.8.30, optimizer 200, Cancun target,
metadata hash disabled and CBOR metadata disabled. Both libraries are internal;
creation and runtime link-reference maps are empty.

The [rebuilt ABI](ImdChristmasTreeV3.abi.json) was generated with
`forge inspect ImdChristmasTreeV3 abi --json` and compared structurally against
`docs/abi/ImdChristmasTreeV3.json`: identical. Its file SHA-256 is
`ef66d345a236ec4b5d086e54db069ea302fb78c6175bb7bad98f63cae1a8aacc`.
The ABI has exactly one nonpayable constructor with one `address` argument.

| Artifact | Bytes | Keccak-256 |
| --- | ---: | --- |
| Creation code | 19,706 | `0x0597984cf67248b65e66072ebf0d709eb70dbf8f06974f02a86e73747ebe1d02` |
| Initcode, including the single recipient word | 19,738 | `0x79a2651b147399712504b66024bd6cc6f30b035f80cc7eb2e7819f88cb6b94ec` |
| Runtime with both recipient immutables resolved | 19,486 | `0xca2246b2ae1aadab03e2e90a4011d54cafa0d1c41648cfe2bf8a42cbfdd2b6f5` |

Runtime is 5,090 bytes below EIP-170; complete initcode is 29,414 bytes below
EIP-3860. The ABI is unchanged by revision 41290b9 (rebuilt and compared again). Tests now pin these identities so a different build requires a fresh
review. The protected floor's runtime opcode scan is retained. Constructor
nonce 1, zero balance, and empty application state confirm no child creation or
state import in the rehearsed deployment. The supplied floor itself is pinned
to solc 0.8.26 and refers to infrastructure outside this repository; the existing
0.8.30-compatible factory probe mirrors its CREATE2, size, opcode and role
checks. This is not a claim that the deployment service's own floor was run.

## Review conclusions and properties

No new reproducible contract defect was found in this review. In particular,
there is no assertion accepting a silent failed payment, duplicated winner,
expired bound attempt, unauthenticated failure, or replayed result as correct.

The five supplied invariant-discovery perspectives were applied directly,
without subagents. The properties below are grounded in the assignment and
`docs/contracts/DESIGN.md`; the handler records independent paid inputs,
recipient entitlements, withdrawals, forced ETH, selected IDs and attempt
history. Unexpected call outcomes latch a failure flag checked by the invariant.

| Perspective | Property and source basis | Evidence in this supplement |
| --- | --- | --- |
| Conservation | Paid input equals reserved gifts plus outstanding credit plus ETH withdrawn; forced ETH is never credit. `buy` lines 211–231, `settle` 382–396, `claim` 404–413. | Six-actor accounting model, including fee beneficiary purchases/referrals and a refusing contract payee. |
| Rounding / round trips | All gifts become pull credit exactly once; smallest winning IDs receive the remainder; retrying a claim never duplicates payment. `settle` 369–395; `claim` 404–413. | Independent payout model counts smaller selected IDs, rather than copying insertion sort; verifies recipient ETH deltas and full drain. Existing short-round/dust tests remain. |
| State transitions | Only documented attempt transitions occur; opening is irreversible; terms and snapshot stay frozen; counters, wishes, ornaments and ownership agree. Lines 133–179, 225–236, 246–282, 340–396. | Model tracks attempt status, starter, start/bind time, Goal and consumed request; checks every record after each random call. |
| Adversarial behavior | Non-owner reservation, tampering, replay, failed sends and callbacks cannot consume gifts or another account's credit. Lines 246–275, 343–365, 404–413. | Random invalid calls plus signed malformed answers, duplicate-position fuzzing, callback rejection and the supplied wallet-gas helper. |
| Protocol-specific behavior | This is a signed wish contest, not a vault or token: exactly min(10,N) distinct paid IDs win, repeat buyers may win repeatedly, and only authenticated all-ff results release bound attempts without releasing gifts. Lines 198–239, 359–396. | Existing zero/short/full-round tests, the new invariant, and explicit delayed failure/renewal/replay/retry tests. |

The model seeds twelve purchases, then explores purchases, claims, receiver
refusal, forced ETH, time, attempt management, signed successes/failures,
malformed results, replay, and unauthorized/frozen configuration. Each generated
sequence is finally settled and every account claims; only forced ETH may remain.
A deterministic handler-reachability test also executes refusal, a year-long
bound delay, authenticated failure, replay, invalid verdicts, retry and full drain.

The ten new adversarial tests cover 4,000 fuzz cases across duplicate positions,
invalid IDs/sentinels, wrong prices and overflowing pagination inputs. Additional
cases check UTF-8 byte length, canonical answer headers/lengths, stricter frozen
panel minima, overlapping owner/referrer/winner credits, and expired terminal
failure renewal without request reuse. Rejected authentic results must leave
balances, reserve, snapshot, attempt, winners and request-consumption state intact.

The six new wallet-gas tests cover fee, referral and winner claims to ordinary
accounts and storage-writing wallets, a receiver requiring at least 200,000 gas,
refusal/retry, and all eight mutating entry points during the owner's callback.
`test/properties/WalletGas.sol` was compared against the supplied helper: identical.
`assertSameAtWalletGas` checks return data and events at the minimum successful
gas limit; separate checks verify actual ETH delivery, remaining credit and reserve.
Only `claim()` makes an external value call in V3. It reverts on failed delivery.

## Revision 41290b9

The two changed checks were read against `docs/contracts/DESIGN.md` and
`docs/judging/PROTOCOL.md`. No defect was found:

- Majority rule. `setJudgingTerms` refuses frozen minima with `2 * agreed <= panel`,
  and `settle` refuses any attestation with `2 * agreed <= panelSize`, verdict or
  all-ff failure alike. Frozen minima satisfying the rule can always be met (an
  attestation equal to the minima passes), so valid terms never lock a bound
  attempt. Two disagreeing answers from one panel can no longer both qualify.
- Hex-case refusal. Applied to the question, every key and every value. Only a
  whole value of exactly `0x` + 40/64 hex digits with an upper-case digit is
  refused; a `0X` prefix, a non-hex character, other lengths, or a value inside
  longer text is accepted unchanged. Wish text never enters the question
  document (only `snapshotHash()`), so buyers cannot make settlement unmatchable
  this way.

New tests in `test/v3/TreeV3Adversarial.t.sol`:
`testFuzzHexCaseRefusalMatchesTheIntakeRewrite` (1,000 runs) compares the refusal
with an independent model of the intake's rewrite ("refused exactly when lowercasing
would change the value"), over lengths 39/40/41/63/64/65, both fields, and the
characters on either side of each hex range. `testOnlyOneOfTwoConflictingHalfPanelAnswersCanEverCount`
shows 50-of-100 verdict and failure are both rejected with all state untouched, the
51-of-100 failure voids and consumes only its own request, and the verdict cannot be
revived afterwards. The pinned bytecode identities in `V3LaunchRehearsal.t.sol` were
updated to the rebuilt values above; nothing else in that file changed.

## Mainnet rehearsal and recipient

| Field | Observed / checked value |
| --- | --- |
| Chain | Ethereum mainnet, 1 |
| Fork block | 26598662 |
| Fork block hash | `0xf806ec21fb04e1a1b6009f35432d1ad76ad7738ffbe236f5cb6a0cf6d247333a` |
| Timestamp | 1796892035 — 2026-12-10 08:40:35 UTC |
| Intended recipient from `docs/contracts/DESIGN.md` | `0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9` |
| Recipient nonce / balance at that block | 1570 / 37,907,197,698,667,767 wei |
| Recipient code at that block | `0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b` |

`V3MainnetForkRehearsalTest` reads only `MAINNET_RPC_URL` through
`vm.envOr`, forks exactly that block, and skips only when the variable is empty.
It verifies chain, number and timestamp, and compares the headers returned by
pinned block number and pinned hash. It never rolls the fork to another block.
All four fork tests reached the chain and passed.

The factory-style rehearsal creates one V3 instance with zero value, precisely
`creationCode || abi.encode(recipient)`, and no initialization/follow-up call.
Reads immediately after construction establish:

| Read | Rehearsal result |
| --- | --- |
| `owner()`, `feeBeneficiary()` | Both the intended recipient, neither probe factory nor launch wallet |
| `salesOpened()`, `salesOpen()` | Both false |
| `oracleSigner()` | Unset (zero address) |
| Panel minima, `rulesHash()`, question, definitions | All unset/empty |
| `wishCount()`, `ornamentCount()`, attempts, winners | All zero/empty |
| `giftPool()`, `totalGiftContributed()`, `totalClaimable()`, ETH balance | All zero |

Direct low-level buys at each of the seven exact prices return `NotOpen()`;
all buyer ETH remains intact. The recipient's EIP-7702 delegation can receive a
fee claim on a separate throwaway V3 fixture under Prague execution rules.
Every judging/payment test uses an isolated test deployment and local fixture
signer. No live round or production judging terms were changed.

The fixture's constructor argument matches the design recipient. This test
assignment has no signed launch manifest or deployment transaction to inspect:
comparison of the actual resolved `$owner` and actual initcode against this
recipient/build remains a required broadcast gate. A probe address is not a
confirmed deployment address.

## Attributable predecessor and liabilities

The only attributable predecessor named by the repository is Sepolia V1 at
`0xFb0c33907d902e7cc49fad5ce36b2eBC95072D6f`. Its mainnet address has no code
and zero balance at block 26598662, verified by the fork test. This does not
claim an exhaustive search of every address or every chain.

A separate read-only Sepolia RPC recheck used finalized block **12307905**,
hash `0x70d89703f17d25d93494f6f278ff722e1b9e8340ba11bb9e6f3377d900a46c58`,
timestamp 1796892372 (2026-12-10 08:46:12 UTC). Every account read was pinned
to that block. [Recorded results](predecessor-evidence.json) establish:

- Runtime is 12,515 bytes, hash
  `0xd9b4cb446c250276298d950e342e7cf2d8b3cc9672eb79dc2ca62ca719d4cd85`.
- Owner and fee beneficiary are the same recorded recipient; pending owner and
  judge are unset; `launched` is false and deadline/outcome are zero.
- ETH balance, wish count, ornament count, treasury, total claimable and the
  owner's individual claim are zero. No balances or claims are imported into V3.

The seven inherited Sepolia lifecycle fork tests were not activated in this
assignment; the read-only recheck above is independent of those tests.

## Test outcomes and reproduction

Revision 41290b9 results (required fuzz seed): complete `forge test` with
`MAINNET_RPC_URL` and `IMD_SEPOLIA_FORK_RPC_URL` empty: **149 passed, 0 failed,
11 skipped; 160 total** (skips: 7 Sepolia lifecycle, 4 pinned mainnet). The
accounting invariant again ran 128 runs / 16,384 calls with 0 handler reverts.
This machine's shell cannot reach the mainnet relay, so the four mainnet fork
tests at block 26598662 were not executed in this round from here; the
configured result below is from the previous round's source and is to be
re-established by the local check and verifier with the updated runtime hash.
The tables below are the earlier round's record and are kept for history.

All fuzz/invariant runs used
`FOUNDRY_FUZZ_SEED=0x8f27377fd2a2ddc4b8e708289f2874ab68f47d9a508a5d4cf282704b11deee59`.
No dependency was installed. Existing forge-std consists of ordinary tracked files.
Build artifacts and logs were directed to `test/scratch/`, which is not delivered.

| Check | Final result |
| --- | --- |
| `forge build --sizes` | Passed; V3 sizes and bytecode identities as recorded above |
| Complete `forge test`, `MAINNET_RPC_URL` supplied | **146 passed, 0 failed, 7 skipped; 153 total** |
| Complete `forge test`, fork variables empty | **142 passed, 0 failed, 11 skipped; 153 total** |
| Pinned mainnet suite within the complete run | **4 passed, 0 failed, 0 skipped**, block 26598662 |
| New accounting invariant | **128 runs, 16,384 calls, 0 handler reverts**, plus successful settlement/drain after each sequence |
| New adversarial suite | **10 passed**, including four fuzz tests at 1,000 runs each |
| New V3 wallet-gas suite | **6 passed** |
| Deterministic accounting-handler reachability test | **Passed** |

The seven skips with mainnet configured are exactly the inherited Sepolia
lifecycle tests; that environment variable is absent. With both variables empty,
the additional four skips are the pinned mainnet tests. Existing offline V1 and
V3 tests were retained. Relative to the initial 133-test suite, this supplement
adds twenty tests, including the new invariant and one additional mainnet check.

```sh
FOUNDRY_OUT=test/scratch/out FOUNDRY_CACHE_PATH=test/scratch/cache forge build --sizes
FOUNDRY_OUT=test/scratch/out FOUNDRY_CACHE_PATH=test/scratch/cache \
FOUNDRY_FUZZ_SEED=0x8f27377fd2a2ddc4b8e708289f2874ab68f47d9a508a5d4cf282704b11deee59 \
forge test
```

Supply `MAINNET_RPC_URL` externally to run the four mainnet tests. To exercise
the offline path, run the same suite with `MAINNET_RPC_URL` and
`IMD_SEPOLIA_FORK_RPC_URL` empty in that process. No test calls `vm.setEnv`.

## Revalidation after the archive-relay check failure

The returned check reported that 7 of 27 RPC calls failed with
`chain 1 endpoint: archive relay busy` at block 26598662. That diagnostic
identified an unavailable archive read, not a failing Solidity assertion.
The existing tests at revision
`5354de2eaec402e54d9f6870eb9ebfe3f688b6a5` were rerun unchanged through
`MAINNET_RPC_URL`, with storage caching disabled for these commands using
`FOUNDRY_NO_STORAGE_CACHING=true`. No alternate endpoint, block, retry loop,
mocked chain state, or additional skip condition was introduced.

| Revalidation | Result |
| --- | --- |
| `forge test --match-contract V3MainnetForkRehearsalTest -vv` | 4 passed, 0 failed, 0 skipped |
| `forge build --sizes` | Passed; reviewed sizes and bytecode hashes unchanged |
| Complete `forge test`, mainnet configured, required fuzz seed | 146 passed, 0 failed, 7 skipped |
| Complete `forge test`, fork variables empty, required fuzz seed | 142 passed, 0 failed, 11 skipped |
| Rebuilt ABI compared with both delivered and documented ABI | Identical; one nonpayable constructor taking one address |
| Supplied wallet-gas helper compared with the delivered helper | Identical |

Both configured runs executed all four mainnet tests at block 26598662 and
the hash recorded above. The recipient nonce, balance and delegation code
also matched the recorded values. The complete configured run again exercised
128 accounting-invariant sequences and 16,384 handler calls with zero handler
reverts. The skip counts remain exactly the unconfigured fork suites described
above. The rerun output contained no RPC error; these are local execution
results, not an independent attestation of the relay's availability check.

Only this review record changed during revalidation. Application source,
assertions, ABI, dependency files and configuration were preserved. A further
archive-provider failure must still fail the required check rather than become
a skipped or simulated fork. No broadcast occurred; Swarm activation remains
pending.

## Limitations and deployment status

This is independent source review plus executable local/fork evidence, not a
formal proof or a production oracle/panel audit. Slither and Mythril were not run.
The trusted signer authenticates panel membership, reports, evidence and block
hashes; the contract cannot establish fifty independent agents by itself. The
owner must start/bind an attempt, and loss of owner/signer service can reserve gifts
indefinitely. Those are documented trust/liveness constraints, not behaviors
we assert to be a successful payout. Swarm admission, payment recovery, report
verification, terminal evidence and signer continuity remain unverified here.
Sales and judging terms stay unset in the deployment rehearsal.

No mainnet deployment is confirmed by this assignment. Transaction hash, deployed
address, deployment block/hash, explorer verification and post-deployment pinned
reads therefore remain pending; none is fabricated from the fork rehearsal.
Before any broadcast, the deployment operator must check the actual resolved
recipient, exact reviewed initcode, zero value, and absence of follow-up calls.
After confirmation, record the transaction/address/block/hash, runtime code hash,
verification link and deployment-block reads of `owner`, `feeBeneficiary`,
`salesOpened`, `salesOpen`, `oracleSigner`, `wishCount`, `giftPool` and
`totalClaimable`. Swarm activation remains pending.
