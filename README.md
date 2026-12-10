# IMD CHRISTMAS TREE

This repository holds the published V1 Solidity contract and web application as the reference for the paid-wish upgrade. See [the legacy baseline](docs/legacy/BASELINE.md) for the behaviour and assets to preserve.

| Path | Contents |
| --- | --- |
| `src/` | V1 contract (legacy reference, deployed by no launch) and `ImdChristmasTreeV3` with its two internal libraries in `src/v3/`, the only contract the Ethereum mainnet launch deploys |
| `test/` | Published V1 contract tests, including the opt-in Sepolia fork suite; V3 suites in `test/v3/` and the launch rehearsal in `test/release/V3LaunchRehearsal.t.sol` |
| `lib/forge-std/` | Vendored Foundry test library and licenses |
| `web/` | Published application, slots, tree models, asset source, scripts and tests |
| `docs/legacy/` | Baseline behaviour and deployment history |
| `docs/contracts/` | V3 design and the mainnet release report |
| `docs/abi/` | ABI of `ImdChristmasTreeV3` as built |
| `ADAPTATION.md` | Each change made for the launch and why |

## Contract checks

Run from the repository root with Foundry.

```sh
forge build
forge test
```

Set `IMD_SEPOLIA_FORK_RPC_URL` to opt into the published Sepolia fork suite.
Set `IMD_MAINNET_FORK_RPC_URL` to an Ethereum mainnet archive endpoint to opt into the pinned mainnet rehearsal of the V3 constructor and closed-sale state. Without them those ten tests are reported as skipped.

## V3 launch

The launch deploys `ImdChristmasTreeV3` alone on Ethereum mainnet (chain 1) with the single constructor argument `$owner`, which becomes both the immutable `owner` and the immutable `feeBeneficiary`. It deploys with zero value and makes no follow-up call, so the sale starts closed and the judging terms unset. There is no token, pool, proxy or import of V1 state. See [the design](docs/contracts/DESIGN.md), [the release report](docs/contracts/RELEASE.md) and [ADAPTATION.md](ADAPTATION.md).

Named constants of the contract:

| Constant | Value | Meaning |
| --- | --- | --- |
| `SLOT_COUNT` | 10,000 | Ornament slots, 0 through 9999 |
| `MAX_WISH_BYTES` | 280 | Longest wish, in bytes |
| `deadline` | 1798761600 | 2027-01-01 00:00:00 UTC, exclusive for purchases |
| `ROUND` | 1 | Round number committed in the snapshot |
| `BIND_WINDOW` | 1 hour | Time the owner has to bind a Goal to a started attempt |
| `MAX_PANEL_SIZE` | 100 | Largest panel an attestation may report. More than half of the attested panel must have agreed (`2 * agreed > panelSize`), on top of the frozen minimums |
| `MAX_DEFINITIONS` | 16 | Most frozen definitions `setJudgingTerms` accepts, chosen in the launch adaptation so the largest accepted terms fit one mainnet transaction |

Named constant of the off-chain protocol encoder (`judging/protocol/terms.mjs`):

| Constant | Value | Meaning |
| --- | --- | --- |
| `ORACLE_PANEL` | `{ panelSize: 75, quorum: 50 }` | The panel `oracleRequest` asks the oracle service for by default: the frozen 50 matching seats out of 75, so a silent or differing seat does not leave a bound attempt without a result. Chosen in the launch adaptation; the owner can pass other values, and a larger panel may be quoted a higher fee |

### After launch

These are the owner's steps and none of them is made by the launch. Swarm activation stays pending until they are done.

1. Read `owner()`, `feeBeneficiary()`, `salesOpened()`, `salesOpen()`, `oracleSigner()`, `wishCount()`, `giftPool()` and `totalClaimable()` at the deployment block and compare them with the release report.
2. Verify the Swarm-to-oracle pipeline and the production signer as the design requires, and publish the signer's provenance and its independence from the owner. Then call `setJudgingTerms` and `openSales` from the owner. Write any address or hash in the terms in lower case. Terms freeze when sales open.
3. After the cutoff the owner calls `startAttempt()` and `bindGoal(goalId)`; anyone may deliver the signed result with `settle`.

## Web checks

Run from `web/`.

```sh
npm ci
npm run build
npm test
```

The published web manifest builder and three test files read `deployments/handoff.json` and `deployments/network.json` from the repository root. Those deployment files are excluded from this source layout. To reproduce the complete V1 web checks, use an isolated copy with those two files from the pinned archive in its sibling `deployments/` directory. The published build writes `web/dist/` and exports a copy to `dist/`.

## Provenance

The published [commit](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/tree/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd) was imported from its [tarball](https://codeload.github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/tar.gz/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd) after verifying SHA-256 `85981c68edfd4cc0bddeaec65bbec097780071c657c84d416b149f6393e575de`. The table records the exact upstream bytes. The local Foundry configuration adds the metadata and execution settings required for this layout.

| Path at the pinned commit | SHA-256 |
| --- | --- |
| [`foundry.toml`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/foundry.toml) | `b45981021b14abf21bae07e0b0201510e8eef9eea55b93870aaa97a232a70cb7` |
| [`lib/forge-std/LICENSE-APACHE`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/LICENSE-APACHE) | `50b6bf8bdb63265ce14953b480b7aaa0271e78f56843b99c184abd3ae5048cd7` |
| [`lib/forge-std/LICENSE-MIT`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/LICENSE-MIT) | `6d185dfe089d4de346d391fc5997fbd4739bad1d6556010413c10f420d704ecc` |
| [`lib/forge-std/src/Base.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/Base.sol) | `29297a56d2b1692d4439545b93ed62890da7e9e1060c03005b43151af7984bf0` |
| [`lib/forge-std/src/Script.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/Script.sol) | `69481d9a1b816761680fe82700233d0ecbb85f81f4e2826841664779cbb6f535` |
| [`lib/forge-std/src/StdAssertions.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdAssertions.sol) | `d4c89eec70d267dec6188461fbc74d3dc8c47e518d176a23417533a232ed9780` |
| [`lib/forge-std/src/StdChains.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdChains.sol) | `09a88ace5bc037f4a805c7ae071abf675ce802c8b36810287cd327b7d035fb81` |
| [`lib/forge-std/src/StdCheats.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdCheats.sol) | `29af42f9d670fd22e9fc3ebe3c2da194471e93e210361c41d3d26ef04e9dca28` |
| [`lib/forge-std/src/StdConstants.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdConstants.sol) | `6c785abd2fb9d42560f867d8e43e729c55f5bda2c06e5ddae27b17e301de4f04` |
| [`lib/forge-std/src/StdError.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdError.sol) | `82ca17e33a03775e95b4612bd604a8732c73b2982a0278d214e06c68a886dc11` |
| [`lib/forge-std/src/StdInvariant.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdInvariant.sol) | `f572e991cfe874844b3b75a540e38e2161c29b5d9ab1635a3c4f1a16c548f987` |
| [`lib/forge-std/src/StdJson.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdJson.sol) | `0211b47e93dbeb6a7de6112470a77137038ed73b79b015847f013e49fcd7511f` |
| [`lib/forge-std/src/StdMath.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdMath.sol) | `f04fc0616741563eb32d66c11af7fdca55a7202221e14282268c7be851fc63ab` |
| [`lib/forge-std/src/StdStorage.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdStorage.sol) | `c6dbb05b29be5bcbfabf06ea46b64fe9fbdb7542681795614ca3dee248214215` |
| [`lib/forge-std/src/StdStyle.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdStyle.sol) | `324c2b0e100e88edbdb75f60f8a4c42f056f8d618ae5f56b1c404df64e8280a7` |
| [`lib/forge-std/src/StdToml.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdToml.sol) | `de3fb35af79a1fd2a2de9bc4ca7866e4102f9d3fbf11f66f3fe82696412d47e2` |
| [`lib/forge-std/src/StdUtils.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/StdUtils.sol) | `c64a4d5023e6d46884734b8cb1b0f424bab26f0ccc920779b58d2f841c4506ae` |
| [`lib/forge-std/src/Test.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/Test.sol) | `b1b48a4dfbd65fed186163326dc8870316679f64a195aa18050f83657d2df39c` |
| [`lib/forge-std/src/Vm.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/Vm.sol) | `9068805b59ac1d0ea03a8fa1f15ae49c094e0c6c852a2500e0dd112f264b2cb1` |
| [`lib/forge-std/src/console.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/console.sol) | `896c5a5a5c235cb11a39876d430e1fc2c621e7950c4637ca58251b84b053f178` |
| [`lib/forge-std/src/console2.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/console2.sol) | `3bbe2e07ec53d8cf9c091667fe10234fcb3e2b45eab2c711002188806f46e779` |
| [`lib/forge-std/src/interfaces/IERC1155.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC1155.sol) | `d44fde880db31958113ed5b490ed30766f7843137947893506e35b161b959000` |
| [`lib/forge-std/src/interfaces/IERC165.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC165.sol) | `9bdab733bba2df028853aef1f5e06871fb4157d15c3c6a670be13f9b614c193b` |
| [`lib/forge-std/src/interfaces/IERC20.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC20.sol) | `283cedb0cf82640370b77b8a42175bc417c69a02d8989ac6d6a99be2157acd4d` |
| [`lib/forge-std/src/interfaces/IERC4626.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC4626.sol) | `6a5115bfcaba28ad7f11d1e3973718683f5bac596f0e567d0a1cd4d3308e98b7` |
| [`lib/forge-std/src/interfaces/IERC6909.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC6909.sol) | `b42d2ff602839f784bbf1012e124c01e11784b5b08bc828fbc6b151d2477f517` |
| [`lib/forge-std/src/interfaces/IERC721.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC721.sol) | `f6383f58bcf3a0f34717ae4ed5866b78201fd646df2e5eb2b7234d2ea2466ae5` |
| [`lib/forge-std/src/interfaces/IERC7540.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC7540.sol) | `c6a7854c86bf3772a996fd70fc11b84930b03f136e98fce6e8cc36534af1d6c1` |
| [`lib/forge-std/src/interfaces/IERC7575.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IERC7575.sol) | `31c45af17a667da7fe1710097cdc1edb6dbae0665f12a361b8632a4be0ead219` |
| [`lib/forge-std/src/interfaces/IMulticall3.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/interfaces/IMulticall3.sol) | `6620d9c5ea2e2291440e1dcce5072f948b7ec4d65075876a0d0ac9267d3342e3` |
| [`lib/forge-std/src/safeconsole.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/lib/forge-std/src/safeconsole.sol) | `ed11aa2efc83fa8e575215a11dd7a9be385cf49dacbc379630168d7334899e46` |
| [`remappings.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/remappings.txt) | `ea084d6e5d1943cf7da06c5e6bcc80538762f5b35d368d942306c3a338222c6c` |
| [`src/ImdChristmasTree.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/src/ImdChristmasTree.sol) | `8f9e853e5efc67e2e39f32dd5eb875c379ed6038dc05a98dfa5387ab739ba27e` |
| [`test/ImdChristmasTree.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/ImdChristmasTree.t.sol) | `e5429dba60447b0298b582008b64b596d38ca0eaf9e2643e0500c50be04ce79f` |
| [`test/adversarial/TreeFailurePaths.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/adversarial/TreeFailurePaths.t.sol) | `b6c5274b045625bc12333b0bfb17161946cc46104987e4fa1373d50b7c57ddef` |
| [`test/adversarial/TreeLifecycleInvariant.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/adversarial/TreeLifecycleInvariant.t.sol) | `0b003714668e1afb70f4626badf5e646cfae6b924dadf7bc11a4fd8efed641bb` |
| [`test/adversarial/TreeWalletGas.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/adversarial/TreeWalletGas.t.sol) | `432e84282a2c0eb9d168fec6e9f75d3d5eb51bd63e839476b5f23da542476ebc` |
| [`test/properties/WalletGas.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/properties/WalletGas.sol) | `8d6f89087c8c958af436b1721852074b4be11a9ed77051ab38b8893e1f688ef2` |
| [`test/release/ClaimCallbacks.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/release/ClaimCallbacks.t.sol) | `d7e0c4320ea91be3672f8fce7eb4519c775dce64a575dce7ed46ae91f4a3cb60` |
| [`test/release/LaunchAdaptation.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/release/LaunchAdaptation.t.sol) | `692e627820e8c1cd9bcd650d07b23d537be1d00a2e5be315b200731cd0328e65` |
| [`test/release/LiabilityInvariant.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/release/LiabilityInvariant.t.sol) | `85a6eaef33aa55664eafab5db694f3187f59f8d28a0f52552e16fdb21cf273c8` |
| [`test/sepolia/IImdChristmasTreeV1.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/sepolia/IImdChristmasTreeV1.sol) | `981840cd22734b067b8c720053a5f0da0ea79d56209315e4367cd01604106e62` |
| [`test/sepolia/SepoliaForkLifecycle.t.sol`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/test/sepolia/SepoliaForkLifecycle.t.sol) | `56b4426f78626eb3b773b1ae989ec374411de232d465ad50b803befe987fac4e` |
| [`web/README.md`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/README.md) | `98dcfaf87cef1f60a6ab984a9257c013ba60e3e2ba4ef82845f20a3d76adefc5` |
| [`web/assets-src/balsam-fir.glb`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/assets-src/balsam-fir.glb) | `a0609f002e1603427765f3948b9fc891d5df4b16503a56df71ca4171d1b558b8` |
| [`web/index.html`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/index.html) | `7139801473f30b60acf1b52b4cac7f6a54682318317adb7b760b443d6c8f06f5` |
| [`web/package-lock.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/package-lock.json) | `7bf80591ea63a29ad0f2ad8148fd9203f43e20f0a974b8843afdf1b7a5b2e29e` |
| [`web/package.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/package.json) | `ed30527bcc217326c2552f00086e866f9fa3b7acaefa20ba92d5bf75ba76f703` |
| [`web/public/abi/ImdChristmasTree.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/abi/ImdChristmasTree.json) | `9891ef4a156fb9eea0e45f3ee051f706e98e35187adc09fef23137c6832abb32` |
| [`web/public/favicon.svg`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/favicon.svg) | `6c7601d79c342ae62900ecb864fd365337cbf33b2c895bb7ba80958bcb115787` |
| [`web/public/licenses/Apache-2.0.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/licenses/Apache-2.0.txt) | `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30` |
| [`web/public/licenses/Better-Interface-MIT.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/licenses/Better-Interface-MIT.txt) | `ed1dfe988fc40511b4845ccd9050a143a2002fee3bedc8064c47fa342b5d8d4f` |
| [`web/public/licenses/CC-BY-4.0.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/licenses/CC-BY-4.0.txt) | `9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411` |
| [`web/public/licenses/RainbowKit-MIT.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/licenses/RainbowKit-MIT.txt) | `5095037afa1ba03be36e04305c01ec9ee600e14377738a026482b1a888c4e365` |
| [`web/public/licenses/bundled-software.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/licenses/bundled-software.txt) | `06adb7793a396e83e4dba83189d0fa154a6e343d6083a0bb078b9e13c1457430` |
| [`web/public/licenses/meshoptimizer-0.22.txt`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/licenses/meshoptimizer-0.22.txt) | `d1bc307ff896c7fc65e3ff4823cc478194f7a5bc6436f99534ebede4d9e2017a` |
| [`web/public/models/balsam-fir-lod0.bin`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/balsam-fir-lod0.bin) | `c73377b75e6085f156b3dd8f06c09e1a2486d9413c4d441b788812f790ec9eb2` |
| [`web/public/models/balsam-fir-lod0.gltf`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/balsam-fir-lod0.gltf) | `87b69d784e3433b06b43dc5a8906ace017c698ad9fd1b64d494cd349be95fec5` |
| [`web/public/models/balsam-fir-lod1.bin`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/balsam-fir-lod1.bin) | `c060e7b448a7a2968ada4d64b72fc883e973918c1849dda37b6a59b09ba94884` |
| [`web/public/models/balsam-fir-lod1.gltf`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/balsam-fir-lod1.gltf) | `091c8e61c449069c3140049cc2470a9885a3aee1d7e6c35c690b9e4c85b7d143` |
| [`web/public/models/fir-bark-normal.webp`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/fir-bark-normal.webp) | `cae60ff4c63e739fb3c8b8b518a002a8b9450af6d43ace1640ef810014406da0` |
| [`web/public/models/fir-bark.webp`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/fir-bark.webp) | `c76a48c6ac31daec9f9c97852bb74aa96a7214c556834fca8da48d620b45ef9a` |
| [`web/public/models/fir-needles.webp`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/models/fir-needles.webp) | `f346948f3ac1791bde840ed06fb4a681ff25a02c29fb676a16ae4b664a76c3b3` |
| [`web/public/notices.html`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/notices.html) | `b55c4c0bc65c882cbe380c15b38173c8ea66081d9dc652b2a242e5cf6f63103b` |
| [`web/public/og.png`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/og.png) | `f37fa0666d6d907cd475696802ba8238602f921dc4033e75cc9fa0e67429186f` |
| [`web/public/slots/slots-v1.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/public/slots/slots-v1.json) | `e8b16598b7864600bfb8335ce697cf065409d7954572bcf8b4aa48b835aadec7` |
| [`web/scripts/build-assets.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/scripts/build-assets.mjs) | `b15e59a4cde30e1764b41bfd2b61cac8149a9d9dde73bbfd01666d9c3bba5c79` |
| [`web/scripts/deployment.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/scripts/deployment.mjs) | `9142d174849d80c81257407aa12e9014be09d2ac78d786967498dd5de38e8b61` |
| [`web/scripts/emit-manifest.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/scripts/emit-manifest.mjs) | `c10fa22335372a2c5039eaa3c996f0cc0d84196c585b6e292b5c8d24a485a24b` |
| [`web/scripts/export-root.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/scripts/export-root.mjs) | `d6c2b77774d2cbc652bcbf5c467842c1af16cca887254133379e57f2f70b6c41` |
| [`web/scripts/make-og.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/scripts/make-og.mjs) | `c5c0ac91f20a5dd40c3df8bbf513e33b54e8e35424e4561ff81d124d84872a05` |
| [`web/src/App.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/App.tsx) | `6941d6fb40f3e02c524fd4e794434c9a0646d110a4abe17bd6b3a6898fab3fbf` |
| [`web/src/chain.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/chain.ts) | `ddbae23194dfc091e99aa59d05ef388b0a37089d6e9f32209887cbeb0cdcb93b` |
| [`web/src/config.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/config.ts) | `f72d80f87f27c5b1c188b19e2a2685ef0da7b902a0754f58f507e9b75b617daa` |
| [`web/src/lib.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/lib.ts) | `23320d1576a5cba8521b79ae137cdf16bb3d25457636d73da1b99239d524f561` |
| [`web/src/main.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/main.tsx) | `f13866f89241230c124e4f959e6e4d4c110ce5f2208793ce1dcd9f2f2d710703` |
| [`web/src/referrals.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/referrals.ts) | `e7ac190f1d0a553ccf9db5b8b49b91007ad060875c21e62198465fd1b405fce3` |
| [`web/src/release.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/release.ts) | `d66c74a36dfa4c4fe03fded2233a9cc2c425a3b957b279c36ac5c88ef25dbdff` |
| [`web/src/scene/TreeScene.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/scene/TreeScene.ts) | `88126295afa36552ddca7b41b55c8e80f13e070e45d93bc9d629b1c2b0152245` |
| [`web/src/scene/courtyard.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/scene/courtyard.ts) | `39f4b346cd59e13ea9a5cdb1050fc1dda8b5e4793fe33cf7bdee441cc28fc77e` |
| [`web/src/scene/frogs.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/scene/frogs.ts) | `4fa0d0a8c5211b12f89323712da8fba4ac7798c4fd7612ff80b5604a2343c293` |
| [`web/src/scene/ornaments.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/scene/ornaments.ts) | `24b929621f251704a9c512b736c6a392f7254b4ccb026b4dc1d7df9145e9755d` |
| [`web/src/scene/slots.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/scene/slots.ts) | `31c37fff6f3daee12856c503084da107f37930eea30835443de4106b0bf1087e` |
| [`web/src/serial.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/serial.ts) | `8770470e4f33467b53429b4b7c4169c369dccf66c783f59729c66c76e3b6ee79` |
| [`web/src/styles.css`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/styles.css) | `df131d9a63027baa24a5d469424a09dc859c9b1e7b56207a780d49f3808a0fb9` |
| [`web/src/ui/GiftStrip.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/ui/GiftStrip.tsx) | `2e0727ec7c4e9c0f50e7ea4104addb99836ac724b6c072476bff8dbdf34ea4ce` |
| [`web/src/ui/Guide.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/ui/Guide.tsx) | `b7f99ccd5ae9caf63e0f1f8a06f5c5cb2acd621164b5b809afbad6700d4a5a43` |
| [`web/src/ui/OrnamentIcon.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/ui/OrnamentIcon.tsx) | `2031f1e508994e94c826c5071ce8338599e6d36ca124f4573e153193e8c821c5` |
| [`web/src/ui/draft.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/ui/draft.ts) | `5657c2f6cf63b0a5597869d02a6799742137203d3db5271052e82070eda719a7` |
| [`web/src/wallet/ConnectSheet.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/wallet/ConnectSheet.tsx) | `75e4e302e1c37bd973d73a157c0c75efa41536d58ad740338de04ac6b15c8b20` |
| [`web/src/wallet/open-in.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/wallet/open-in.ts) | `f3c3291c612c1f45b8c58daeb3f3c9a98fb53e624e369b09dbe7f8a8269fe71e` |
| [`web/src/wallet/wagmi.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/wallet/wagmi.ts) | `2967032199fa4d5225671eae5b0a3c7143eff8d3199fb1183e8f9a0fb1e5ed29` |
| [`web/src/wallet/wallet-icons.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/src/wallet/wallet-icons.ts) | `125cdb820e0f42869aae8ee97b7895284f5962d6147243ab611f0fe6ed6655db` |
| [`web/tests/e2e/csp-export.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/csp-export.mjs) | `26df100ef241e1400c47f0b5f997d04e8c2a0a2f8a4c677cf3c03a0060474dc3` |
| [`web/tests/e2e/csp-fixtures.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/csp-fixtures.mjs) | `e3a11dbffb8be0a7fef4608b03ec32e0ef96ff341093a05eee6363a500111c01` |
| [`web/tests/e2e/review-fixture.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/review-fixture.mjs) | `e42ee0186373dc2c9b6a820b716f138c18d2eb7227308405e722cb4c1ace0691` |
| [`web/tests/e2e/revision4.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/revision4.mjs) | `552d3256913633fd4b056074af06e4e03bdb1628302f9dbf1c6d6b2f3e95e2b3` |
| [`web/tests/e2e/revision5.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/revision5.mjs) | `49d8a4ba944d95ce9a747155f37de3a2dfe445735b916f09a26f2fa1c00af576` |
| [`web/tests/e2e/revision6-header.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/revision6-header.mjs) | `8340881fa01b66b0ae7ade502e9c7272213798dc1466773cff351ee32a792d65` |
| [`web/tests/e2e/run.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/run.mjs) | `2531e2aed9f9f63ea9f2c8ef6fa577a101f0aa239566f43de19fc8c117d8d40b` |
| [`web/tests/e2e/scene-fixes.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/e2e/scene-fixes.mjs) | `d3ab62ba84948486fb1e5e8ca494ecc43210d1d8595d0b0f2cc1bc9846ee5e99` |
| [`web/tests/export-snapshot.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/export-snapshot.test.ts) | `12bfaeaa109bd28d84aee9c1a6079be0f5db2993f57dc709551fe7c567ef85ce` |
| [`web/tests/finish.test.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/finish.test.tsx) | `33c5038192af608a2008136807d9b5bba38c2d54fd183c4a598a48939632af2c` |
| [`web/tests/frogs.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/frogs.test.ts) | `bfd57cd5128280b3397aa7374c4ee82b0997f9703a3a04b6fc195f8d7301b32e` |
| [`web/tests/live-rpc.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/live-rpc.test.ts) | `c791088bcae58484646491842d948f0f88c5bde083070c7d6eb402c462495801` |
| [`web/tests/picking.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/picking.test.ts) | `e8ae5942a1deea2f1e1618192313e3d12a0d428e7f1ab647f494ce83ac6eb010` |
| [`web/tests/polish.test.tsx`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/polish.test.tsx) | `d1602c844e5e70d4a70c0cfa356e4628e667157ea6592c661fb846bb67b0e0a9` |
| [`web/tests/release.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/release.test.ts) | `c175c047561bb8f98b85d4f5c94de7be5c41d44fab7d8e4225a2aa9abcf836d9` |
| [`web/tests/revision.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/revision.test.ts) | `e59d573c96abfeb5d0d4f56f550c87a9fc9e9ed0a5f13f09deadab3c5a3657dd` |
| [`web/tests/revision4.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/revision4.test.ts) | `6f943f52ada53400b53e505f27407315fa48cef31af637024218b6debd22cc2f` |
| [`web/tests/revision5.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/revision5.test.ts) | `04e7a0a630a40c54225371cadfa7e5f43fd2be91270cbc5d4269ff452ccade1a` |
| [`web/tests/revision6.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/revision6.test.ts) | `278e7767f7b915850bcb122e53fc273c084e5ae35f3c85ddabd2dd732bdecac4` |
| [`web/tests/slots.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/slots.test.ts) | `6ac4c80a4885e78be5b023a479cc5cdc10768da9064b65a48c093ff6ebc8eef8` |
| [`web/tests/unit.test.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tests/unit.test.ts) | `72aba2736975bd337c57e3b437e73c8f815baa004bde53f76b8ad3985b5e8101` |
| [`web/tools/hosted-check/README.md`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/README.md) | `9b121b761edecda0cff39159b95422b0ef4d0e760a76744f4d2ac27179509a5e` |
| [`web/tools/hosted-check/adapter.test.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/adapter.test.mjs) | `166864bfe95c66d42e4470b392ed7cd7eed1e04f56e4b93be84c1424a4ce6499` |
| [`web/tools/hosted-check/check.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/check.mjs) | `2d0beed4218e663d4130500d50bdd177dd981ec0254b7290247589f16df9b866` |
| [`web/tools/hosted-check/device-console.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/device-console.mjs) | `b01d0cd2445cf034940670f1f2f734646ae44c7d5b52058734d06f592a30ff3b` |
| [`web/tools/hosted-check/evidence.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/evidence.mjs) | `aee6569985fe4a997ac0fb022fbf01c512e43d1f90a8f0e7f8a171908dce1d22` |
| [`web/tools/hosted-check/interactions.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/interactions.mjs) | `35d555fe4ffb1afd62d4e3d007ab934a6d26008b54278e7f6203498fee6670a2` |
| [`web/tools/hosted-check/local-harness.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/local-harness.mjs) | `bd245d8a2c2a76bd9cb7eb99add34bb3a4ba71b41907f0d336d0fa1f8412f32d` |
| [`web/tools/hosted-check/measurement.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/measurement.mjs) | `007e6a65ed83a67ff30820acf51547d7ff2b2a29f28488ccf289845b1def0f3e` |
| [`web/tools/hosted-check/observed-host-csp.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/observed-host-csp.json) | `a9b24e52f6f69ac101afbbc2afd00f4f5ece49e6eb3abfe29142d8564b310363` |
| [`web/tools/hosted-check/regressions.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/regressions.mjs) | `66f1b200433fe6fc2944b69e6d322c1262ff901a5e4a40e929c153adc3a278b9` |
| [`web/tools/hosted-check/result.schema.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/result.schema.json) | `6e0e805835acac2a4a4cf57574bfb1d57439da9216581f0615437494de7582d8` |
| [`web/tools/hosted-check/safety.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/hosted-check/safety.mjs) | `15a14c8142155112c86b084fec177ed78340439b93dee73e3d176a7116c0f689` |
| [`web/tools/judging/README.md`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/judging/README.md) | `98349e9728c8d9f13174d83712fab20d051394a166ca7953bac2ab01cdb2b476` |
| [`web/tools/judging/cli.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/judging/cli.mjs) | `e84245c9f783afe763b936aca86be205c8466e7ce710b1f0e98720a99bbe02df` |
| [`web/tools/judging/core.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/judging/core.mjs) | `b67d29989a7648bfac63efefbe7568dc969c34b580526d3c46fb6d9a03deca8f` |
| [`web/tools/judging/core.test.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/judging/core.test.mjs) | `9b902ebddab62985bcb3ce637e46b9ce764a77522198bf59a0f4223125470821` |
| [`web/tools/judging/evidence/sepolia-12294117.snapshot.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/judging/evidence/sepolia-12294117.snapshot.json) | `7b29f3146211b7aceab7ead7026c3327f80b07968583920e004a0903b6575f95` |
| [`web/tools/judging/versions.mjs`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tools/judging/versions.mjs) | `f984f7e5afd13dc9ae7aff8d3819c756d93cc221692f54182e8b4121e619286f` |
| [`web/tsconfig.json`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/tsconfig.json) | `82c91be4b667b90a62b7944ed558d3d3a272e905e41eb26fffe511007fd605b7` |
| [`web/vite.config.ts`](https://github.com/identity-md-launches/launch-3694-finish-publish-existing-imd/blob/cf9116e6e6d38b3a4dc0f9369d3a2ee13b4199bd/web/vite.config.ts) | `96cc137f4b948a34cdff1162f58fdaa9c2ee21f4db57f9f52a762d1cb1ecf7cc` |
