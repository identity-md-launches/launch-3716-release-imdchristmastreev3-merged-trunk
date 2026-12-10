// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";

/// @notice Isolated local fixture for V3. Every tree here is a fresh local deployment with a local
/// test signer: nothing in these suites touches a live round, a live signer or a live Goal.
abstract contract TreeV3Fixture is Test {
    address internal constant OWNER = 0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9;
    uint256 internal constant END = 1798761600; // 2027-01-01 00:00:00 UTC
    uint256 internal constant KEY = 0xA11CE5; // Local fixture signer only.
    uint256 internal constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function _deploy() internal returns (Tree t) {
        vm.chainId(1);
        vm.warp(END - 30 days);
        vm.roll(1_000);
        t = new Tree(OWNER);
    }

    function _terms(Tree t) internal {
        Tree.Definition[] memory defs = new Tree.Definition[](1);
        defs[0] = Tree.Definition("rules", "Score sincerity 40 originality 30 positive impact 30.");
        vm.prank(OWNER);
        t.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "Return winning wish IDs.", defs);
    }

    function _open(Tree t) internal {
        _terms(t);
        vm.prank(OWNER);
        t.openSales();
    }

    function _buy(Tree t, address who, uint16 slot, uint8 kind, address referrer) internal {
        uint256 cost = t.price(kind);
        vm.deal(who, who.balance + cost);
        vm.prank(who);
        t.buy{value: cost}(slot, kind, 0, "A wish", referrer);
    }

    function _startAndBind(Tree t, bytes16 goal) internal {
        if (vm.getBlockTimestamp() < END) vm.warp(END);
        vm.startPrank(OWNER);
        t.startAttempt();
        t.bindGoal(goal);
        vm.stopPrank();
    }

    function _attest(Tree t, bytes32[] memory chosen, uint256 requestId)
        internal
        view
        returns (OracleV2.OracleAttestation memory a)
    {
        a.requestId = bytes32(requestId);
        a.chainId = block.chainid;
        a.answerType = 5;
        a.answer = abi.encode(chosen);
        a.fromBlock = 90;
        a.toBlock = 99;
        a.questionHash = keccak256(bytes(t.questionDocument(90, 99)));
        a.blockHash = bytes32(uint256(555));
        a.panelJobId = bytes32(uint256(456));
        a.panelSize = 60;
        a.quorum = 50;
        a.agreed = 55;
        a.issuedAt = uint64(vm.getBlockTimestamp());
        a.expiresAt = uint64(vm.getBlockTimestamp() + 1 days);
    }

    function _signWith(uint256 key, Tree t, OracleV2.OracleAttestation memory a) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, t.attestationDigest(a));
        return abi.encodePacked(r, s, v);
    }

    function _sign(Tree t, OracleV2.OracleAttestation memory a) internal view returns (bytes memory) {
        return _signWith(KEY, t, a);
    }

    /// @dev Wish IDs n, n-1, ..., 1: a ranking that is not in ascending ID order.
    function _descending(uint256 n) internal pure returns (bytes32[] memory result) {
        result = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            result[i] = bytes32(n - i);
        }
    }

    function _failure(uint256 k) internal pure returns (bytes32[] memory result) {
        result = new bytes32[](k);
        for (uint256 i; i < k; ++i) {
            result[i] = bytes32(type(uint256).max);
        }
    }

    function _assertSolvent(Tree t) internal view {
        assertEq(address(t).balance, t.giftPool() + t.totalClaimable(), "balance != giftPool + totalClaimable");
    }
}
