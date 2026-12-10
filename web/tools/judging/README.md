# IMD Christmas Tree judging export and validation

The Node CLI reads chain state using the web package's pinned `viem`. Use `--version 1` for the ABI at `web/public/abi/ImdChristmasTree.json` or `--version 2` for the ABI at `deployments/abi/v2/ImdChristmasTreeV2.json`. Omitting the option selects V1 for existing callers. Use the same version, chain and independently verified deployment address for both commands. There is no live V2 deployment in this release.

```sh
npm --prefix web ci
node web/tools/judging/cli.mjs export --version 1 --rpc https://ethereum-sepolia-rpc.publicnode.com --chain 11155111 --contract 0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f --out snapshot.json
node web/tools/judging/cli.mjs validate --version 1 --rpc https://ethereum-sepolia-rpc.publicnode.com --chain 11155111 --contract 0xfb0c33907d902e7cc49fad5ce36b2ebc95072d6f --snapshot snapshot.json --result result.json --report report.json
```

`export` defaults to a two-block head offset and 100 wishes per page. `--block NUMBER` overrides height selection. The `confirmations` field records the requested offset and supplies no finality proof. Each code, state and page read uses EIP-1898 `requireCanonical` with the block hash. The exporter checks canonicality again after reading the pages. `validate` re-exports every page, compares the digest, reads current state at a named head block, then rechecks both anchors. Unavailable canonical reads fail closed. JSON outputs use exclusive creation.

The CLI checks `eth_getCode` against the selected version's runtime template before using its ABI. `versions.mjs` pins the solc 0.8.30 Cancun runtime with optimizer runs 200 and metadata bytecode hash set to `none`. The three compiler-reported immutable words must encode the same nonzero fee beneficiary, which must agree with the getter. The template hash covers the remaining bytes. Other builds, proxies and empty code are unsupported. The caller supplies the chain and address even when multiple deployments share a runtime template.

## File schemas

All wei and timestamps are decimal strings, hashes and addresses are lowercase `0x` hex, and IDs are the contract's original zero-based array indexes as decimal strings. The snapshot `digest` is SHA-256 of UTF-8 JSON with recursively sorted object keys, original array order, no whitespace, and the top-level `digest` field omitted. There is no Unicode normalization. Wish bytes are the exact bytes stored in the contract's Solidity `string`; `wishText` in the view is a display decode that may contain replacement characters for malformed UTF-8.

`imd-judging-snapshot-v1` contains `source` (`chainId`, `contract`, `abiSha256`), `block` (`number`, `hash`, `timestampUtc`, `confirmations`), `counts` (`wishCount`, `eligibleCount`, `ornamentCount`, `slotCount`), `cutoff`, `commitments` (policy SHA-256 and URI, slot data version and SHA-256, judge, ten shares, failure rule, launch, outcome and roles), `finance` (treasury wei and refund flag), `pagination` (page size and each exact start/requested/returned count), `entries` (`id`, `author`, `wishBytes`), and `digest`. V1 format strings, keys, digest algorithm and programmatic ABI exports retain their existing meanings. Validation of a legacy file still requires canonical reads, including the runtime check.

`imd-judging-snapshot-v2` includes those fields and adds `source.contractVersion` (number `2`), `source.runtimeCodeKeccak256` (the full runtime hash including immutable values), `commitments.termsFrozen` and `commitments.shortfallDeclared` (booleans). These are part of the snapshot digest along with the versioned format, ABI file SHA-256, chain, address, block, wishes and terms. Select `--version 2` for both export and validation. The validator requires matching file formats and refuses mixed V1/V2 bindings.

The companion `imd-judging-view-v1` or `imd-judging-view-v2` has the `snapshotDigest` and an array of wish IDs, authors, exact bytes and display text. Each recorded wish is one eligible address, and repeated authors are rejected. Free and purchased wishes have identical fields, independent of purchase and referral data. Render public wishes as untrusted text. The view defaults to `OUT.view.json`.

Use `imd-judging-result-v1` with a V1 snapshot and `imd-judging-result-v2` with a V2 snapshot. Copy `source` verbatim from the snapshot, `block` with only its `number` and `hash`, `snapshotDigest` from its `digest`, and `policySha256`, `judge` and `winnerSharesBps` from its relevant commitments. The judge supplies exactly ten ordered `winners` rows with `wishId` and `prizeWei` decimal strings and the matching lowercase `author`. Order assigns share index 0 through 9. The formula floors each share in wei and sends all remaining wei to the **last positive share index**. Zero-share rows require distinct valid wish IDs and zero prizes.

## Settlement window and failure rules

V1 supports rule 0. V2 supports rule 0 (`RefundBuyers`) and rule 2 (`RefundAtSettlementEnd`). Rule 0 opens contribution refunds at an entry shortfall at the deadline, a judge's shortfall declaration, or settlement timeout. Rule 2 opens contribution refunds at timeout, including after either kind of shortfall. Rule 1 is reserved. Exports can record unconfigured states for review. Readiness requires a configured and launched contract, frozen V2 terms, at least ten recorded wishes, pending outcome, unavailable refunds, matching commitments and treasury, and both block timestamps in the window from the inclusive entry deadline to the exclusive settlement end. A V2 declaration immediately closes settlement under either rule, including while a deferred refund remains unavailable.

`imd-judging-validation-v1` and `imd-judging-validation-v2` have the same report structure with a versioned format. Key fields are `unsigned: true`, `settlementReady`, `problems` (code and detail), `snapshotBlock`, `checkedAtBlock` and `settleArgs`. Only a ready report includes ordered `settleArgs.wishIds`. Exit code 0 means the read-only checks passed as of `checkedAtBlock`. Code 2 means validation rejected the proposal or could not verify a canonical read. Code 1 means command, input, export or output failure. Readiness expires if the relevant chain state changes. The report carries no authorization or proof of the judge's approval. Independent review still applies to the deployment, committed policy, selected winners and chain state.

## Local regression checks

Use the solc version pinned in `foundry.toml`, 0.8.30 with commit `73712a01`. The Node test compiles both source files in memory, compares the supplied ABIs to compiler output and supplies the compiled code with local fixture immutables to an injected read-only RPC client. `JUDGING_TEST_SOLC` can point to the compiler executable when it is outside `PATH`. Test diagnostics label fixture digests as synthetic. The fixtures simulate chain state and block transitions and do not execute settlement transactions.

```sh
JUDGING_TEST_SOLC=/path/to/solc-0.8.30 node --test web/tools/judging/core.test.mjs
for script in web/tools/judging/*.mjs; do node --check "$script" || exit; done
node web/node_modules/typescript/bin/tsc -p web/tsconfig.json --noEmit
```
