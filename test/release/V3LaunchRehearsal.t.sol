// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";

interface IEvmVersionCheat {
    function setEvmVersion(string calldata evm) external;
}

/// @dev Deploys the way the launch factory does: every application by CREATE2 in one call, zero value,
/// no follow-up call. Mirrors the deployment probe of the launch's protected floor.
contract LaunchFactoryProbe {
    function deployAll(bytes[] memory codes, bytes32[] memory salts) external returns (address[] memory deployed) {
        require(codes.length == salts.length && codes.length <= 8, "invalid application list");
        deployed = new address[](codes.length);
        for (uint256 i; i < codes.length; ++i) {
            bytes memory code = codes[i];
            bytes32 salt = salts[i];
            require(code.length > 0 && code.length <= 49_152, "invalid init code");
            address created;
            assembly ("memory-safe") {
                created := create2(0, add(code, 32), mload(code), salt)
            }
            require(created != address(0) && created.code.length > 0, "application constructor failed");
            deployed[i] = created;
        }
    }
}

abstract contract V3LaunchChecks is Test {
    /// @dev The intended Ethereum mainnet recipient recorded in docs/contracts/DESIGN.md (Release status)
    /// Both immutable roles must take this one constructor argument. This fixture cannot attest to
    /// the eventual manifest's resolved $owner; that comparison remains a broadcast gate.
    address internal constant RECIPIENT = 0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9;
    bytes32 internal constant SALT = keccak256("ImdChristmasTreeV3 launch rehearsal");
    bytes32 internal constant REVIEWED_RUNTIME_HASH =
        0xe00ecc78b179f06d74efb6f9e3f94a0ca8066e0313212f261b765b37bc4d36ff;

    function _initCode(address initialOwner) internal pure returns (bytes memory) {
        return abi.encodePacked(type(Tree).creationCode, abi.encode(initialOwner));
    }

    function _launch(bytes32 salt) internal returns (Tree tree, address factory, address launchWallet) {
        LaunchFactoryProbe probe = new LaunchFactoryProbe();
        factory = address(probe);
        launchWallet = makeAddr("launch wallet");
        bytes[] memory codes = new bytes[](1);
        bytes32[] memory salts = new bytes32[](1);
        codes[0] = _initCode(RECIPIENT);
        salts[0] = salt;
        address predicted =
            address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), factory, salt, keccak256(codes[0]))))));
        assertEq(predicted.code.length, 0, "rehearsal address already has code");
        vm.prank(launchWallet, launchWallet);
        address[] memory deployed = probe.deployAll(codes, salts);
        assertEq(deployed.length, 1, "the launch deploys one application");
        assertEq(deployed[0], predicted, "application prediction mismatch");
        tree = Tree(deployed[0]);
    }

    function _assertClosedLaunchState(Tree tree, address factory, address launchWallet) internal view {
        assertEq(tree.owner(), RECIPIENT, "owner is not the recorded recipient");
        assertEq(tree.feeBeneficiary(), RECIPIENT, "feeBeneficiary is not the recorded recipient");
        assertTrue(tree.owner() != factory && tree.feeBeneficiary() != factory, "factory holds a role");
        assertTrue(tree.owner() != launchWallet && tree.feeBeneficiary() != launchWallet, "launch wallet holds a role");
        assertFalse(tree.salesOpened(), "salesOpened");
        assertFalse(tree.salesOpen(), "salesOpen()");
        assertFalse(tree.settled());
        assertEq(tree.oracleSigner(), address(0), "oracleSigner set at deployment");
        assertEq(tree.minPanelSize(), 0);
        assertEq(tree.minQuorum(), 0);
        assertEq(tree.minAgreed(), 0);
        assertEq(tree.rulesHash(), bytes32(0));
        assertEq(bytes(tree.question()).length, 0);
        assertEq(tree.judgingDefinitions().length, 0);
        assertEq(tree.wishCount(), 0);
        assertEq(tree.wishesHash(), bytes32(0));
        assertEq(tree.winners().length, 0);
        assertEq(tree.ornamentCount(), 0);
        assertEq(tree.giftPool(), 0);
        assertEq(tree.totalGiftContributed(), 0);
        assertEq(tree.totalClaimable(), 0);
        assertEq(tree.claimable(RECIPIENT), 0);
        assertEq(tree.attemptCount(), 0);
        assertEq(tree.activeAttempt(), 0);
        assertEq(tree.deadline(), 1798761600);
        assertEq(address(tree).balance, 0, "deployment carried value");
        assertEq(vm.getNonce(address(tree)), 1, "constructor created another contract");
    }

    /// @dev The floor's scan: runtime present, within EIP-170, and no reachable DELEGATECALL, CALLCODE
    /// or SELFDESTRUCT.
    function _assertRuntimeFloor(address application) internal view {
        bytes memory code = application.code;
        assertEq(application.codehash, REVIEWED_RUNTIME_HASH, "runtime differs from the reviewed build");
        assertGt(code.length, 0, "missing runtime");
        assertLe(code.length, 24_576, "runtime exceeds EIP-170");
        bool reachable = true;
        for (uint256 j; j < code.length; ++j) {
            uint8 op = uint8(code[j]);
            if (op == 0x5b) reachable = true;
            if (op >= 0x60 && op <= 0x7f) {
                j += op - 0x5f;
                continue;
            }
            if (reachable) assertTrue(op != 0xf4 && op != 0xf2 && op != 0xff, "forbidden application opcode");
            if (op == 0x00 || op == 0x56 || op == 0xf3 || op == 0xfd || op == 0xfe || op == 0xff) reachable = false;
        }
    }

    function _assertInitialBuyRejected(Tree tree) internal {
        address buyer = makeAddr("rehearsal buyer");
        vm.deal(buyer, 1 ether);
        for (uint8 kind = 1; kind <= 7; ++kind) {
            uint256 cost = tree.price(kind);
            vm.prank(buyer);
            (bool ok, bytes memory ret) =
                address(tree).call{value: cost}(abi.encodeCall(Tree.buy, (kind, kind, 0, "A wish", address(0))));
            assertFalse(ok, "closed sale accepted a purchase");
            assertEq(bytes4(ret), Tree.NotOpen.selector, "unexpected rejection reason");
        }
        vm.prank(buyer);
        (bool sent,) = address(tree).call{value: 1}("");
        assertFalse(sent, "plain ETH accepted");
        assertEq(buyer.balance, 1 ether);
        assertEq(address(tree).balance, 0);
        assertEq(tree.wishCount(), 0);
    }
}

/// @notice The launch floor's deployment and owner checks, run against the release contract locally.
contract V3LaunchLocalTest is V3LaunchChecks {
    function setUp() public {
        vm.chainId(1);
    }

    function testInitCodeIsCreationCodePlusOneAddressWord() public pure {
        bytes memory code = _initCode(RECIPIENT);
        assertEq(code.length, type(Tree).creationCode.length + 32);
        assertLe(code.length, 49_152, "initcode exceeds EIP-3860");
    }

    function testConstructorIsNonpayableAndRefusesTheZeroOwner() public {
        vm.deal(address(this), 1 ether);
        vm.expectRevert(Tree.InvalidAddress.selector);
        new Tree(address(0));
        bytes memory code = _initCode(RECIPIENT);
        address created;
        assembly ("memory-safe") {
            created := create(1, add(code, 32), mload(code))
        }
        assertEq(created, address(0), "constructor accepted value");
        assembly ("memory-safe") {
            created := create(0, add(code, 32), mload(code))
        }
        assertTrue(created != address(0));
    }

    function testReviewedCreationAndInitcodeIdentity() public pure {
        // Independently rebuilt with the repository's compiler settings; see REVIEW.md.
        assertEq(type(Tree).creationCode.length, 19_310);
        assertEq(keccak256(type(Tree).creationCode), 0x54def2f0c0c0576ee478e566790af21819ac40bb0f3caa600ddf7a72e7f20fb4);
        assertEq(_initCode(RECIPIENT).length, 19_342);
        assertEq(keccak256(_initCode(RECIPIENT)), 0x178b4b3e0f1f613746f70983cce7b01f211e889562eeb1986424e1c9c91372dc);
    }

    function testFactoryLaunchLeavesAClosedUnconfiguredSaleOwnedByTheRecipient() public {
        (Tree tree, address factory, address launchWallet) = _launch(SALT);
        _assertClosedLaunchState(tree, factory, launchWallet);
        _assertRuntimeFloor(address(tree));
        _assertInitialBuyRejected(tree);
        // Neither the factory nor the launch wallet can configure, open or start anything.
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        address[2] memory outsiders = [factory, launchWallet];
        for (uint256 i; i < 2; ++i) {
            vm.startPrank(outsiders[i]);
            vm.expectRevert(Tree.Unauthorized.selector);
            tree.setJudgingTerms(address(1), 50, 50, 50, "q", defs);
            vm.expectRevert(Tree.Unauthorized.selector);
            tree.openSales();
            vm.expectRevert(Tree.Unauthorized.selector);
            tree.startAttempt();
            vm.stopPrank();
        }
    }

    function testRuntimeDependsOnlyOnTheOwnerArgument() public {
        (Tree viaFactory,,) = _launch(SALT);
        (Tree otherSalt,,) = _launch(keccak256("another salt"));
        Tree direct = new Tree(RECIPIENT);
        assertEq(address(viaFactory).codehash, address(direct).codehash);
        assertEq(address(otherSalt).codehash, address(direct).codehash);
        assertTrue(address(new Tree(address(this))).codehash != address(direct).codehash);
        emit log_named_bytes32("runtime code hash for the recorded recipient", address(direct).codehash);
        emit log_named_bytes32("init code hash for the recorded recipient", keccak256(_initCode(RECIPIENT)));
        emit log_named_uint("runtime bytes", address(direct).code.length);
        emit log_named_uint("init code bytes", _initCode(RECIPIENT).length);
    }
}

/// @notice Rehearsal of the exact constructor and closed-sale state on a pinned Ethereum mainnet fork.
/// Opt in with MAINNET_RPC_URL (URL or socket path for chain 1); skipped only when empty.
contract V3MainnetForkRehearsalTest is V3LaunchChecks {
    uint256 private constant FORK_BLOCK = 26_598_662;
    bytes32 private constant FORK_HASH = 0xf806ec21fb04e1a1b6009f35432d1ad76ad7738ffbe236f5cb6a0cf6d247333a;
    uint256 private constant FORK_TIMESTAMP = 1796892035;
    // The only attributable predecessor identified in docs/legacy/BASELINE.md is on Sepolia.
    address private constant SEPOLIA_PREDECESSOR = 0xFb0c33907d902e7cc49fad5ce36b2eBC95072D6f;
    bool private forkEnabled;

    modifier requiresFork() {
        if (!forkEnabled) vm.skip(true);
        _;
    }

    function setUp() public {
        string memory rpcUrl = vm.envOr("MAINNET_RPC_URL", string(""));
        if (bytes(rpcUrl).length == 0) return;
        vm.createSelectFork(rpcUrl, FORK_BLOCK);
        forkEnabled = true;
        assertEq(block.chainid, 1, "wrong fork chain");
        assertEq(block.number, FORK_BLOCK, "wrong fork block");
        assertEq(block.timestamp, FORK_TIMESTAMP, "wrong fork timestamp");
        // blockhash(current block) is zero. Read the pinned header without rolling or reforking.
        bytes memory byNumber = vm.rpc("eth_getBlockByNumber", '["0x195dd06",false]');
        bytes memory byHash = vm.rpc(
            "eth_getBlockByHash", '["0xf806ec21fb04e1a1b6009f35432d1ad76ad7738ffbe236f5cb6a0cf6d247333a",false]'
        );
        assertGt(byNumber.length, 0, "missing pinned header");
        assertEq(byNumber, byHash, "fork block number and hash identify different headers");
    }

    function testForkExactConstructorLeavesClosedSale() public requiresFork {
        assertLt(block.timestamp, 1798761600, "fork is past the cutoff");
        (Tree tree, address factory, address launchWallet) = _launch(SALT);
        _assertClosedLaunchState(tree, factory, launchWallet);
        _assertRuntimeFloor(address(tree));
        _assertInitialBuyRejected(tree);
        emit log_named_address("rehearsal address (probe factory, not the launch address)", address(tree));
        emit log_named_bytes32("runtime code hash", address(tree).codehash);
        emit log_named_uint("runtime bytes", address(tree).code.length);
        emit log_named_uint("fork block", FORK_BLOCK);
        emit log_named_bytes32("fork block hash", FORK_HASH);
    }

    function testForkPredecessorAddressHasNoMainnetCodeOrBalance() public requiresFork {
        assertEq(SEPOLIA_PREDECESSOR.code.length, 0, "predecessor address has mainnet code");
        assertEq(SEPOLIA_PREDECESSOR.balance, 0, "predecessor address holds mainnet ETH");
        (Tree tree, address factory, address launchWallet) = _launch(keccak256("no state imports"));
        _assertClosedLaunchState(tree, factory, launchWallet);
        assertEq(tree.claimable(SEPOLIA_PREDECESSOR), 0, "legacy claim imported");
    }

    function testForkRecipientAccountAtThePinnedBlock() public requiresFork {
        bytes memory code = RECIPIENT.code;
        emit log_named_uint("recipient nonce", vm.getNonce(RECIPIENT));
        emit log_named_uint("recipient balance", RECIPIENT.balance);
        emit log_named_bytes("recipient code", code);
        assertGt(vm.getNonce(RECIPIENT), 0, "recipient has never sent a transaction");
        // An EOA, or an EOA with an EIP-7702 delegation designator (0xef0100 || address).
        assertTrue(
            code.length == 0 || (code.length == 23 && code[0] == 0xef && code[1] == 0x01 && code[2] == 0x00),
            "recipient is a contract"
        );
    }

    /// @dev Isolated fork fixture with a local test signer on a throwaway rehearsal deployment. It checks
    /// that the recorded recipient, as the account stands at the pinned block, can pull its fee credit.
    function testForkRecipientCanPullAFeeCreditFromAnIsolatedFixture() public requiresFork {
        IEvmVersionCheat(address(vm)).setEvmVersion("prague"); // EIP-7702 delegations execute from Prague
        (Tree tree,,) = _launch(keccak256("isolated fork fixture"));
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.startPrank(RECIPIENT);
        tree.setJudgingTerms(vm.addr(0xA11CE5), 50, 50, 50, "Return winning wish IDs.", defs);
        tree.openSales();
        vm.stopPrank();
        address buyer = makeAddr("fixture buyer");
        vm.deal(buyer, 1 ether);
        vm.prank(buyer);
        tree.buy{value: 0.02 ether}(7, 7, 0, "A wish", address(0));
        assertEq(tree.claimable(RECIPIENT), 0.003 ether);
        uint256 before = RECIPIENT.balance;
        vm.prank(RECIPIENT);
        tree.claim();
        assertEq(RECIPIENT.balance, before + 0.003 ether);
        assertEq(address(tree).balance, tree.giftPool() + tree.totalClaimable());
        assertEq(tree.giftPool(), 0.017 ether);
    }
}
