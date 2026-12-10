// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";
import {TreeV3Fixture} from "./TreeV3Fixture.sol";

/// @dev Audit finding a610a973: a contract that voids its own expired reservation and takes the next.
contract AttemptSquatter {
    Tree private immutable tree;

    constructor(Tree t) {
        tree = t;
    }

    function hold() external {
        if (tree.activeAttempt() != 0) tree.voidExpiredAttempt();
        tree.startAttempt();
    }
}

/// @notice Attempts, signed results and payout on isolated local trees with a local test signer.
contract TreeV3SettlementTest is TreeV3Fixture {
    Tree tree;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address stranger = makeAddr("stranger");

    event AttemptVoided(uint256 indexed attempt);
    event Settled(uint256 indexed attempt, uint256[] wishIds, uint256 amount);

    function setUp() public {
        tree = _deploy();
        _open(tree);
    }

    function _status(uint256 n) private view returns (Tree.AttemptStatus status) {
        (,,,, status) = tree.attempts(n);
    }

    // --- Audit finding 746ccae3: who may reserve the only attempt --------------------------------

    function testStrangerCannotReserveOrBindTheOnlyAttempt() public {
        _buy(tree, alice, 7, 7, address(0));
        assertEq(tree.giftPool(), 0.017 ether);
        vm.warp(END);

        vm.startPrank(stranger);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.startAttempt();
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.bindGoal(bytes16(keccak256("no such Goal")));
        vm.stopPrank();
        // A buyer and the signer have no more standing than a stranger.
        vm.prank(alice);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.startAttempt();
        vm.prank(vm.addr(KEY));
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.startAttempt();
        assertEq(tree.activeAttempt(), 0);
        assertEq(tree.attemptCount(), 0);
        assertFalse(tree.usedGoalIds(bytes16(keccak256("no such Goal"))));

        // Ten years later the round is still startable by the owner and the gifts are still reserved.
        vm.warp(END + 3650 days);
        vm.roll(26_000_000);
        vm.prank(stranger);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.startAttempt();
        vm.prank(OWNER);
        assertEq(tree.startAttempt(), 1);
        // Binding stays with the starter, which is now always the owner.
        vm.prank(stranger);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.bindGoal(bytes16(uint128(1)));
        vm.prank(OWNER);
        tree.bindGoal(bytes16(uint128(1)));
        assertEq(tree.giftPool(), 0.017 ether);

        // The starter is not the settler: anyone may deliver the signed result.
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(1), 1);
        bytes memory sig = _sign(tree, a);
        vm.prank(stranger);
        tree.settle(a, sig);
        assertEq(tree.claimable(alice), 0.017 ether);
        assertEq(tree.claimable(stranger), 0);
        assertTrue(tree.settled());
        _assertSolvent(tree);
    }

    // --- Audit finding a610a973: unbound reservations cannot be chained --------------------------

    function testUnboundReservationsCannotBeChainedByAnotherCaller() public {
        _buy(tree, alice, 7, 7, address(0));
        AttemptSquatter squatter = new AttemptSquatter(tree);
        for (uint256 h; h < 48; ++h) {
            vm.warp(END + h * 1 hours);
            vm.expectRevert(Tree.Unauthorized.selector);
            squatter.hold();
        }
        assertEq(tree.attemptCount(), 0);
        assertEq(tree.activeAttempt(), 0);

        // The owner abandons a reservation; anyone releases it and the owner gets the next one.
        vm.prank(OWNER);
        tree.startAttempt();
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        squatter.hold(); // not expired yet
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        vm.expectRevert(Tree.Unauthorized.selector);
        squatter.hold(); // the void succeeds inside, the start does not, so the whole call reverts
        assertEq(tree.activeAttempt(), 1);
        vm.prank(stranger);
        tree.voidExpiredAttempt();
        vm.expectRevert(Tree.Unauthorized.selector);
        squatter.hold();
        vm.prank(OWNER);
        assertEq(tree.startAttempt(), 2);
        assertEq(uint256(_status(1)), uint256(Tree.AttemptStatus.Voided));
        assertEq(tree.giftPool(), 0.017 ether);
    }

    function testBindAndVoidBoundariesAtOneHour() public {
        _buy(tree, alice, 0, 1, address(0));
        vm.warp(END);
        vm.prank(OWNER);
        tree.startAttempt();
        // Last second of the half-open window: void is refused, bind is accepted.
        vm.warp(END + 3599);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.voidExpiredAttempt();
        vm.prank(OWNER);
        tree.bindGoal(bytes16(uint128(1)));
        (address starter, uint64 startedAt, uint64 boundAt, bytes16 goal,) = tree.attempts(1);
        assertEq(starter, OWNER);
        assertEq(startedAt, END);
        assertEq(boundAt, END + 3599);
        assertEq(goal, bytes16(uint128(1)));
        // A bound Goal cannot be replaced.
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.bindGoal(bytes16(uint128(2)));

        // A second tree: at start + 3600 bind is refused and void is accepted.
        Tree other = _deploy();
        _open(other);
        _buy(other, alice, 0, 1, address(0));
        vm.warp(END);
        vm.prank(OWNER);
        other.startAttempt();
        vm.warp(END + 3600);
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        other.bindGoal(bytes16(uint128(1)));
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        other.bindGoal(bytes16(0));
        vm.expectEmit(true, true, true, true, address(other));
        emit AttemptVoided(1);
        other.voidExpiredAttempt();
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        other.voidExpiredAttempt();
        assertEq(other.activeAttempt(), 0);
    }

    // --- Reserved gifts, delays, authenticated failure and retry ---------------------------------

    function testBoundAttemptHasNoTimeOnlyExpiryAndGiftsStayReserved() public {
        _buy(tree, alice, 0, 7, address(0));
        _buy(tree, bob, 1, 7, alice);
        uint256 pool = tree.giftPool();
        assertEq(pool, 0.029 ether);
        _startAndBind(tree, bytes16(uint128(1)));

        uint256[4] memory waits = [uint256(1 hours), 14 days, 365 days, 3650 days];
        for (uint256 i; i < waits.length; ++i) {
            vm.warp(END + waits[i]);
            vm.prank(stranger);
            vm.expectRevert(Tree.SettlementUnavailable.selector);
            tree.voidExpiredAttempt();
            vm.prank(OWNER);
            vm.expectRevert(Tree.SettlementUnavailable.selector);
            tree.voidExpiredAttempt();
            vm.prank(OWNER);
            vm.expectRevert(Tree.SettlementUnavailable.selector);
            tree.startAttempt();
            assertEq(tree.activeAttempt(), 1);
            assertEq(tree.giftPool(), pool);
        }
        // Fee and referral claims during the delay do not touch the reserve.
        vm.prank(OWNER);
        tree.claim();
        vm.prank(alice);
        tree.claim();
        assertEq(tree.giftPool(), pool);
        assertEq(address(tree).balance, pool);

        // A verdict signed after the delay for the same bound Goal still settles.
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(2), 9);
        tree.settle(a, _sign(tree, a));
        assertEq(tree.claimable(alice), pool / 2);
        assertEq(tree.claimable(bob), pool / 2);
        assertEq(uint256(_status(1)), uint256(Tree.AttemptStatus.Settled));
        _assertSolvent(tree);
    }

    function testAuthenticatedFailureKeepsGiftsReservedForARetry() public {
        _buy(tree, alice, 0, 7, address(0));
        _buy(tree, bob, 1, 7, address(0));
        uint256 pool = tree.giftPool();
        _startAndBind(tree, bytes16(uint128(1)));

        // An unsigned or wrongly signed failure does nothing.
        OracleV2.OracleAttestation memory failure = _attest(tree, _failure(2), 11);
        bytes memory forged = _signWith(0xBAD, tree, failure);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(failure, forged);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(failure, "");
        // A mixed sentinel is not a failure.
        bytes32[] memory mixed = _failure(2);
        mixed[0] = bytes32(uint256(1));
        OracleV2.OracleAttestation memory bad = _attest(tree, mixed, 12);
        bytes memory badSig = _sign(tree, bad);
        vm.expectRevert(Tree.InvalidWishId.selector);
        tree.settle(bad, badSig);
        assertEq(tree.activeAttempt(), 1);

        // The signed all-ff result, delivered by anyone, ends the attempt and pays nobody.
        bytes memory failureSig = _sign(tree, failure);
        vm.expectEmit(true, true, true, true, address(tree));
        emit AttemptVoided(1);
        vm.prank(stranger);
        tree.settle(failure, failureSig);
        assertEq(tree.activeAttempt(), 0);
        assertFalse(tree.settled());
        assertEq(tree.giftPool(), pool);
        assertEq(tree.claimable(alice) + tree.claimable(bob), 0);
        assertEq(uint256(_status(1)), uint256(Tree.AttemptStatus.Voided));
        assertEq(tree.attemptRequestIds(1), bytes32(uint256(11)));
        assertTrue(tree.usedRequestIds(bytes32(uint256(11))));
        // Delivering the failure gives the deliverer nothing: only the owner can take the retry.
        vm.prank(stranger);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.startAttempt();

        // Retry after a long delay with a new attempt and a new Goal.
        vm.warp(END + 200 days);
        vm.startPrank(OWNER);
        assertEq(tree.startAttempt(), 2);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.bindGoal(bytes16(uint128(1))); // the failed Goal cannot be bound again
        tree.bindGoal(bytes16(uint128(2)));
        vm.stopPrank();
        // The old failure cannot end the new attempt, with its old or a fresh request ID.
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(failure, failureSig);
        failure.requestId = bytes32(uint256(13));
        failure.issuedAt = uint64(vm.getBlockTimestamp());
        failure.expiresAt = uint64(vm.getBlockTimestamp() + 1 days);
        bytes memory resigned = _sign(tree, failure);
        vm.expectRevert(Tree.InvalidAttestation.selector); // question hash still names attempt 1
        tree.settle(failure, resigned);
        // A verdict for the new attempt that reuses the consumed request ID is refused.
        OracleV2.OracleAttestation memory verdict = _attest(tree, _descending(2), 11);
        bytes memory verdictSig = _sign(tree, verdict);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(verdict, verdictSig);
        assertEq(tree.giftPool(), pool);

        verdict = _attest(tree, _descending(2), 14);
        tree.settle(verdict, _sign(tree, verdict));
        assertEq(tree.claimable(alice), pool / 2);
        assertEq(tree.claimable(bob), pool / 2);
        assertEq(tree.giftPool(), 0);
        assertEq(tree.attemptRequestIds(2), bytes32(uint256(14)));
        _assertSolvent(tree);
    }

    // --- Tampered and replayed results -----------------------------------------------------------

    function _mutate(OracleV2.OracleAttestation memory a, uint256 field) private pure {
        if (field == 0) a.requestId = bytes32(uint256(a.requestId) + 1);
        else if (field == 1) a.questionHash = bytes32(uint256(a.questionHash) ^ 1);
        else if (field == 2) a.answer = abi.encode(_ascendingPair());
        else if (field == 3) a.figure += 1;
        else if (field == 4) a.toBlock -= 1;
        else if (field == 5) a.fromBlock += 1;
        else if (field == 6) a.blockHash = bytes32(uint256(a.blockHash) ^ 1);
        else if (field == 7) a.panelJobId = bytes32(uint256(a.panelJobId) ^ 1);
        else if (field == 8) a.panelSize += 1;
        else if (field == 9) a.quorum += 1;
        else if (field == 10) a.agreed += 1;
        else if (field == 11) a.issuedAt -= 1;
        else if (field == 12) a.expiresAt += 1;
        else if (field == 13) a.chainId = 8453;
        else a.answerType = 3;
    }

    function _ascendingPair() private pure returns (bytes32[] memory pair) {
        pair = new bytes32[](2);
        pair[0] = bytes32(uint256(1));
        pair[1] = bytes32(uint256(2));
    }

    function testEveryTamperedFieldIsRejected() public {
        _buy(tree, alice, 0, 1, address(0));
        _buy(tree, bob, 1, 1, address(0));
        _startAndBind(tree, bytes16(uint128(1)));
        vm.warp(END + 100); // leaves room to move issuedAt without crossing the bind time
        OracleV2.OracleAttestation memory signed = _attest(tree, _descending(2), 21);
        bytes memory sig = _sign(tree, signed);

        for (uint256 field; field < 15; ++field) {
            OracleV2.OracleAttestation memory a = _attest(tree, _descending(2), 21);
            _mutate(a, field);
            vm.expectRevert(Tree.InvalidAttestation.selector);
            tree.settle(a, sig);
        }
        // Signature tampering: flipped bit, truncated, extended, wrong recovery byte, high-s twin.
        bytes memory flipped = bytes.concat(sig);
        flipped[10] = bytes1(uint8(flipped[10]) ^ 1);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(signed, flipped);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(signed, new bytes(64));
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(signed, bytes.concat(sig, hex"00"));
        (bytes32 r, bytes32 s, uint8 v) = _split(sig);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(signed, abi.encodePacked(r, s, uint8(v - 27)));
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(signed, abi.encodePacked(r, bytes32(SECP256K1_N - uint256(s)), uint8(v == 27 ? 28 : 27)));
        // Signed by the owner or by another key instead of the frozen signer.
        bytes memory otherKey = _signWith(0xB0B, tree, signed);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(signed, otherKey);

        assertFalse(tree.settled());
        assertFalse(tree.usedRequestIds(signed.requestId));
        assertEq(tree.giftPool(), 0.0017 ether);
        // The untampered message and signature settle, so each rejection above was for the tampering.
        tree.settle(signed, sig);
        assertTrue(tree.settled());
    }

    function _split(bytes memory sig) private pure returns (bytes32 r, bytes32 s, uint8 v) {
        assembly ("memory-safe") {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
    }

    function testReplayedResultsAreRejected() public {
        _buy(tree, alice, 0, 1, address(0));
        // A second tree at another address with identical terms, wishes, attempt and Goal.
        Tree twin = _deploy();
        _open(twin);
        _buy(twin, alice, 0, 1, address(0));
        _startAndBind(tree, bytes16(uint128(1)));
        _startAndBind(twin, bytes16(uint128(1)));

        OracleV2.OracleAttestation memory a = _attest(tree, _descending(1), 31);
        bytes memory sig = _sign(tree, a);
        // Another contract: the domain and the binding both name the first tree.
        vm.expectRevert(Tree.InvalidAttestation.selector);
        twin.settle(a, sig);
        OracleV2.OracleAttestation memory rebased = _attest(twin, _descending(1), 31);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        twin.settle(rebased, sig);
        // Another chain.
        vm.chainId(8453);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        vm.chainId(1);
        // Expired.
        uint256 issued = vm.getBlockTimestamp();
        vm.warp(issued + 1 days + 1);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        vm.warp(issued + 1 days);
        vm.expectEmit(true, true, true, true, address(tree));
        uint256[] memory won = new uint256[](1);
        won[0] = 1;
        emit Settled(1, won, 0.00085 ether);
        tree.settle(a, sig);
        // After settlement the same result, and any other, is refused and no attempt can start.
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.settle(a, sig);
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.startAttempt();
        assertEq(tree.claimable(alice), 0.00085 ether);
        assertEq(twin.giftPool(), 0.00085 ether);
        _assertSolvent(tree);
        _assertSolvent(twin);
    }

    function testResultIssuedBeforeBindingOrForAFutureWindowIsRejected() public {
        _buy(tree, alice, 0, 1, address(0));
        vm.warp(END + 50);
        _startAndBind(tree, bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(1), 41);
        a.issuedAt = uint64(END + 49); // before the Goal was bound
        bytes memory sig = _sign(tree, a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        a = _attest(tree, _descending(1), 41);
        a.requestId = bytes32(0);
        sig = _sign(tree, a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        // The window must be historical: toBlock < block.number.
        vm.roll(99);
        a = _attest(tree, _descending(1), 41);
        sig = _sign(tree, a);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);
        vm.roll(100);
        tree.settle(a, sig);
        assertTrue(tree.settled());
    }

    // --- Gas: settlement with the largest accepted terms ----------------------------------------

    function _fill(bytes1 c, uint256 n) private pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i; i < n; ++i) {
            b[i] = c;
        }
        return string(b);
    }

    /// @dev settle() rebuilds the whole question from storage. With the largest terms setJudgingTerms
    /// accepts and 280-byte wishes it must stay far below the mainnet transaction gas cap (EIP-7825),
    /// or a round with those terms could never pay.
    function testSettlementWithLargestTermsFitsTheTransactionGasCap() public {
        Tree big = _deploy();
        Tree.Definition[] memory defs = new Tree.Definition[](16);
        for (uint256 i; i < 16; ++i) {
            bytes memory key = bytes(_fill("k", 64));
            key[0] = "c";
            key[1] = bytes1(uint8(48 + i / 10));
            key[2] = bytes1(uint8(48 + i % 10));
            defs[i] = Tree.Definition(string(key), _fill("v", 512));
        }
        vm.startPrank(OWNER);
        big.setJudgingTerms(vm.addr(KEY), 50, 50, 50, _fill("q", 2000), defs);
        big.openSales();
        vm.stopPrank();
        string memory wish = _fill("w", 280);
        vm.deal(alice, 1 ether);
        for (uint16 i; i < 12; ++i) {
            vm.prank(alice);
            big.buy{value: 0.02 ether}(i, 7, 0, wish, address(0));
        }
        _startAndBind(big, bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = _attest(big, _descending(10), 80);
        bytes memory sig = _sign(big, a);
        uint256 before = gasleft();
        big.settle(a, sig);
        uint256 used = before - gasleft();
        emit log_named_uint("settle execution gas, largest terms", used);
        assertLt(used, 16_777_216 / 4);
        assertTrue(big.settled());
        _assertSolvent(big);
    }

    // --- Payout ----------------------------------------------------------------------------------

    function testZeroWishesCannotStartBindOrSettle() public {
        vm.warp(END + 1 days);
        assertEq(tree.wishCount(), 0);
        assertEq(tree.winnerCount(), 0);
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.startAttempt();
        vm.prank(OWNER);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.bindGoal(bytes16(uint128(1)));
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.voidExpiredAttempt();
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.binding();
        OracleV2.OracleAttestation memory a;
        a.requestId = bytes32(uint256(1));
        a.chainId = 1;
        a.answerType = 5;
        a.answer = abi.encode(new bytes32[](0));
        a.panelSize = 50;
        a.quorum = 50;
        a.agreed = 50;
        a.issuedAt = uint64(vm.getBlockTimestamp());
        a.expiresAt = uint64(vm.getBlockTimestamp() + 1 days);
        bytes memory sig = _sign(tree, a);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        tree.settle(a, sig);
        assertFalse(tree.settled());
        assertEq(tree.attemptCount(), 0);
        assertEq(address(tree).balance, 0);
    }

    function testTenDistinctWinnersFromTwelveWithDustToSmallestIds() public {
        // Twelve kind-1 purchases; alice holds wishes 1-6 and 12, bob 7-11. One referral makes dust.
        for (uint16 i; i < 6; ++i) {
            _buy(tree, alice, i, 1, address(0));
        }
        for (uint16 i = 6; i < 11; ++i) {
            _buy(tree, bob, i, 1, address(0));
        }
        _buy(tree, alice, 11, 3, address(0));
        vm.deal(address(this), 1 ether);
        uint256 pool = tree.giftPool();
        assertEq(pool, 11 * 0.00085 ether + 0.00255 ether);
        uint256 aliceBefore = tree.claimable(alice);
        _startAndBind(tree, bytes16(uint128(1)));

        // The panel ranks 12, 11, 10, 9, 8, 7, 6, 5, 4, 2: wishes 1 and 3 lose.
        bytes32[] memory ranking = new bytes32[](10);
        uint256[10] memory order = [uint256(12), 11, 10, 9, 8, 7, 6, 5, 4, 2];
        for (uint256 i; i < 10; ++i) {
            ranking[i] = bytes32(order[i]);
        }
        // Eleven or nine entries are not a result for twelve wishes.
        OracleV2.OracleAttestation memory wrong = _attest(tree, _descending(11), 50);
        bytes memory wrongSig = _sign(tree, wrong);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(wrong, wrongSig);
        wrong = _attest(tree, _descending(9), 50);
        wrongSig = _sign(tree, wrong);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(wrong, wrongSig);
        // Ten entries with a repeat or an unknown ID are refused.
        ranking[9] = bytes32(uint256(4));
        wrong = _attest(tree, ranking, 50);
        wrongSig = _sign(tree, wrong);
        vm.expectRevert(Tree.DuplicateWish.selector);
        tree.settle(wrong, wrongSig);
        ranking[9] = bytes32(uint256(13));
        wrong = _attest(tree, ranking, 50);
        wrongSig = _sign(tree, wrong);
        vm.expectRevert(Tree.InvalidWishId.selector);
        tree.settle(wrong, wrongSig);
        ranking[9] = bytes32(uint256(0));
        wrong = _attest(tree, ranking, 50);
        wrongSig = _sign(tree, wrong);
        vm.expectRevert(Tree.InvalidWishId.selector);
        tree.settle(wrong, wrongSig);
        ranking[9] = bytes32(uint256(2));

        OracleV2.OracleAttestation memory a = _attest(tree, ranking, 50);
        tree.settle(a, _sign(tree, a));

        uint256[] memory won = tree.winners();
        uint256[10] memory ascending = [uint256(2), 4, 5, 6, 7, 8, 9, 10, 11, 12];
        assertEq(won.length, 10);
        for (uint256 i; i < 10; ++i) {
            assertEq(won[i], ascending[i]);
        }
        // pool = 0.0119 ETH = 10 * 1_190_000_000_000_000 exactly; force dust with a second round below.
        uint256 share = pool / 10;
        assertEq(pool % 10, 0);
        assertEq(tree.claimable(alice) - aliceBefore, 5 * share); // wishes 2, 4, 5, 6 and 12
        assertEq(tree.claimable(bob), 5 * share); // wishes 7-11
        assertEq(tree.giftPool(), 0);
        assertEq(tree.totalGiftContributed(), pool);
        _assertSolvent(tree);
    }

    function testDustGoesOneWeiEachToTheSmallestWinningIds() public {
        // Three wishes share 0.0023 ETH: 2_300_000_000_000_000 = 3 * 766_666_666_666_666 + 2.
        _buy(tree, alice, 0, 1, address(0)); // wish 1
        _buy(tree, bob, 1, 1, address(0)); // wish 2
        _buy(tree, stranger, 2, 1, alice); // wish 3, referral leaves 0.0006 in gifts
        uint256 pool = tree.giftPool();
        assertEq(pool, 0.0023 ether);
        assertEq(pool % 3, 2);
        _startAndBind(tree, bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = _attest(tree, _descending(3), 60); // ranking 3, 2, 1
        tree.settle(a, _sign(tree, a));
        // The dust follows ascending wish ID, not the panel's ranking.
        assertEq(tree.claimable(alice), pool / 3 + 1 + 0.00025 ether);
        assertEq(tree.claimable(bob), pool / 3 + 1);
        assertEq(tree.claimable(stranger), pool / 3);
        assertEq(tree.totalClaimable(), address(tree).balance);
        uint256 before = stranger.balance;
        vm.prank(stranger);
        tree.claim();
        assertEq(stranger.balance, before + pool / 3);
        _assertSolvent(tree);
    }

    /// @dev One settlement credits min(10, N) distinct wish IDs, pool/K each plus one wei to the
    /// smallest IDs, and a wallet holding several winning wishes accumulates them.
    function testFuzzSettlementCreditsMinTenDistinctWishes(uint256 seed, uint8 count) public {
        uint256 n = bound(count, 1, 24);
        address[3] memory authors = [alice, bob, stranger];
        address[] memory authorOf = new address[](n + 1);
        for (uint256 i = 1; i <= n; ++i) {
            address author = authors[uint256(keccak256(abi.encode(seed, i))) % 3];
            authorOf[i] = author;
            // Odd purchases use a referrer when it is eligible, which leaves odd gift amounts.
            _buy(tree, author, uint16(i), uint8(1 + uint256(keccak256(abi.encode(seed, i, "kind"))) % 7), alice);
        }
        uint256 k = n < 10 ? n : 10;
        assertEq(tree.winnerCount(), k);
        uint256 pool = tree.giftPool();
        uint256[3] memory beforeCredit = [tree.claimable(alice), tree.claimable(bob), tree.claimable(stranger)];

        // A seeded permutation of 1..n; its first k entries are the panel's ranking.
        uint256[] memory order = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            order[i] = i + 1;
        }
        for (uint256 i = n - 1; i > 0; --i) {
            uint256 j = uint256(keccak256(abi.encode(seed, "shuffle", i))) % (i + 1);
            (order[i], order[j]) = (order[j], order[i]);
        }
        bytes32[] memory ranking = new bytes32[](k);
        uint256[] memory sorted = new uint256[](k);
        for (uint256 i; i < k; ++i) {
            ranking[i] = bytes32(order[i]);
            uint256 j = i;
            while (j > 0 && sorted[j - 1] > order[i]) {
                sorted[j] = sorted[j - 1];
                --j;
            }
            sorted[j] = order[i];
        }

        _startAndBind(tree, bytes16(uint128(1)));
        OracleV2.OracleAttestation memory a = _attest(tree, ranking, 70);
        tree.settle(a, _sign(tree, a));

        uint256[3] memory expected;
        uint256 paid;
        uint256[] memory won = tree.winners();
        assertEq(won.length, k);
        for (uint256 i; i < k; ++i) {
            assertEq(won[i], sorted[i]);
            if (i > 0) assertGt(won[i], won[i - 1]);
            uint256 amount = pool / k + (i < pool % k ? 1 : 0);
            paid += amount;
            address author = authorOf[sorted[i]];
            expected[author == alice ? 0 : author == bob ? 1 : 2] += amount;
        }
        assertEq(paid, pool, "the whole pool is credited, dust included");
        assertEq(tree.claimable(alice) - beforeCredit[0], expected[0]);
        assertEq(tree.claimable(bob) - beforeCredit[1], expected[1]);
        assertEq(tree.claimable(stranger) - beforeCredit[2], expected[2]);
        assertEq(tree.giftPool(), 0);
        assertEq(tree.totalClaimable(), address(tree).balance);

        // Every credit can be pulled and the contract ends empty.
        address[4] memory payees = [alice, bob, stranger, OWNER];
        for (uint256 i; i < 4; ++i) {
            if (tree.claimable(payees[i]) == 0) continue;
            vm.prank(payees[i]);
            tree.claim();
        }
        assertEq(address(tree).balance, 0);
        assertEq(tree.totalClaimable(), 0);
    }

    // --- Review finding 73b782b7: more than half of the attested panel must have agreed ----------

    function _panel(OracleV2.OracleAttestation memory a, uint16 panel, uint16 quorum, uint16 agreed)
        private
        view
        returns (bytes memory)
    {
        a.panelSize = panel;
        a.quorum = quorum;
        a.agreed = agreed;
        return _sign(tree, a);
    }

    function _twelveBound() private returns (uint256 pool) {
        for (uint16 i; i < 12; ++i) {
            _buy(tree, address(uint160(0xC000 + i)), i, 1, address(0));
        }
        pool = tree.giftPool();
        _startAndBind(tree, bytes16(uint128(1)));
    }

    /// @dev The panel size and quorum come from the request, which any party can buy for this contract.
    /// Frozen terms of 50/50/50 must not let 50 of 100 seats move the pool or void the owner's attempt.
    function testHalfOfTheAttestedPanelNeitherSettlesNorVoids() public {
        uint256 pool = _twelveBound();
        assertEq(pool, 12 * 0.00085 ether);

        OracleV2.OracleAttestation memory verdict = _attest(tree, _descending(10), 91);
        bytes memory sig = _panel(verdict, 100, 50, 50);
        vm.prank(stranger);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(verdict, sig);

        OracleV2.OracleAttestation memory failure = _attest(tree, _failure(10), 92);
        sig = _panel(failure, 100, 50, 50);
        vm.prank(stranger);
        vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(failure, sig);

        assertFalse(tree.settled());
        assertEq(tree.giftPool(), pool);
        assertEq(tree.activeAttempt(), 1);
        assertEq(uint8(_status(1)), uint8(Tree.AttemptStatus.Active));
        assertFalse(tree.usedRequestIds(verdict.requestId));
        assertFalse(tree.usedRequestIds(failure.requestId));

        // One seat more than half is a majority: 51 of 100 voids or settles, as do 50 of 99 and 50 of 50.
        uint256 state = vm.snapshotState();
        sig = _panel(failure, 100, 50, 51);
        tree.settle(failure, sig);
        assertEq(uint8(_status(1)), uint8(Tree.AttemptStatus.Voided));
        assertEq(tree.giftPool(), pool);
        vm.revertToState(state);

        uint16[3][4] memory accepted =
            [[uint16(100), 50, 51], [uint16(100), 51, 51], [uint16(99), 50, 50], [uint16(50), 50, 50]];
        for (uint256 i; i < accepted.length; ++i) {
            state = vm.snapshotState();
            sig = _panel(verdict, accepted[i][0], accepted[i][1], accepted[i][2]);
            tree.settle(verdict, sig);
            assertTrue(tree.settled());
            assertEq(tree.giftPool(), 0);
            assertEq(tree.totalClaimable(), 12 * 0.001 ether);
            _assertSolvent(tree);
            vm.revertToState(state);
        }
        assertFalse(tree.settled());
    }

    function testFuzzOnlyAMajorityOfTheAttestedPanelAboveTheFrozenFloorsSettles(
        uint16 panel,
        uint16 quorum,
        uint16 agreed,
        bool failed
    ) public {
        panel = uint16(bound(panel, 45, 105));
        quorum = uint16(bound(quorum, 45, 105));
        agreed = uint16(bound(agreed, 45, 105));
        // Within the 50..100 limits the majority rule excludes one point, half of a full panel: visit it often.
        if (agreed % 4 == 0) (panel, quorum, agreed) = (100, 50, 50);
        uint256 pool = _twelveBound();
        bool valid = panel >= 50 && quorum >= 50 && agreed >= quorum && agreed <= panel && panel <= 100
            && uint256(agreed) * 2 > panel;

        OracleV2.OracleAttestation memory a = _attest(tree, failed ? _failure(10) : _descending(10), 93);
        bytes memory sig = _panel(a, panel, quorum, agreed);
        if (!valid) vm.expectRevert(Tree.InvalidAttestation.selector);
        tree.settle(a, sig);

        assertEq(tree.settled(), valid && !failed);
        assertEq(tree.activeAttempt(), valid ? 0 : 1);
        assertEq(tree.giftPool(), valid && !failed ? 0 : pool);
        assertEq(tree.usedRequestIds(a.requestId), valid);
        _assertSolvent(tree);
    }
}
