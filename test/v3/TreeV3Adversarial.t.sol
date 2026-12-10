// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";
import {TreeV3Fixture} from "./TreeV3Fixture.sol";

/// @notice Failure cases use authentic local signatures when testing payload validation, so a bad
/// signature cannot mask a broken ID, canonical encoding, panel, or replay check.
contract TreeV3AdversarialTest is TreeV3Fixture {
    Tree private tree;
    address private alice = makeAddr("adversarial alice");
    address private bob = makeAddr("adversarial bob");

    function setUp() public {
        tree = _deploy();
    }

    function _round(uint256 wishes) private {
        _open(tree);
        for (uint16 i; i < wishes; ++i) {
            _buy(tree, i % 2 == 0 ? alice : bob, i, uint8(i % 7 + 1), address(0));
        }
        _startAndBind(tree, bytes16(keccak256("local adversarial goal")));
    }

    function _unchangedAfterRejectedResult(OracleV2.OracleAttestation memory a, bytes4 error) private {
        bytes32 snapshot = tree.snapshotHash();
        uint256 pool = tree.giftPool();
        uint256 credit = tree.totalClaimable();
        uint256 held = address(tree).balance;
        uint256 attempt = tree.activeAttempt();
        bytes memory sig = _sign(tree, a);
        vm.expectRevert(error);
        tree.settle(a, sig);
        assertEq(tree.snapshotHash(), snapshot);
        assertEq(tree.giftPool(), pool);
        assertEq(tree.totalClaimable(), credit);
        assertEq(address(tree).balance, held);
        assertEq(tree.activeAttempt(), attempt);
        assertFalse(tree.usedRequestIds(a.requestId), "rejected result consumed the request");
        assertEq(tree.attemptRequestIds(attempt), bytes32(0));
        assertFalse(tree.settled());
        assertEq(tree.winners().length, 0);
        (,,,, Tree.AttemptStatus status) = tree.attempts(attempt);
        assertEq(uint8(status), uint8(Tree.AttemptStatus.Active));
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzzDuplicateAtAnyTwoPositionsIsAtomic(uint8 first, uint8 second, uint256 rotation) public {
        _round(12);
        uint256 i = bound(first, 0, 9);
        uint256 j = (i + bound(second, 1, 9)) % 10;
        bytes32[] memory ids = new bytes32[](10);
        for (uint256 p; p < 10; ++p) {
            ids[p] = bytes32((rotation % 12 + p) % 12 + 1);
        }
        bytes32 original = ids[j];
        ids[j] = ids[i];
        OracleV2.OracleAttestation memory a = _attest(tree, ids, 71);
        _unchangedAfterRejectedResult(a, Tree.DuplicateWish.selector);
        ids[j] = original;
        a.answer = abi.encode(ids);
        tree.settle(a, _sign(tree, a)); // Same unconsumed request can be corrected.
        assertTrue(tree.usedRequestIds(bytes32(uint256(71))));
        assertEq(tree.winners().length, 10);
        _assertSolvent(tree);
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzzOutOfRangeAndMixedFailureSentinelNeverConsumeRequest(uint8 countSeed, uint8 position, uint256 bad)
        public
    {
        uint256 n = bound(countSeed, 2, 12);
        _round(n);
        uint256 k = n < 10 ? n : 10;
        bytes32[] memory ids = _descending(k);
        uint256 index = bound(position, 0, k - 1);
        uint256 invalid = bad % 3 == 0 ? 0 : bad % 3 == 1 ? n + 1 : type(uint256).max;
        ids[index] = bytes32(invalid);
        OracleV2.OracleAttestation memory a = _attest(tree, ids, 72);
        _unchangedAfterRejectedResult(a, Tree.InvalidWishId.selector);
        a.answer = abi.encode(_descending(k));
        tree.settle(a, _sign(tree, a));
        _assertSolvent(tree);
    }

    function testSignedNonCanonicalAnswersAreRejectedWithoutPanicOrConsumption() public {
        _round(3);
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(3), 73);
        bytes[] memory malformed = new bytes[](10);
        malformed[0] = "";
        malformed[1] = new bytes(31);
        malformed[2] = new bytes(63);
        malformed[3] = abi.encode(_descending(2));
        malformed[4] = abi.encode(_descending(4));
        malformed[5] = bytes.concat(a.answer, hex"00");
        malformed[6] = abi.encode(uint256(0), uint256(3), uint256(1), uint256(2), uint256(3));
        malformed[7] = abi.encode(uint256(64), uint256(3), uint256(1), uint256(2), uint256(3));
        malformed[8] = abi.encode(uint256(32), type(uint256).max, uint256(1), uint256(2), uint256(3));
        malformed[9] = abi.encode(uint256(32), uint256(2), uint256(1), uint256(2), uint256(3));
        for (uint256 i; i < malformed.length; ++i) {
            a.answer = malformed[i];
            _unchangedAfterRejectedResult(a, Tree.InvalidAttestation.selector);
        }
        a.answer = abi.encode(_descending(3));
        tree.settle(a, _sign(tree, a));
        assertTrue(tree.settled());
    }

    function testTerminalFailureRequiresExactlyKAuthenticatedWords() public {
        _round(3);
        OracleV2.OracleAttestation memory a = _attest(tree, _failure(2), 74);
        _unchangedAfterRejectedResult(a, Tree.InvalidAttestation.selector);
        a.answer = abi.encode(_failure(4));
        _unchangedAfterRejectedResult(a, Tree.InvalidAttestation.selector);
        a.answer = abi.encode(_failure(3));
        bytes memory forged = _signWith(0xBAD, tree, a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, forged);
        uint256 pool = tree.giftPool();
        tree.settle(a, _sign(tree, a));
        assertEq(tree.giftPool(), pool);
        assertFalse(tree.settled());
        assertEq(tree.activeAttempt(), 0);
        assertEq(tree.attemptRequestIds(1), a.requestId);
        assertTrue(tree.usedRequestIds(a.requestId));
        assertEq(tree.winners().length, 0);
    }

    function testExpiredFailureCanBeRenewedAndConsumedRequestCannotBeReissuedForRetry() public {
        _round(1);
        OracleV2.OracleAttestation memory failure = _attest(tree, _failure(1), 75);
        bytes memory oldSignature = _sign(tree, failure);
        uint256 boundAttempt = tree.activeAttempt();
        uint256 pool = tree.giftPool();
        vm.warp(uint256(failure.expiresAt) + 1);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(failure, oldSignature);
        assertEq(tree.activeAttempt(), boundAttempt);
        assertEq(tree.giftPool(), pool);
        assertFalse(tree.usedRequestIds(failure.requestId));
        failure.issuedAt = uint64(vm.getBlockTimestamp());
        failure.expiresAt = failure.issuedAt; // Both signature endpoints are inclusive.
        tree.settle(failure, _sign(tree, failure));
        _startAndBind(tree, bytes16(keccak256("retry goal")));
        // Even a fresh authentic signature for the new attempt cannot reuse a consumed request ID.
        OracleV2.OracleAttestation memory retry = _attest(tree, _descending(1), 75);
        bytes memory signature = _sign(tree, retry);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(retry, signature);
        assertEq(tree.attemptRequestIds(2), bytes32(0));
        assertEq(tree.giftPool(), pool);
        retry.requestId = bytes32(uint256(76));
        tree.settle(retry, _sign(tree, retry));
        assertEq(tree.claimable(alice), pool);
        assertEq(tree.attemptRequestIds(1), bytes32(uint256(75)));
        assertEq(tree.attemptRequestIds(2), bytes32(uint256(76)));
    }

    function testSignedPanelCannotFallBelowAnyFrozenMinimum() public {
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.startPrank(OWNER);
        tree.setJudgingTerms(vm.addr(KEY), 80, 60, 70, "stricter frozen quorum", defs);
        tree.openSales();
        vm.stopPrank();
        _buy(tree, alice, 0, 1, address(0));
        _startAndBind(tree, bytes16(keccak256("strict panel")));
        for (uint256 i; i < 3; ++i) {
            OracleV2.OracleAttestation memory a = _attest(tree, _descending(1), 77);
            a.panelSize = i == 0 ? 79 : 80;
            a.quorum = i == 1 ? 59 : 60;
            a.agreed = i == 2 ? 69 : 70;
            _unchangedAfterRejectedResult(a, Tree.InvalidAttestation.selector);
        }
        OracleV2.OracleAttestation memory valid = _attest(tree, _descending(1), 77);
        valid.panelSize = 80;
        valid.quorum = 60;
        valid.agreed = 70;
        tree.settle(valid, _sign(tree, valid));
        assertTrue(tree.settled());
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzzWrongPricesRejectWithoutAwardingAnyWish(uint8 kindSeed, uint96 amountSeed, uint16 slotSeed)
        public
    {
        _open(tree);
        uint8 kind = uint8(bound(kindSeed, 1, 7));
        uint16 slot = uint16(bound(slotSeed, 0, 9999));
        uint256 amount = bound(amountSeed, 0, 1 ether);
        if (amount == tree.price(kind)) ++amount;
        vm.deal(alice, amount);
        vm.prank(alice);
        vm.expectRevert(Tree.WrongPrice.selector);
        tree.buy{value: amount}(slot, kind, 0, "paid wish", address(0));
        assertEq(alice.balance, amount);
        assertEq(tree.wishCount(), 0);
        assertEq(tree.giftPool(), 0);
        assertEq(tree.totalClaimable(), 0);
        assertEq(tree.slotsOf(alice).length, 0);
        _assertSolvent(tree);
    }

    function testByteLengthBoundaryUsesUtf8BytesAndNotCharacters() public {
        _open(tree);
        bytes memory wish = new bytes(280);
        for (uint256 i; i < 140; ++i) {
            wish[2 * i] = 0xc3;
            wish[2 * i + 1] = 0xa9;
        }
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        tree.buy{value: 0.001 ether}(0, 1, 0, string(wish), address(0));
        assertEq(bytes(tree.wishById(1).wish), wish);
        vm.prank(alice);
        vm.expectRevert(Tree.WishTooLong.selector);
        tree.buy{value: 0.001 ether}(1, 1, 0, string(bytes.concat(wish, hex"c3a9")), address(0));
        assertEq(tree.wishCount(), 1);
    }

    function testOwnerCanAccumulateFeesAndDirectReferralWithoutDoubleCounting() public {
        _open(tree);
        _buy(tree, OWNER, 0, 7, OWNER); // Self-referral is ineligible even for the owner.
        assertEq(tree.claimable(OWNER), 0.003 ether);
        _buy(tree, alice, 1, 7, OWNER);
        assertEq(tree.claimable(OWNER), 0.011 ether); // Two 15% fees plus one 25% referral.
        assertEq(tree.giftPool(), 0.029 ether);
        assertEq(tree.totalClaimable(), 0.011 ether);
        _startAndBind(tree, bytes16(keccak256("owner also wins")));
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(2), 78);
        tree.settle(a, _sign(tree, a));
        assertEq(tree.claimable(OWNER), 0.0255 ether);
        assertEq(tree.claimable(alice), 0.0145 ether);
        uint256 before = OWNER.balance;
        vm.prank(OWNER);
        tree.claim();
        assertEq(OWNER.balance, before + 0.0255 ether);
        _assertSolvent(tree);
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzzPagesUsePurchaseOrderAndSaturateWithoutOverflow(uint8 countSeed, uint256 start, uint256 limit)
        public
    {
        uint256 n = bound(countSeed, 1, 24);
        _open(tree);
        for (uint16 i; i < n; ++i) {
            _buy(tree, i % 2 == 0 ? alice : bob, 9999 - i, 1, address(0));
        }
        // Include small page offsets as well as unconstrained uint256 arithmetic boundaries.
        if (start % 2 == 0) start %= n + 2;
        if (limit % 2 == 0) limit %= n + 2;
        Tree.Wish[] memory wishes = tree.wishesPage(start, limit);
        Tree.Ornament[] memory ornaments = tree.ornamentsPage(start, limit);
        uint256 expected = start >= n ? 0 : limit < n - start ? limit : n - start;
        assertEq(wishes.length, expected);
        assertEq(ornaments.length, expected);
        for (uint256 i; i < expected; ++i) {
            uint256 id = start + i + 1;
            assertEq(wishes[i].id, id);
            assertEq(wishes[i].slot, 10000 - id);
            assertEq(wishes[i].author, (id - 1) % 2 == 0 ? alice : bob);
            assertEq(ornaments[i].wishId, id);
            assertEq(ornaments[i].slot, wishes[i].slot);
            assertEq(ornaments[i].owner, wishes[i].author);
        }
        assertEq(tree.wishesPage(type(uint256).max, type(uint256).max).length, 0);
        assertEq(tree.ornamentsPage(0, type(uint256).max).length, n);
    }

    // --- Revision 41290b9: hex-case refusal and the panel-majority floor, checked against a model ----

    /// @dev Independent model of the oracle intake's rewrite: a whole value of 0x and 40 or 64 hex digits is
    /// lowercased. Such a value is refusable exactly when lowercasing would change it.
    function _intakeRewrites(bytes memory b) private pure returns (bool) {
        if ((b.length != 42 && b.length != 66) || b[0] != "0" || b[1] != "x") return false;
        bool changed;
        for (uint256 i = 2; i < b.length; ++i) {
            bytes1 c = b[i];
            bool digit = c >= "0" && c <= "9";
            bool lower = c >= "a" && c <= "f";
            bool upper = c >= "A" && c <= "F";
            if (!digit && !lower && !upper) return false;
            if (upper) changed = true;
        }
        return changed;
    }

    /// forge-config: default.fuzz.runs = 1000
    function testFuzzHexCaseRefusalMatchesTheIntakeRewrite(uint256 seed, uint8 lengthSeed, uint8 place) public {
        uint8[8] memory digits = [39, 40, 41, 63, 64, 65, 40, 64];
        uint256 n = digits[lengthSeed % 8];
        // Mostly hex of either case, occasionally the characters on either side of each hex range.
        bytes memory alphabet = "0123456789abcdefABCDEF0123456789abcdefABCDEF/:@G`g";
        bytes memory b = new bytes(n + 2);
        b[0] = "0";
        b[1] = seed % 31 == 0 ? bytes1("X") : bytes1("x");
        for (uint256 i; i < n; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            b[i + 2] = alphabet[r % 7 == 0 ? r % alphabet.length : r % 44];
        }
        bool refused = _intakeRewrites(b);
        Tree.Definition[] memory defs = new Tree.Definition[](1);
        defs[0] = Tree.Definition("signer", place % 2 == 0 ? string(b) : "v");
        string memory question = place % 2 == 0 ? "q" : string(b);
        vm.prank(OWNER);
        if (refused) vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, question, defs);
        assertEq(tree.oracleSigner(), refused ? address(0) : vm.addr(KEY));
        if (!refused) assertEq(place % 2 == 0 ? tree.judgingDefinitions()[0].value : tree.question(), string(b));
    }

    /// @dev Frozen floors of 50/50/50 cannot be met by two disagreeing answers of one panel: once a majority
    /// failure voids the attempt, the request is consumed and the reserved gifts are untouched.
    function testOnlyOneOfTwoConflictingHalfPanelAnswersCanEverCount() public {
        _round(12);
        uint256 pool = tree.giftPool();
        OracleV2.OracleAttestation memory verdict = _attest(tree, _descending(10), 77);
        verdict.panelSize = 100;
        verdict.agreed = 50;
        _unchangedAfterRejectedResult(verdict, Tree.InvalidAttestation.selector);
        OracleV2.OracleAttestation memory failure = _attest(tree, _failure(10), 78);
        failure.panelSize = 100;
        failure.agreed = 50;
        _unchangedAfterRejectedResult(failure, Tree.InvalidAttestation.selector);
        failure.agreed = 51;
        bytes memory sig = _sign(tree, failure);
        tree.settle(failure, sig);
        (,,,, Tree.AttemptStatus status) = tree.attempts(1);
        assertEq(uint8(status), uint8(Tree.AttemptStatus.Voided));
        assertEq(tree.activeAttempt(), 0);
        assertTrue(tree.usedRequestIds(failure.requestId));
        assertFalse(tree.usedRequestIds(verdict.requestId));
        assertEq(tree.giftPool(), pool);
        assertFalse(tree.settled());
        // The rejected half-panel verdict cannot be revived against the voided attempt.
        verdict.agreed = 51;
        sig = _sign(tree, verdict);
        vm.expectRevert();
        tree.settle(verdict, sig);
        assertEq(tree.giftPool(), pool);
    }
}
