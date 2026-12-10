// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";
import {TreeV3Fixture} from "./TreeV3Fixture.sol";
import {WalletGas} from "../properties/WalletGas.sol";

/// @dev Test-only wallet: realistic storage costs, optional minimum gas, refusal and callbacks.
contract V3GasWallet {
    Tree public tree;
    uint256 public minimumGas;
    bool public refuses;
    bool public probes;
    uint256 public received;
    uint256 public rejectedCallbacks;
    uint256[8] public marks;

    event Received(uint256 amount);

    function configure(Tree target, uint256 floor, bool refuse, bool probe) external {
        tree = target;
        minimumGas = floor;
        refuses = refuse;
        probes = probe;
    }

    function _reject(bytes memory data, bytes4 selector) private {
        (bool ok, bytes memory result) = address(tree).call(data);
        require(!ok && bytes4(result) == selector, "callback was not rejected as expected");
        ++rejectedCallbacks;
    }

    receive() external payable {
        require(!refuses && gasleft() >= minimumGas, "wallet refuses delivery");
        received += msg.value;
        for (uint256 i; i < marks.length; ++i) {
            marks[i] = msg.value + i;
        }
        if (probes) {
            // As the immutable owner, this wallet gets past authorization. Terms are already frozen.
            Tree.Definition[] memory defs = new Tree.Definition[](0);
            _reject(abi.encodeCall(tree.setJudgingTerms, (address(this), 50, 50, 50, "q", defs)), Tree.Frozen.selector);
            _reject(abi.encodeCall(tree.openSales, ()), Tree.Frozen.selector);
            _reject(abi.encodeCall(tree.buy, (9999, 1, 0, "callback", address(0))), Tree.Reentrant.selector);
            _reject(abi.encodeCall(tree.startAttempt, ()), Tree.Reentrant.selector);
            _reject(abi.encodeCall(tree.bindGoal, (bytes16(uint128(1)))), Tree.Reentrant.selector);
            _reject(abi.encodeCall(tree.voidExpiredAttempt, ()), Tree.Reentrant.selector);
            OracleV2.OracleAttestation memory attestation;
            _reject(abi.encodeCall(tree.settle, (attestation, bytes(""))), Tree.Reentrant.selector);
            _reject(abi.encodeCall(tree.claim, ()), Tree.Reentrant.selector);
        }
        emit Received(msg.value);
    }
}

/// @notice V3 claim() is the only external call in the deployable source. A failed send must revert,
/// including at the minimum successful gas limit found by the supplied, unmodified WalletGas helper.
contract TreeV3WalletGasTest is TreeV3Fixture, WalletGas {
    Tree private tree;
    address private buyer = makeAddr("gas buyer");

    function setUp() public {
        tree = _deploy();
        _open(tree);
    }

    function _assertPaid(address account, uint256 expected) private {
        uint256 before = account.balance;
        uint256 held = address(tree).balance;
        assertEq(tree.claimable(account), expected);
        assertSameAtWalletGas(account, address(tree), abi.encodeCall(tree.claim, ()));
        // The helper restores state; verify actual ETH delivery independently of return data/events.
        assertEq(account.balance, before);
        assertEq(tree.claimable(account), expected);
        vm.prank(account);
        tree.claim();
        assertEq(account.balance, before + expected);
        assertEq(address(tree).balance, held - expected);
        assertEq(tree.claimable(account), 0);
        vm.prank(account);
        vm.expectRevert(Tree.NothingToClaim.selector);
        tree.claim();
        _assertSolvent(tree);
    }

    function testFeeClaimAtWalletGas() public {
        _buy(tree, buyer, 0, 7, address(0));
        _assertPaid(OWNER, 0.003 ether);
        assertEq(tree.giftPool(), 0.017 ether);
    }

    function testReferralClaimToStorageWritingWalletAtWalletGas() public {
        V3GasWallet wallet = new V3GasWallet();
        wallet.configure(tree, 0, false, false);
        _buy(tree, address(wallet), 0, 1, address(0));
        _buy(tree, buyer, 1, 7, address(wallet));
        uint256 gifts = tree.giftPool();
        _assertPaid(address(wallet), 0.005 ether);
        assertEq(wallet.received(), 0.005 ether);
        assertEq(wallet.marks(7), 0.005 ether + 7);
        assertEq(tree.giftPool(), gifts);
    }

    function testMultipleWinningWishesPayOneWalletAtWalletGas() public {
        V3GasWallet wallet = new V3GasWallet();
        wallet.configure(tree, 0, false, false);
        _buy(tree, address(wallet), 0, 1, address(0));
        _buy(tree, address(wallet), 1, 2, address(0));
        _buy(tree, address(wallet), 2, 3, address(0));
        _startAndBind(tree, bytes16(keccak256("local gas verdict")));
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(3), 1);
        tree.settle(a, _sign(tree, a));
        _assertPaid(address(wallet), 0.0051 ether);
        assertEq(wallet.received(), 0.0051 ether);
        assertEq(tree.giftPool(), 0);
    }

    function testInsufficientGasRollsBackAndWalletEstimateFindsSuccessfulDelivery() public {
        V3GasWallet wallet = new V3GasWallet();
        wallet.configure(tree, 200_000, false, false);
        _buy(tree, address(wallet), 0, 1, address(0));
        _buy(tree, buyer, 1, 7, address(wallet));
        uint256 held = address(tree).balance;
        uint256 credit = tree.totalClaimable();
        vm.prank(address(wallet));
        (bool ok, bytes memory reason) = address(tree).call{gas: 150_000}(abi.encodeCall(tree.claim, ()));
        assertFalse(ok, "short gas silently consumed a claim");
        assertEq(reason, abi.encodeWithSelector(Tree.TransferFailed.selector));
        assertEq(tree.claimable(address(wallet)), 0.005 ether);
        assertEq(tree.totalClaimable(), credit);
        assertEq(address(tree).balance, held);
        assertEq(wallet.received(), 0);
        _assertPaid(address(wallet), 0.005 ether);
    }

    function testRefusalPreservesCreditAllowsOtherClaimsAndCanBeRetried() public {
        V3GasWallet wallet = new V3GasWallet();
        wallet.configure(tree, 0, true, false);
        _buy(tree, address(wallet), 0, 1, address(0));
        _buy(tree, buyer, 1, 7, address(wallet));
        uint256 held = address(tree).balance;
        uint256 credit = tree.totalClaimable();
        vm.prank(address(wallet));
        vm.expectRevert(Tree.TransferFailed.selector);
        tree.claim();
        assertEq(tree.totalClaimable(), credit);
        assertEq(tree.claimable(address(wallet)), 0.005 ether);
        assertEq(address(tree).balance, held);
        assertEq(wallet.received(), 0);
        _assertPaid(OWNER, 0.00315 ether);
        wallet.configure(tree, 0, false, false);
        _assertPaid(address(wallet), 0.005 ether);
    }

    function testOwnerCallbackCannotEnterAnyMutatorEvenAtWalletGas() public {
        V3GasWallet wallet = new V3GasWallet();
        tree = new Tree(address(wallet));
        wallet.configure(tree, 0, false, true);
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        address signer = vm.addr(KEY);
        vm.startPrank(address(wallet));
        tree.setJudgingTerms(signer, 50, 50, 50, "local callback test", defs);
        tree.openSales();
        vm.stopPrank();
        _buy(tree, buyer, 0, 7, address(0));
        bytes32 rules = tree.rulesHash();
        bytes32 snapshot = tree.snapshotHash();
        _assertPaid(address(wallet), 0.003 ether);
        assertEq(wallet.rejectedCallbacks(), 8);
        assertEq(wallet.received(), 0.003 ether);
        assertEq(tree.rulesHash(), rules);
        assertEq(tree.snapshotHash(), snapshot);
        assertEq(tree.attemptCount(), 0);
        assertEq(tree.wishCount(), 1);
        assertEq(tree.giftPool(), 0.017 ether);
    }
}
