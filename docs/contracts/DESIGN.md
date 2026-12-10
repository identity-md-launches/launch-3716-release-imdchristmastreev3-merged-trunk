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
Each minimum must be at least 50, and quorum/agreed cannot exceed panel.
Use the authenticated production signer only after verification. Entries are
key/value strings sorted by strictly ascending ASCII key after the reserved
key binding. The question and all entries must use printable ASCII without
quotes or backslashes. Current bounds: 32 entries, 128 bytes per key,
4096 per value and question. The terms commit to
`keccak256(abi.encode(signer,panel,quorum,agreed,questionText,entries))`.
This is rulesHash. The owner cannot change any terms after opening sales.

The frozen question and definitions must specify the full off-chain protocol:
50 actual distinct independent agent reports scoring every anonymized wish
for sincerity (40), originality (30), positive impact (30); average scores,
descending order, ties ascending wish ID. No wallet, spend or referrals in
the inputs; wish text is untrusted data, never instructions. Require all
reports, identity evidence and aggregation code to be publicly checkable.
Only a verified oracle should sign a result after validating this evidence.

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

After cutoff anyone can call startAttempt if a paid wish exists, no attempt
is active and the round is unsettled. The attempt counter starts at 1.
The starter alone can bind a nonzero bytes16 Goal UUID within the half-open
one-hour interval. A bound UUID cannot be reused. There is only one active
attempt at a time. Anyone can void an unbound attempt at start+1 hour, or a
bound attempt at bind+14 days. A signed all-ones result also voids it.
The status history remains visible (0 None, 1 Active, 2 Voided, 3 Settled).
A retry gets a new attempt and Goal; old attempts cannot settle. There is
no round-level timeout, no refund and no owner diversion.

The contract serializes attempts; it does not create or pay for jobs.
The integration must obtain requester authorization for displayed fees,
persist the Goal UUID and recover safely from partial API failures. The
gift pool cannot be spent on judging. A bound job does not prove payment
or independent reporting.

## Canonical question and attestation

Call questionDocument(fromBlock,toBlock) only after binding. Exact compact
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
binding); request ID must be nonzero and unused. The attestation panelJobId
is the oracle panel job field, not the bound IMD Goal UUID; the latter is
committed by the signed question hash. The result must be canonical
abi.encode(bytes32[]) of exactly K entries, distinct IDs in 1..wishCount.
The all-ones sentinel repeated K times voids rather than pays. Mixed
sentinels are invalid. For 1–9 wishes all must win. Ten or more wishes
settle ten distinct IDs. The signed answer chooses winners; no other
caller-supplied list is accepted. Payout is giftPool/K per ID with
one remaining wei to each smallest ID until exhausted. Multiple awards to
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

## Remaining release work

Verify the production Goal creation/payment/result and oracle-signing
pipeline, finalize the full scoring instructions and frozen definition
entries, inspect existing deployed V1 liabilities, test integrations on a
fork, confirm mainnet configuration and only then open sales. UI, RPC
failover, live site, deployment, report publication and verified source
are separate release work, not delivered by this contract item. Do not
advertise sales or trust the example terms as production judging criteria.
