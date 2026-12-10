// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";

contract OracleFixtureVerifier {
    function recover(OracleV2.OracleAttestation calldata a, address target, bytes calldata sig)
        external
        pure
        returns (address)
    {
        return OracleV2.recover(OracleV2.digest(a, 1, target), sig);
    }
}

contract TreeV3Test is Test {
    Tree tree;
    address constant OWNER = 0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    uint256 constant KEY = 123456; // Local test signer only.
    uint256 constant END = 1798761600;

    function setUp() public {
        vm.chainId(1);
        vm.warp(END - 10);
        vm.roll(100);
        tree = new Tree(OWNER);
        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);
        vm.deal(OWNER, 10 ether);
    }

    function configure() private {
        Tree.Definition[] memory defs = new Tree.Definition[](1);
        defs[0] = Tree.Definition("rules", "Score sincerity 40 originality 30 positive impact 30.");
        vm.prank(OWNER);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "Return winning wish IDs.", defs);
    }

    function open() private {
        configure();
        vm.prank(OWNER);
        tree.openSales();
    }

    function buy(address who, uint16 slot, address referrer) private {
        vm.prank(who);
        tree.buy{value: 0.001 ether}(slot, 1, 0, "A wish", referrer);
    }

    function start(bytes16 goal) private {
        vm.warp(END);
        vm.prank(OWNER);
        tree.startAttempt();
        vm.prank(OWNER);
        tree.bindGoal(goal);
    }

    function attestation(bytes32[] memory chosen) private view returns (OracleV2.OracleAttestation memory a) {
        a.requestId = bytes32(uint256(123));
        a.chainId = 1;
        a.answerType = 5;
        a.answer = abi.encode(chosen);
        a.fromBlock = 90;
        a.toBlock = 99;
        a.questionHash = keccak256(bytes(tree.questionDocument(a.fromBlock, a.toBlock)));
        a.blockHash = bytes32(uint256(555));
        a.panelJobId = bytes32(uint256(456));
        a.panelSize = 50;
        a.quorum = 50;
        a.agreed = 50;
        a.issuedAt = uint64(block.timestamp);
        a.expiresAt = uint64(block.timestamp + 1 days);
    }

    function sign(OracleV2.OracleAttestation memory a) private view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, tree.attestationDigest(a));
        return abi.encodePacked(r, s, v);
    }

    function submit(OracleV2.OracleAttestation memory a) private {
        bytes memory sig = sign(a);
        tree.settle(a, sig);
    }

    function ids(uint256 n) private pure returns (bytes32[] memory result) {
        result = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            result[i] = bytes32(n - i);
        }
    }

    function testSize() public view {
        assertLt(address(tree).code.length, 24576);
    }

    function testClosedAndFrozen() public {
        vm.expectRevert(Tree.NotOpen.selector);
        buy(alice, 0, bob);
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.openSales();
        open();
        vm.prank(OWNER);
        vm.expectRevert(Tree.Frozen.selector);
        tree.openSales();
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.prank(OWNER);
        vm.expectRevert(Tree.Frozen.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "new", defs);
        vm.warp(END);
        vm.expectRevert(Tree.NotOpen.selector);
        buy(alice, 0, bob);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        vm.prank(OWNER);
        tree.startAttempt();
    }

    function testBadTerms() public {
        Tree.Definition[] memory defs = new Tree.Definition[](1);
        defs[0] = Tree.Definition("aaa", "value");
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "q", defs);
        defs[0] = Tree.Definition("rules", 'bad"');
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "q", defs);
        defs[0] = Tree.Definition("rules", "good");
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), 49, 49, 49, "q", defs);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "q", defs);
    }

    function testTermsServiceLimits() public {
        Tree.Definition[] memory defs = new Tree.Definition[](1);
        defs[0] = Tree.Definition(repeatX(64), repeatX(512));
        address signer = vm.addr(KEY);

        vm.startPrank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 101, 50, 50, "q", defs);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 100, 51, 50, "q", defs);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 100, 50, 101, "q", defs);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 100, 51, 51, repeatX(2001), defs);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 100, 51, 51, "", defs);
        // Half of the frozen panel is not a majority of it (review finding 73b782b7).
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 100, 50, 50, repeatX(2000), defs);
        tree.setJudgingTerms(signer, 100, 51, 51, repeatX(2000), defs);

        defs[0].value = repeatX(513);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 50, 50, 50, "q", defs);
        defs[0].value = "";
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 50, 50, 50, "q", defs);
        defs[0] = Tree.Definition(repeatX(65), "v");
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 50, 50, 50, "q", defs);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(signer, 50, 50, 50, "q", new Tree.Definition[](17));
        vm.stopPrank();
    }

    function repeatX(uint256 length) private pure returns (string memory) {
        bytes memory result = new bytes(length);
        for (uint256 i; i < length; ++i) {
            result[i] = "x";
        }
        return string(result);
    }

    function testPaidOnlyAndSplits() public {
        open();
        uint256[7] memory prices = tree.prices();
        assertEq(prices[0], 0.001 ether);
        assertEq(prices[1], 0.002 ether);
        assertEq(prices[2], 0.003 ether);
        assertEq(prices[3], 0.005 ether);
        assertEq(prices[4], 0.008 ether);
        assertEq(prices[5], 0.012 ether);
        assertEq(prices[6], 0.02 ether);
        (bool success,) = address(tree).call(abi.encodeWithSignature("submitWish(string)", "free"));
        assertFalse(success);
        (success,) = address(tree).call{value: 1}("");
        assertFalse(success);
        vm.prank(alice);
        vm.expectRevert(Tree.WrongPrice.selector);
        tree.buy(0, 1, 0, "wish", bob);
        vm.prank(alice);
        vm.expectRevert(Tree.EmptyWish.selector);
        tree.buy{value: 0.001 ether}(0, 1, 0, "", bob);
        vm.prank(alice);
        vm.expectRevert(Tree.WishTooLong.selector);
        tree.buy{value: 0.001 ether}(0, 1, 0, string(new bytes(281)), bob);
        vm.expectRevert(Tree.InvalidSlot.selector);
        buy(alice, 10000, bob);
        buy(alice, 0, bob);
        buy(alice, 1, alice);
        buy(bob, 2, alice);
        vm.expectRevert(Tree.SlotTaken.selector);
        buy(bob, 0, alice);
        assertEq(tree.wishCount(), 3);
        assertEq(tree.ornamentCount(), 3);
        assertEq(tree.wishById(1).author, alice);
        assertEq(tree.wishById(2).slot, 1);
        assertEq(tree.ornamentsPage(0, 3)[2].wishId, 3);
        assertEq(tree.giftPool(), 0.0023 ether);
        assertEq(tree.claimable(OWNER), 0.00045 ether);
        assertEq(tree.claimable(alice), 0.00025 ether);
        assertEq(address(tree).balance, tree.giftPool() + tree.totalClaimable());
        vm.prank(OWNER);
        tree.claim();
        assertEq(address(tree).balance, tree.giftPool() + tree.totalClaimable());
        vm.prank(OWNER);
        vm.expectRevert(Tree.NothingToClaim.selector);
        tree.claim();
    }

    function testShortRoundMultiWinRemainder() public {
        open();
        buy(alice, 0, address(0));
        buy(alice, 1, address(0));
        buy(bob, 2, alice);
        uint256 pool = tree.giftPool();
        bytes32 snap = tree.snapshotHash();
        start(bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = attestation(ids(3));
        submit(a);
        assertTrue(tree.settled());
        assertEq(tree.giftPool(), 0);
        assertEq(tree.snapshotHash(), snap);
        assertEq(tree.claimable(alice), 2 * (pool / 3) + 2 + 0.00025 ether);
        assertEq(tree.claimable(bob), pool / 3);
        assertEq(tree.winners()[0], 1);
        assertEq(tree.totalClaimable(), address(tree).balance);
        bytes memory sig = sign(a);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.settle(a, sig);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        vm.prank(OWNER);
        tree.startAttempt();
        uint256 before = alice.balance;
        uint256 owed = tree.claimable(alice);
        vm.prank(alice);
        tree.claim();
        assertEq(alice.balance, before + owed);
    }

    function testTenOfEleven() public {
        open();
        for (uint16 i; i < 11; ++i) {
            buy(alice, i, address(0));
        }
        uint256 pool = tree.giftPool();
        start(bytes16(uint128(1)));
        submit(attestation(ids(10)));
        assertEq(tree.winners().length, 10);
        assertEq(tree.claimable(alice), pool);
    }

    function testUnboundTimeoutSignedFailureAndRetry() public {
        open();
        buy(alice, 0, address(0));
        uint256 pool = tree.giftPool();
        vm.warp(END);
        vm.prank(OWNER);
        tree.startAttempt();
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        vm.prank(OWNER);
        tree.startAttempt();
        vm.prank(alice);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.bindGoal(bytes16(uint128(1)));
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.voidExpiredAttempt();
        vm.warp(END + 1 hours);
        tree.voidExpiredAttempt();
        vm.prank(OWNER);
        tree.startAttempt();
        vm.prank(OWNER);
        tree.bindGoal(bytes16(uint128(1)));
        bytes32[] memory voidIds = new bytes32[](1);
        voidIds[0] = bytes32(type(uint256).max);
        OracleV2.OracleAttestation memory a = attestation(voidIds);
        submit(a);
        assertTrue(tree.usedRequestIds(a.requestId));
        assertEq(tree.attemptRequestIds(2), a.requestId);
        assertEq(tree.attemptRequestIds(1), bytes32(0));
        assertEq(tree.activeAttempt(), 0);
        vm.prank(OWNER);
        tree.startAttempt();
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        vm.prank(OWNER);
        tree.bindGoal(bytes16(uint128(1)));
        vm.prank(OWNER);
        tree.bindGoal(bytes16(uint128(2)));
        bytes memory sig = sign(a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        a.requestId = bytes32(uint256(125));
        reject(a); // A fresh request ID does not make the old question valid.
        assertEq(tree.giftPool(), pool);
        (,,, bytes16 firstGoal, Tree.AttemptStatus firstStatus) = tree.attempts(1);
        assertEq(firstGoal, bytes16(0));
        assertEq(uint256(firstStatus), uint256(Tree.AttemptStatus.Voided));
        (,,, bytes16 failedGoal, Tree.AttemptStatus failedStatus) = tree.attempts(2);
        assertEq(failedGoal, bytes16(uint128(1)));
        assertEq(uint256(failedStatus), uint256(Tree.AttemptStatus.Voided));

        a = attestation(ids(1));
        reject(a); // A consumed request cannot be reused even with a newly signed question.
        a.requestId = bytes32(uint256(124));
        submit(a);
        assertEq(tree.attemptRequestIds(3), a.requestId);
        assertEq(tree.claimable(alice), pool);
    }

    function testFreshVerdictAfterFourteenDays() public {
        open();
        buy(alice, 0, address(0));
        uint256 pool = tree.giftPool();
        start(bytes16(uint128(1)));
        vm.warp(END + 15 days);
        vm.prank(bob);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.voidExpiredAttempt();
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.voidExpiredAttempt();
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        vm.prank(OWNER);
        tree.startAttempt();
        assertEq(tree.activeAttempt(), 1);
        assertEq(tree.giftPool(), pool);
        submit(attestation(ids(1)));
        assertEq(tree.claimable(alice), pool);
        (,,,, Tree.AttemptStatus status) = tree.attempts(1);
        assertEq(uint256(status), uint256(Tree.AttemptStatus.Settled));
    }

    function testExpiredSignatureCanBeRenewedForSameRequestAndJob() public {
        open();
        buy(alice, 0, address(0));
        uint256 pool = tree.giftPool();
        start(bytes16(uint128(1)));
        OracleV2.OracleAttestation memory original = attestation(ids(1));
        bytes memory expired = sign(original);
        vm.warp(END + 30 days);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(original, expired);
        assertFalse(tree.usedRequestIds(original.requestId));
        assertEq(tree.attemptRequestIds(1), bytes32(0));
        assertEq(tree.activeAttempt(), 1);
        assertEq(tree.giftPool(), pool);

        OracleV2.OracleAttestation memory renewed = attestation(ids(1));
        assertEq(renewed.requestId, original.requestId);
        assertEq(renewed.panelJobId, original.panelJobId);
        assertEq(renewed.questionHash, original.questionHash);
        assertEq(renewed.answer, original.answer);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(renewed, expired);
        submit(renewed);
        assertTrue(tree.usedRequestIds(original.requestId));
        assertEq(tree.claimable(alice), pool);
    }

    function testRejectsMalformedCanonicalAnswerHeader() public {
        open();
        buy(alice, 0, address(0));
        start(bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = attestation(ids(1));
        a.answer = abi.encode(uint256(64), uint256(1), uint256(1));
        reject(a);
        a.answer = abi.encode(uint256(32), uint256(2), uint256(1));
        reject(a);
        a.answer = abi.encode(uint256(32), uint256(0), uint256(1));
        reject(a);
        assertFalse(tree.usedRequestIds(a.requestId));
    }

    function testTamperAndInvalidIds() public {
        open();
        buy(alice, 0, address(0));
        buy(bob, 1, address(0));
        start(bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = attestation(ids(2));
        bytes memory sig = sign(a);
        a.answer = abi.encode(ids(1));
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        a = attestation(ids(2));
        a.agreed = 49;
        sig = sign(a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        a = attestation(ids(2));
        a.questionHash = bytes32(0);
        sig = sign(a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        bytes32[] memory invalid = ids(2);
        invalid[1] = invalid[0];
        a = attestation(invalid);
        sig = sign(a);
        vm.expectRevert(Tree.DuplicateWish.selector);
        tree.settle(a, sig);
        invalid[1] = bytes32(type(uint256).max);
        a = attestation(invalid);
        sig = sign(a);
        vm.expectRevert(Tree.InvalidWishId.selector);
        tree.settle(a, sig);
        assertFalse(tree.usedRequestIds(a.requestId));
        assertFalse(tree.settled());
    }

    function testAttestationConstraints() public {
        open();
        buy(alice, 0, address(0));
        start(bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = attestation(ids(1));
        a.chainId = 8453;
        reject(a);
        a = attestation(ids(1));
        a.answerType = 3;
        reject(a);
        a = attestation(ids(1));
        a.panelSize = 49;
        reject(a);
        a = attestation(ids(1));
        a.quorum = 49;
        reject(a);
        a = attestation(ids(1));
        a.panelSize = 101;
        reject(a);
        a = attestation(ids(1));
        a.panelSize = 51;
        a.quorum = 51;
        reject(a);
        a = attestation(ids(1));
        a.agreed = 51;
        reject(a);
        a = attestation(ids(1));
        a.fromBlock = 100;
        reject(a);
        a = attestation(ids(1));
        a.fromBlock = 91;
        reject(a);
        a = attestation(ids(1));
        a.issuedAt = uint64(block.timestamp + 1);
        reject(a);
        a = attestation(ids(1));
        a.expiresAt = uint64(block.timestamp - 1);
        reject(a);
        a = attestation(ids(1));
        a.answer = abi.encode(ids(2));
        reject(a);
        a = attestation(ids(1));
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, new bytes(65));
        assertFalse(tree.settled());
        assertEq(tree.giftPool(), 0.00085 ether);
    }

    function testQuestionDocumentRejectsReversedWindow() public {
        open();
        buy(alice, 0, address(0));
        start(bytes16(uint128(1)));
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.questionDocument(99, 98);
        assertTrue(bytes(tree.questionDocument(99, 99)).length > 0);
    }

    function reject(OracleV2.OracleAttestation memory a) private {
        bytes memory sig = sign(a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
    }

    function testWorkedQuestion() public {
        open();
        buy(alice, 0, address(0));
        start(bytes16(uint128(1)));
        emit log_string(tree.questionDocument(90, 99));
        emit log_bytes32(keccak256(bytes(tree.questionDocument(90, 99))));
    }

    function testOracleFixture() public {
        OracleV2.OracleAttestation memory a;
        a.requestId = 0x791e367c745744c9b35e7b03b528776600000000000000000000000000000000;
        a.chainId = 1;
        a.questionHash = 0x91a3e491c9dc4a399bbc418154f1bdeea77713bd81914d8bfee20e14cbb39944;
        a.answerType = 3;
        a.answer = hex"0000000000000000000000000000000000000000000000000cf1ad41d04ce7e1";
        a.figure = 932717096021583841;
        a.fromBlock = 26594892;
        a.toBlock = 26595190;
        a.blockHash = 0x9e958bb4ee5f21d67870ef6c5a0a847c61e61d3d5065c217572cb5dd0b21ef55;
        a.panelJobId = 0xa49d4b92c7674ae1abc0655b7d518d2300000000000000000000000000000000;
        a.panelSize = 100;
        a.quorum = 51;
        a.agreed = 51;
        a.issuedAt = 1796850385;
        a.expiresAt = 1796936785;
        bytes memory sig =
            hex"ebc5d6137b3e9c0309c37c0d4c1d06a41bf5a42a39940b82133cfd5780f6189368c9dca2f4772ef1b86cf1c3ee33a1ebf2ee7dbffe687417e00d3575cd3776071c";
        OracleFixtureVerifier verifier = new OracleFixtureVerifier();
        address target = address(bytes20(hex"014dabf6f940c9c383d9ef48636f70d842f65d7a"));
        address signer = address(bytes20(hex"5598aa9146215bc13eb26f2c692ad1461fd32982"));
        assertEq(verifier.recover(a, target, sig), signer);
        assertNotEq(verifier.recover(a, address(tree), sig), signer);
    }
}
