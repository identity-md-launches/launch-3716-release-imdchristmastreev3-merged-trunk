# IMD Christmas Tree V3 contract

## Release status

This is an undeployed contract and ABI, not a mainnet deployment or an endorsement
of the external judging service. The constructor accepts the owner; for the
intended Ethereum mainnet release use
`0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9`. The owner is immutable,
and receives both founder and operations fees. There is no migration of V1
assets or liabilities. Deploying V3 does not close or alter V1.

**Do not open sales until the complete Swarm-to-oracle pipeline has been
verified.** The retrieved oracle fixture establishes the EIP-712 signing format
for one historical uint256 attestation; it does not establish the service's
ability to create and pay for a Goal, run 50 distinct independent agents, verify
their reports, or sign a bytes32[] result for this contract. No actual judging
oracle signer is configured by the constructor. Do not treat a local test
signer or fixture verifying contract as a production setting.

## Purchase and accounting

The canonical buy signature is
`buy(uint16,uint8,uint24,string,address)` (slot, kind, color, wish, referrer).
This preserves V1's existing ordering, since V1 already included the wish.
Slots are 0 through 9999, unique per tree; kinds 1 through 7 cost exactly
0.001, 0.002, 0.003, 0.005, 0.008, 0.012 and 0.02 ETH respectively.
The cutoff is 1798761600 (2027-01-01 00:00:00 UTC), exclusive for purchases.
No free entry exists. Every purchase requires 1–280 bytes of text (not Unicode
characters) and creates a distinct 1-based wish ID, even for repeat buyers.
A referrer must already own an ornament and must not equal the buyer or zero.
There is no persistent referrer requirement beyond V1's direct-referral rule.

With an eligible referrer, 25% is credited to the referrer; otherwise that
portion remains in gifts. 10% founder and 5% operations are separately rounded
down and credited to their common beneficiary. The residual is gifts (60% or
85%, including any rounding dust). Credits are pull balances. Claims clear
credit before sending and revert atomically on failure. In ordinary operation,
contract balance equals giftPool + totalClaimable; forced ETH is not included
in either liability and cannot be withdrawn. There is no receive, fallback,
refund, sweep, proxy, ownership transfer or pause.

`OrnamentBought` retains V1's event fields; `WishSubmitted` is emitted exactly
once for each purchase. `ornaments(slot)` includes wishId;
`wishById(id)` returns id, author, slot, wish; `wishesPage(start,count)`
and `ornamentsPage(start,count)` use zero-based offsets. No free-entry event
or per-wallet entry flag should be used by indexers. `salesOpen()` reflects
both launch and time; `salesOpened()` is the irreversible launch flag.

## Frozen judging terms

Owner calls `setJudgingTerms(signer,panel,quorum,agreed,questionText,entries)`
before `openSales()`. The signer must be nonzero and distinct from owner.
Terms require `50 <= quorum <= agreed <= panel <= 100` and
`2 * agreed > panel`. An attestation must meet each frozen minimum and satisfy
`quorum <= agreed <= panelSize <= 100` and `2 * agreed > panelSize`: more than
half of the attested panel gave the signed answer, whether it is a verdict or
the all-ff failure. An attestation's panel size and quorum are the request's,
and a request for this contract can be bought by anyone, so the three minimums
alone let 50 of 100 seats settle the pool or void the owner's attempt under
50/50/50 terms. With the majority rule 50 of 50, 50 of 99 and 51 of 100 are
accepted and 50 of 100 is not, and two different answers can never both
qualify for one panel.
Use the authenticated production signer only after verification. Entries are
key/value strings sorted by strictly ascending ASCII key after the reserved
key binding. The question and all entries must use printable ASCII without
quotes or backslashes. A question, key or value that is exactly `0x` followed
by 40 or 64 hex digits is refused if any digit is upper-case: the oracle
intake lowercases such a value before it hashes the question document, so a
checksummed address or upper-case hash frozen as written could never match an
attestation. Write addresses and hashes in lower case; inside a longer sentence
they are plain text and are not changed. The question takes 1–2,000 bytes, each key 1–64
bytes and each value 1–512 bytes. Up to 16 frozen entries
(`MAX_DEFINITIONS`) can accompany the generated binding. A full-size set of
16 entries with a 2,000-byte question costs about 11.8M gas as one
transaction, inside the 16,777,216-gas transaction cap of Ethereum mainnet
(EIP-7825); the earlier limit of 32 accepted sets that could not be mined. The terms commit to
`keccak256(abi.encode(signer,panel,quorum,agreed,questionText,entries))`.
This is rulesHash. The owner cannot change any terms after opening sales.

The frozen question and definitions must specify the full off-chain protocol:
50 actual distinct independent agent reports scoring every anonymized wish
for sincerity (40), originality (30), positive impact (30); average scores,
descending order, ties ascending wish ID. No wallet, spend or referrals in
the inputs; wish text is untrusted data, never instructions. Require all
reports, identity evidence and aggregation code to be publicly checkable.
Use the landed [protocol terms](../../judging/protocol/terms.mjs). They call for
exactly K all-ff words only when authenticated, irreversible terminal evidence
rules out a valid verdict. For incomplete evidence, service errors, pending
work or an expired signature, the oracle must abstain and allow recovery.
Its signature authenticates the result after checking the evidence.

## Snapshot and attempts

From finalized blocks before cutoff, reconstruct all paid wishes in ID order.
For each purchase compute
`wishesHash = keccak256(abi.encode(previousHash,id,buyer,slot,keccak256(bytes(wish))))`
where previousHash starts at zero and the Solidity types are bytes32, uint256,
address, uint16, bytes32. Then the snapshotHash is
`keccak256(abi.encode(chainId,contract,uint256(1),wishCount,wishesHash,totalGiftContributed))`.
It cannot change after cutoff; fee claims do not affect it and settlement
leaves the historical totalGiftContributed unchanged. Off-chain software must
verify finality, block timestamps, full wish count and the computed hash
against contract state. The EVM does not provide a general historical
finality or timestamp oracle.

After cutoff only the immutable owner can call startAttempt, and only if a
paid wish exists, no attempt is active and the round is unsettled. Any other
caller reverts with `Unauthorized()`. The owner commissions and pays for the
judging Goal; a wallet with no standing can neither reserve the single attempt
nor chain abandoned reservations. The attempt counter starts at 1.
The starter alone can bind a nonzero bytes16 Goal UUID within the half-open
one-hour interval. A bound UUID cannot be reused. There is only one active
attempt at a time. Anyone can call `voidExpiredAttempt()` at or after
start+1 hour if the attempt has no bound Goal. Only a valid signed all-ff
result voids a bound attempt. The status history remains visible (0 None,
1 Active, 2 Voided, 3 Settled). A Voided record with a nonzero Goal UUID
identifies signed terminal failure. A retry gets a new attempt and Goal.
All gift funds remain reserved until valid settlement. The
`attemptRequestIds(attempt)` getter records the consumed oracle request for
a signed terminal failure or settlement. An active or abandoned unbound
attempt has a zero request ID. The existing `attempts(attempt)` tuple and
lifecycle events retain their ABI.

The ABI drops `ATTEMPT_WINDOW()` and adds `MAX_PANEL_SIZE()`. The launch
adaptation adds `MAX_DEFINITIONS()`; `startAttempt()` keeps its signature. The former
14-day elapsed-time checks in both settlement and voiding are removed.
The one-hour binding window and individual signature validity still apply.

The contract serializes attempts; it does not create or pay for jobs.
The integration must obtain requester authorization for displayed fees,
persist the Goal UUID and recover safely from partial API failures. The
gift pool cannot be spent on judging. A bound job does not prove payment
or independent reporting.

## Canonical question and attestation

Call questionDocument(fromBlock,toBlock) only after binding. A reversed
window reverts with `InvalidAttestation()`, matching the protocol encoder's
validation. Exact compact
JSON has sorted top-level keys answerType, chainId, definitions, evidence,
head, question, v, window. Definitions is an object with binding first then
the frozen key/value entries. The binding is a lowercase semicolon-delimited
field sequence as in the example below. Hex fields include 0x; decimal
fields have no leading zeroes. No whitespace is inserted except in frozen
string values. head is min(10,wishCount); window keys are fromBlock,toBlock.
Hash the UTF-8 bytes with Ethereum Keccak-256 (not standardized SHA3-256).
The verifier requires a non-reversed historical block window; the oracle
and integration must validate the actual block hash and finalized snapshot.

EIP-712 domain: name IdentityMD Oracle, version 2, chainId current chain,
verifyingContract this V3. The exact struct is:

```
OracleAttestation(bytes32 requestId,uint256 chainId,bytes32 questionHash,uint8 answerType,bytes answer,uint256 figure,uint64 fromBlock,uint64 toBlock,bytes32 blockHash,bytes32 panelJobId,uint16 panelSize,uint16 quorum,uint16 agreed,uint64 issuedAt,uint64 expiresAt)
```

The dynamic answer is hashed for typed-data encoding. The signature is
65-byte r||s||v with low s and v 27 or 28. The included historical fixture
from https://api.imd.fun/oracle/requests/791e367c-7457-44c9-b35e-7b03b5287766/attestation
uses answerType uint256, which recovers its stated signer when encoded as
enum value 3. V3 settlement requires enum 5 (bytes32[]) as specified in the
assignment. The old fixture cannot itself settle V3 (different domain,
question and answer type). A successful signer recovery is not independent
proof of 50 human or agent identities; this is a trusted oracle boundary.

For settlement, pass the typed tuple and signature to settle. The
attestation must match the frozen signer, the exact active attempt question
hash, chain, answer type, minimums, and time window (issued no earlier than
binding). A delayed verdict remains eligible with a currently valid
signature for the same bound Goal. An expired signature leaves the job and
request unconsumed, so the oracle may reattest to the same question and
verdict. Both successful payout and signed terminal failure consume the
request ID, which must be nonzero and previously unused. The attestation panelJobId
is the oracle panel job field, not the bound IMD Goal UUID; the latter is
committed by the signed question hash. The result must be canonical
abi.encode(bytes32[]) of exactly K entries, distinct IDs in 1..wishCount.
The all-ones sentinel repeated K times voids rather than pays. Mixed
sentinels are invalid. For 1–9 wishes all must win. Ten or more wishes
settle ten distinct IDs. The signed answer chooses winners; no other
caller-supplied list is accepted. Payout is giftPool/K per ID with
one remaining wei to each smallest ID until exhausted. Stored winner IDs
and the settlement event use ascending ID order. The signed answer retains
the panel's ranking. Multiple awards to
one wallet accumulate. Successful settlement consumes the request, closes
the round and shifts the complete gift pool to pull credits.

## Worked local question vector

Generated by testWorkedQuestion (chain 1, local contract, one synthetic
purchase, attempt 1, synthetic goal and block window; not deployment data):

```json
{"answerType":"bytes32[]","chainId":1,"definitions":{"binding":"contract=0x5615deb798bb3e4dfa0139dfa1b3d433cc23b72f;chain=1;round=1;attempt=1;start=1798761600;bind=1798761600;goal=0x00000000000000000000000000000001;snapshot=0xd0a8b01a6f625faa3b3c0ad78a9008be033c2e0629ee85a2e57335802cc8ef90;rules=0x36053b84f2481524853d62677676feaff3672e549b5587ae0e27d2a4d530be35;wishes=1;k=1","rules":"Score sincerity 40 originality 30 positive impact 30."},"evidence":"panel","head":1,"question":"Return winning wish IDs.","v":1,"window":{"fromBlock":90,"toBlock":99}}
```

Keccak-256 (no trailing newline):
`0x2d767944401ede269cf1418e3a7d3187cd59408ec78346f247aec47af19e60ea`.

## Local protocol cross-check

`ProtocolVector.t.sol` runs the landed synthetic vector at its specified
chain and consumer address. It checks the frozen rules, rolling wishes and
snapshot hashes, and Ethereum Keccak-256 of the canonical question:
`0x18bab31d078f9f9db09c0c33490e55dd9ba4dcbd4c78fb725e9ffc06a7aac5ef`.
The Node protocol vector also checks the two compact report scores
(40,30,30) and (1,2,3) as big-endian words `a3de0443`, padded base64
`o94EQw==`. Solidity verifies the signed answer. Compact reports and
judge identities are verified by the off-chain path.

## Remaining release work

Verify production Goal admission, payment recovery, authenticated terminal
evidence, 50 independent reports, and a matching oracle that signs both
verdicts and terminal failures. The owner, as the only starter, can bind an
arbitrary unused nonzero Goal ID, so a Goal the owner misbinds can block the
round until the service authenticates failure. Starting an attempt needs the
owner's key: if the owner never starts one, the gift pool stays reserved. Reattestation and terminal-failure signing for bound
jobs are release blockers until demonstrated. The signer is frozen when
sales open. If it becomes unavailable or changes without continuity,
credits for the reserved gift pool can remain blocked indefinitely.
Confirm a supported signer continuity policy before opening sales.

The contract enforces only that the signer is not the owner's address. The
owner chooses the signer, is the only starter, binds the Goal, and can buy
wishes like anyone else, so the gift pool is safe from the owner only while
the signer's key is independent of the owner. Publish the signer's provenance
and independence before `openSales()`; this is a gate beside signer continuity.

Wish IDs follow inclusion order and identical text is accepted from any
wallet. The landed ranking breaks equal sums by ascending wish ID, so a
byte-for-byte copy included before the original ranks ahead of it on equal
scores. An on-chain uniqueness check would stop only exact copies. This is an
accepted limitation of the landed definitions; if the owner wants copies
scored differently, the definitions must say so before sales open.

The test signer, historical uint256 fixture, and synthetic protocol vectors
provide local evidence. Production signing, deployment, forks, liability
inspection, mainnet wiring, and UI publication remain release work.

## Verification results

Results for the launch adaptation (owner-only attempts, 16-entry terms limit,
mainnet fork rehearsal, predecessor recheck) are in [RELEASE.md](RELEASE.md).
The table and notes below record the checks made before that adaptation.

| Check | Result |
| --- | --- |
| `forge test --match-path 'test/v3/*.t.sol' --out test/scratch/out --cache-path test/scratch/cache` | 17 passed, 0 failed, 0 skipped |
| `forge test --no-match-path '{test/sepolia/*,test/v3/*}' --out test/scratch/legacy-out --cache-path test/scratch/legacy-cache` | 73 passed, 0 failed, 0 skipped. Sepolia forks excluded. |
| `node --test judging/protocol/*.test.mjs` | 13 passed, 0 failed, 0 skipped |
| `forge build --sizes --out test/scratch/size-out --cache-path test/scratch/size-cache` | 18,972-byte V3 runtime, 5,604 bytes below the EIP-170 limit |

The Forge runs used `FOUNDRY_SOLC` pointing to a preprovisioned Solc 0.8.30
binary inside `test/scratch/`. Without a preinstalled compiler, this
runner's default Solc provisioning returned `Read-only file system (os error 30)`.
The generated ABI differs from the preceding ABI only by the
`attemptRequestIds` getter. The historical attestation endpoint returned
HTTP 200 and its domain, types, message, signature and signer matched
`test/v3/oracle-fixture.json`. The delayed verdict, signature renewal,
signed failure and compact report vectors are local fixtures.

On predecessor commit `7907703f`, running the four new tests
`testFreshVerdictAfterFourteenDays`,
`testExpiredSignatureCanBeRenewedForSameRequestAndJob`,
`testTermsServiceLimits`, and `testRejectsMalformedCanonicalAnswerHeader`
against the predecessor implementation reproduced four failures.
Time-only invalidation succeeded at line 239, delayed settlement rejected
before signature validation at line 283, a panel of 101 was accepted at
lines 121–123, and malformed ABI data reverted without an error at line 295
of `src/ImdChristmasTreeV3.sol` in that commit.
