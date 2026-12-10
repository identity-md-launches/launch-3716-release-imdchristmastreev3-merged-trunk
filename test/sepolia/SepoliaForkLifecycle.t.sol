// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IImdChristmasTreeV1 as V1} from "./IImdChristmasTreeV1.sol";

contract SepoliaForkLifecycleTest is Test {
    uint256 private constant FORK_BLOCK = 12_293_923;
    uint256 private constant SEPOLIA = 11_155_111;
    bytes32 private constant FORK_HASH = 0x43cf31439c0ce8a6626fc233b57a41b665fc0a5f05ab424de7ab71f2034489fc;
    bytes32 private constant RUNTIME_HASH = 0xd9b4cb446c250276298d950e342e7cf2d8b3cc9672eb79dc2ca62ca719d4cd85;
    address private constant ORIGINAL_OWNER = 0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9;
    V1 private constant TREE = V1(0xFb0c33907d902e7cc49fad5ce36b2eBC95072D6f);

    // Every actor other than the original owner is a deterministic fork fixture.
    address private constant ALICE = address(uint160(uint256(keccak256("sepolia-fork/alice"))));
    address private constant BOB = address(uint160(uint256(keccak256("sepolia-fork/bob"))));
    address private constant FREE_ENTRANT = address(uint160(uint256(keccak256("sepolia-fork/free"))));
    address private constant JUDGE = address(uint160(uint256(keccak256("sepolia-fork/judge"))));

    uint256 private constant ACTOR_FUNDS = 1 ether;
    uint256 private constant ALICE_PRICE = 0.001 ether;
    uint256 private constant BOB_PRICE = 0.002 ether;
    uint256 private constant ALICE_GIFT = 0.00085 ether;
    uint256 private constant BOB_GIFT = 0.0012 ether;
    uint256 private constant GIFTS = ALICE_GIFT + BOB_GIFT;
    uint256 private constant REFERRAL_FEE = 0.0005 ether;
    uint256 private constant OWNER_FEES = 0.00045 ether;
    uint256 private constant WINDOW = 1 days;

    uint16 private constant ALICE_SLOT = 42;
    uint16 private constant BOB_SLOT = 9_999;
    uint24 private constant ALICE_COLOR = 0x00674f;
    uint24 private constant BOB_COLOR = 0xe9bb59;
    string private constant ALICE_WISH = "A warm home";
    string private constant BOB_WISH = "Good news for a friend";
    string private constant FREE_WISH = "A safe journey";

    bool private forkEnabled;
    uint256 private entryDeadline;

    modifier requiresFork() {
        vm.skip(!forkEnabled, "Set IMD_SEPOLIA_FORK_RPC_URL to run the pinned Sepolia suite");
        _;
    }

    function setUp() public {
        string memory rpcUrl = vm.envOr("IMD_SEPOLIA_FORK_RPC_URL", string(""));
        if (bytes(rpcUrl).length == 0) return;

        vm.createSelectFork(rpcUrl, FORK_BLOCK);
        forkEnabled = true;
        assertEq(block.chainid, SEPOLIA, "wrong fork chain");
        assertEq(block.number, FORK_BLOCK, "wrong fork block");
        // BLOCKHASH only reads earlier blocks. Advance the local block number
        // briefly while retaining the fork's original storage and timestamp.
        vm.roll(FORK_BLOCK + 1);
        assertEq(blockhash(FORK_BLOCK), FORK_HASH, "wrong fork block hash");
        vm.roll(FORK_BLOCK);
        assertEq(address(TREE).codehash, RUNTIME_HASH, "unexpected deployed runtime");
        assertEq(TREE.owner(), ORIGINAL_OWNER, "unexpected V1 owner");
        assertEq(TREE.feeBeneficiary(), ORIGINAL_OWNER, "unexpected V1 fee beneficiary");
    }

    function testPublishedV1IsClosedAndUnconfigured() public requiresFork {
        assertFalse(TREE.launched());
        assertEq(TREE.pendingOwner(), address(0));
        assertEq(TREE.deadline(), 0);
        assertEq(TREE.judge(), address(0));
        assertEq(TREE.settlementWindow(), 0);
        assertEq(TREE.settlementEnd(), 0);
        assertEq(uint8(TREE.failureRule()), uint8(V1.FailureRule.RefundBuyers));
        assertFalse(TREE.failureRuleConfigured());
        assertEq(TREE.judgingPolicySha256(), bytes32(0));
        assertEq(TREE.judgingPolicyURI(), "");
        for (uint256 i; i < 10; ++i) {
            assertEq(TREE.winnerSharesBps(i), 0);
        }
        (uint16 slotVersion, bytes32 slotDigest) = TREE.slotData();
        assertEq(slotVersion, 0);
        assertEq(slotDigest, bytes32(0));
        assertEq(TREE.SLOT_COUNT(), 10_000);
        assertEq(TREE.ornamentsPage(0, 1).length, 0);
        assertEq(TREE.wishesPage(0, 1).length, 0);
        assertFalse(TREE.refundsAvailable());
        _assertState(V1.Outcome.Pending, 0, 0, 0, 0);
    }

    function testExactPricesSameSlotRaceReferralAndClaim() public requiresFork {
        _launchLegacyRefundBuyersFixture();
        uint256[7] memory expectedPrices =
            [ALICE_PRICE, BOB_PRICE, 0.003 ether, 0.005 ether, 0.008 ether, 0.012 ether, 0.02 ether];
        uint256[7] memory prices = TREE.prices();
        for (uint8 kind = 1; kind <= 7; ++kind) {
            uint256 price = expectedPrices[kind - 1];
            assertEq(prices[kind - 1], price);
            assertEq(TREE.price(kind), price);
            vm.expectRevert(V1.WrongPrice.selector);
            vm.prank(ALICE);
            TREE.buy{value: price - 1}(ALICE_SLOT, kind, ALICE_COLOR, ALICE_WISH, address(0));
            vm.expectRevert(V1.WrongPrice.selector);
            vm.prank(ALICE);
            TREE.buy{value: price + 1}(ALICE_SLOT, kind, ALICE_COLOR, ALICE_WISH, address(0));
        }
        vm.expectRevert(V1.InvalidKind.selector);
        TREE.price(8);
        vm.expectRevert(V1.InvalidSlot.selector);
        vm.prank(ALICE);
        TREE.buy{value: ALICE_PRICE}(10_000, 1, ALICE_COLOR, ALICE_WISH, address(0));
        _assertState(V1.Outcome.Pending, 0, 0, 0, 0);

        _submitWish(FREE_ENTRANT, 0, FREE_WISH);
        // Both buyers observe the same available slot before either purchase is ordered.
        _assertSlotUnowned(ALICE_SLOT, ALICE);
        _assertSlotUnowned(ALICE_SLOT, BOB);
        _buyAlice();
        _assertState(V1.Outcome.Pending, 1, 2, ALICE_GIFT, 0.00015 ether);
        assertEq(TREE.claimable(ORIGINAL_OWNER), 0.00015 ether);
        assertEq(TREE.claimable(ALICE), 0);
        assertEq(TREE.treasuryContribution(ALICE), ALICE_GIFT);
        assertEq(ALICE.balance, ACTOR_FUNDS - ALICE_PRICE);
        vm.expectRevert(V1.SlotTaken.selector);
        vm.prank(BOB);
        TREE.buy{value: BOB_PRICE}(ALICE_SLOT, 2, BOB_COLOR, BOB_WISH, ALICE);
        _assertState(V1.Outcome.Pending, 1, 2, ALICE_GIFT, 0.00015 ether);
        assertEq(BOB.balance, ACTOR_FUNDS);
        assertEq(TREE.slotsOf(BOB).length, 0);
        assertFalse(TREE.hasWish(BOB));
        assertEq(TREE.treasuryContribution(BOB), 0);
        assertEq(TREE.claimable(BOB), 0);
        _assertOrnament(0, ALICE_SLOT, ALICE, 1, ALICE_COLOR, ALICE_WISH);
        _assertWish(1, ALICE, ALICE_WISH);

        _buyBob();
        _assertPairPurchases();
        vm.expectRevert(V1.AlreadyEntered.selector);
        vm.prank(FREE_ENTRANT);
        TREE.submitWish("A second free wish");
        vm.expectRevert(V1.AlreadyEntered.selector);
        vm.prank(ALICE);
        TREE.submitWish("A second purchase wish");

        _claim(ALICE, REFERRAL_FEE);
        _assertState(V1.Outcome.Pending, 2, 3, GIFTS, OWNER_FEES);
        _claim(ORIGINAL_OWNER, OWNER_FEES);
        _assertState(V1.Outcome.Pending, 2, 3, GIFTS, 0);
        assertEq(TREE.treasuryContribution(ALICE), ALICE_GIFT);
        assertEq(TREE.treasuryContribution(BOB), BOB_GIFT);
        assertFalse(TREE.refundsAvailable());
    }

    function testOwnerAndJudgePermissionsAndFrozenLegacyPolicy() public requiresFork {
        vm.expectRevert(V1.Unauthorized.selector);
        vm.prank(JUDGE);
        TREE.setDeadline(block.timestamp + 1 days);
        vm.expectRevert(V1.Unauthorized.selector);
        vm.prank(ALICE);
        TREE.launch();
        vm.startPrank(ORIGINAL_OWNER);
        vm.expectRevert(V1.InvalidConfiguration.selector);
        TREE.launch();
        vm.expectRevert(V1.InvalidConfiguration.selector);
        TREE.setJudge(ORIGINAL_OWNER);
        vm.expectRevert(V1.UnsupportedFailureRule.selector);
        TREE.setFailureRule(V1.FailureRule.KeepOpen);
        vm.stopPrank();
        vm.expectRevert(V1.NotOpen.selector);
        vm.prank(FREE_ENTRANT);
        TREE.submitWish(FREE_WISH);
        _assertState(V1.Outcome.Pending, 0, 0, 0, 0);

        _launchLegacyRefundBuyersFixture();
        vm.startPrank(ORIGINAL_OWNER);
        vm.expectRevert(V1.Frozen.selector);
        TREE.setDeadline(entryDeadline + 1 days);
        vm.expectRevert(V1.Frozen.selector);
        TREE.setJudge(ALICE);
        vm.expectRevert(V1.Frozen.selector);
        TREE.setFailureRule(V1.FailureRule.RefundBuyers);
        vm.expectRevert(V1.Frozen.selector);
        TREE.launch();
        vm.stopPrank();

        uint256[10] memory ids;
        vm.expectRevert(V1.SettlementUnavailable.selector);
        vm.prank(JUDGE);
        TREE.settle(ids);
        vm.expectRevert(V1.RefundUnavailable.selector);
        vm.prank(JUDGE);
        TREE.declareShortfall();
        vm.warp(entryDeadline);
        vm.startPrank(ORIGINAL_OWNER);
        vm.expectRevert(V1.Unauthorized.selector);
        TREE.settle(ids);
        vm.expectRevert(V1.Unauthorized.selector);
        TREE.declareShortfall();
        vm.stopPrank();
        assertEq(TREE.owner(), ORIGINAL_OWNER);
        assertEq(TREE.judge(), JUDGE);
        assertEq(TREE.deadline(), entryDeadline);
        assertTrue(TREE.failureRuleConfigured());
        assertEq(uint8(TREE.failureRule()), uint8(V1.FailureRule.RefundBuyers));
        _assertState(V1.Outcome.Pending, 0, 0, 0, 0);
    }

    function testTenWinnerSettlementIncludesFreeAndPurchaseWishes() public requiresFork {
        _launchLegacyRefundBuyersFixture();
        _recordPairAndFreeWish();
        _addFreeWishesThrough(10);
        _assertState(V1.Outcome.Pending, 2, 11, GIFTS, REFERRAL_FEE + OWNER_FEES);

        uint256[10] memory winners = [uint256(3), 0, 1, 2, 4, 5, 6, 8, 9, 10];
        vm.warp(entryDeadline);
        vm.expectRevert(V1.Unauthorized.selector);
        vm.prank(BOB);
        TREE.settle(winners);

        uint256 firstWinner = winners[0];
        winners[0] = 11;
        vm.expectRevert(V1.InvalidWishId.selector);
        vm.prank(JUDGE);
        TREE.settle(winners);
        winners[0] = 0;
        vm.expectRevert(V1.DuplicateWish.selector);
        vm.prank(JUDGE);
        TREE.settle(winners);
        winners[0] = firstWinner;
        _assertState(V1.Outcome.Pending, 2, 11, GIFTS, REFERRAL_FEE + OWNER_FEES);

        vm.expectEmit(false, false, false, true, address(TREE));
        emit V1.Settled(winners, GIFTS);
        vm.prank(JUDGE);
        TREE.settle(winners);
        _assertState(V1.Outcome.Settled, 2, 11, 0, GIFTS + REFERRAL_FEE + OWNER_FEES);
        assertEq(TREE.claimable(_freeAuthor(7)), 0, "unselected wish");
        assertEq(TREE.claimable(ORIGINAL_OWNER), OWNER_FEES);
        assertEq(TREE.treasuryContribution(ALICE), ALICE_GIFT);
        assertEq(TREE.treasuryContribution(BOB), BOB_GIFT);
        assertFalse(TREE.refundsAvailable());
        vm.expectRevert(V1.RefundUnavailable.selector);
        vm.prank(BOB);
        TREE.refund();
        vm.expectRevert(V1.SettlementUnavailable.selector);
        vm.prank(JUDGE);
        TREE.settle(winners);

        uint256 perWinner = GIFTS / 10;
        uint256 outstanding = GIFTS + REFERRAL_FEE + OWNER_FEES;
        for (uint256 i; i < winners.length; ++i) {
            uint256 id = winners[i];
            address author = id == 0 ? FREE_ENTRANT : id == 1 ? ALICE : id == 2 ? BOB : _freeAuthor(id);
            uint256 credit = perWinner + (author == ALICE ? REFERRAL_FEE : 0);
            _claim(author, credit);
            outstanding -= credit;
            _assertState(V1.Outcome.Settled, 2, 11, 0, outstanding);
        }
        _claim(ORIGINAL_OWNER, OWNER_FEES);
        _assertState(V1.Outcome.Settled, 2, 11, 0, 0);
        assertEq(FREE_ENTRANT.balance, ACTOR_FUNDS + perWinner);
        assertEq(ALICE.balance, ACTOR_FUNDS - ALICE_PRICE + REFERRAL_FEE + perWinner);
        assertEq(BOB.balance, ACTOR_FUNDS - BOB_PRICE + perWinner);
    }

    function testEntryCountShortfallRefundsAtDeadline() public requiresFork {
        _launchLegacyRefundBuyersFixture();
        _recordPairAndFreeWish();
        _addFreeWishesThrough(8);
        vm.warp(entryDeadline - 1);
        _assertRefundUnavailable();
        vm.warp(entryDeadline);
        assertTrue(TREE.refundsAvailable());
        _assertState(V1.Outcome.Pending, 2, 9, GIFTS, REFERRAL_FEE + OWNER_FEES);
        _assertSettlementUnavailable();
        _refundAndClaimBothBuyers(9);
    }

    function testJudgeDeclaredShortfallRefundsBeforeTimeout() public requiresFork {
        _launchLegacyRefundBuyersFixture();
        _recordPairAndFreeWish();
        _addFreeWishesThrough(9);
        vm.warp(entryDeadline);
        _assertRefundUnavailable();
        vm.expectRevert(V1.Unauthorized.selector);
        vm.prank(ALICE);
        TREE.declareShortfall();
        vm.prank(JUDGE);
        TREE.declareShortfall();
        assertLt(vm.getBlockTimestamp(), TREE.settlementEnd());
        assertTrue(TREE.refundsAvailable());
        _assertState(V1.Outcome.Refunding, 2, 10, GIFTS, REFERRAL_FEE + OWNER_FEES);
        _assertSettlementUnavailable();
        vm.expectRevert(V1.RefundUnavailable.selector);
        vm.prank(JUDGE);
        TREE.declareShortfall();
        _refundAndClaimBothBuyers(10);
    }

    function testTimeoutRefundsWithTenEntriesAndNoSettlement() public requiresFork {
        _launchLegacyRefundBuyersFixture();
        _recordPairAndFreeWish();
        _addFreeWishesThrough(9);
        vm.warp(entryDeadline);
        _assertRefundUnavailable();
        uint256 settlementEnd = TREE.settlementEnd();
        assertEq(settlementEnd, entryDeadline + WINDOW);
        vm.warp(settlementEnd - 1);
        _assertRefundUnavailable();
        vm.warp(settlementEnd);
        assertTrue(TREE.refundsAvailable());
        _assertState(V1.Outcome.Pending, 2, 10, GIFTS, REFERRAL_FEE + OWNER_FEES);
        _assertSettlementUnavailable();
        _refundAndClaimBothBuyers(10);
    }

    function _launchLegacyRefundBuyersFixture() private {
        // Test-only legacy policy, deadline, judge and equal shares. No signer and no broadcast.
        vm.txGasPrice(0);
        vm.deal(ALICE, ACTOR_FUNDS);
        vm.deal(BOB, ACTOR_FUNDS);
        vm.deal(FREE_ENTRANT, ACTOR_FUNDS);
        entryDeadline = block.timestamp + 1 days;
        uint16[10] memory shares;
        for (uint256 i; i < shares.length; ++i) {
            shares[i] = 1_000;
        }
        vm.startPrank(ORIGINAL_OWNER);
        TREE.setDeadline(entryDeadline);
        TREE.setJudge(JUDGE);
        TREE.setWinnerSharesBps(shares);
        TREE.setSettlementWindow(WINDOW);
        TREE.setFailureRule(V1.FailureRule.RefundBuyers);
        TREE.setJudgingPolicy(sha256("Sepolia fork fixture only"), "");
        // SHA-256 of the imported web/public/slots/slots-v1.json.
        TREE.setSlotData(1, 0xe8b16598b7864600bfb8335ce697cf065409d7954572bcf8b4aa48b835aadec7);
        TREE.launch();
        vm.stopPrank();
        assertTrue(TREE.launched());
        _assertState(V1.Outcome.Pending, 0, 0, 0, 0);
    }

    function _assertSlotUnowned(uint16 slot, address buyer) private view {
        (address occupant,,,,) = TREE.ornaments(slot);
        assertEq(occupant, address(0));
        assertEq(TREE.slotsOf(buyer).length, 0);
    }

    function _buyAlice() private {
        vm.expectEmit(true, true, true, true, address(TREE));
        emit V1.OrnamentBought(ALICE_SLOT, ALICE, 1, ALICE_COLOR, ALICE_WISH, address(0));
        vm.expectEmit(true, true, false, true, address(TREE));
        emit V1.WishSubmitted(1, ALICE, ALICE_WISH);
        vm.prank(ALICE);
        TREE.buy{value: ALICE_PRICE}(ALICE_SLOT, 1, ALICE_COLOR, ALICE_WISH, address(0));
    }

    function _buyBob() private {
        vm.expectEmit(true, true, true, true, address(TREE));
        emit V1.OrnamentBought(BOB_SLOT, BOB, 2, BOB_COLOR, BOB_WISH, ALICE);
        vm.expectEmit(true, true, false, true, address(TREE));
        emit V1.WishSubmitted(2, BOB, BOB_WISH);
        vm.prank(BOB);
        TREE.buy{value: BOB_PRICE}(BOB_SLOT, 2, BOB_COLOR, BOB_WISH, ALICE);
    }

    function _recordPairAndFreeWish() private {
        _submitWish(FREE_ENTRANT, 0, FREE_WISH);
        _buyAlice();
        _buyBob();
        _assertPairPurchases();
    }

    function _assertPairPurchases() private view {
        _assertState(V1.Outcome.Pending, 2, 3, GIFTS, REFERRAL_FEE + OWNER_FEES);
        _assertOrnament(0, ALICE_SLOT, ALICE, 1, ALICE_COLOR, ALICE_WISH);
        _assertOrnament(1, BOB_SLOT, BOB, 2, BOB_COLOR, BOB_WISH);
        _assertWish(0, FREE_ENTRANT, FREE_WISH);
        _assertWish(1, ALICE, ALICE_WISH);
        _assertWish(2, BOB, BOB_WISH);
        assertEq(TREE.slotsOf(FREE_ENTRANT).length, 0);
        assertEq(FREE_ENTRANT.balance, ACTOR_FUNDS);
        assertEq(ALICE.balance, ACTOR_FUNDS - ALICE_PRICE);
        assertEq(BOB.balance, ACTOR_FUNDS - BOB_PRICE);
        assertEq(TREE.treasuryContribution(ALICE), ALICE_GIFT);
        assertEq(TREE.treasuryContribution(BOB), BOB_GIFT);
        assertEq(TREE.treasuryContribution(FREE_ENTRANT), 0);
        assertEq(TREE.claimable(ALICE), REFERRAL_FEE);
        assertEq(TREE.claimable(BOB), 0);
        assertEq(TREE.claimable(ORIGINAL_OWNER), OWNER_FEES);
    }

    function _addFreeWishesThrough(uint256 lastId) private {
        for (uint256 id = 3; id <= lastId; ++id) {
            _submitWish(_freeAuthor(id), id, "Another free wish");
        }
    }

    function _freeAuthor(uint256 id) private pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("sepolia-fork/entrant", id)))));
    }

    function _submitWish(address author, uint256 id, string memory wish) private {
        uint256 beforeBalance = author.balance;
        vm.expectEmit(true, true, false, true, address(TREE));
        emit V1.WishSubmitted(id, author, wish);
        vm.prank(author);
        TREE.submitWish(wish);
        assertEq(author.balance, beforeBalance);
        assertEq(TREE.wishCount(), id + 1);
        _assertWish(id, author, wish);
    }

    function _assertWish(uint256 id, address author, string memory text) private view {
        V1.Wish[] memory page = TREE.wishesPage(id, 1);
        assertEq(page.length, 1);
        assertEq(page[0].author, author);
        assertEq(page[0].wish, text);
        assertTrue(TREE.hasWish(author));
    }

    function _assertOrnament(uint256 index, uint16 slot, address buyer, uint8 kind, uint24 color, string memory wish)
        private
        view
    {
        V1.Ornament[] memory page = TREE.ornamentsPage(index, 1);
        assertEq(page.length, 1);
        assertEq(page[0].owner, buyer);
        assertEq(page[0].slot, slot);
        assertEq(page[0].kind, kind);
        assertEq(page[0].color, color);
        assertEq(page[0].wish, wish);
        uint16[] memory slots = TREE.slotsOf(buyer);
        assertEq(slots.length, 1);
        assertEq(slots[0], slot);
    }

    function _assertRefundUnavailable() private {
        assertFalse(TREE.refundsAvailable());
        vm.expectRevert(V1.RefundUnavailable.selector);
        vm.prank(ALICE);
        TREE.refund();
    }

    function _assertSettlementUnavailable() private {
        uint256[10] memory ids = [uint256(0), 1, 2, 3, 4, 5, 6, 7, 8, 9];
        vm.expectRevert(V1.SettlementUnavailable.selector);
        vm.prank(JUDGE);
        TREE.settle(ids);
    }

    function _refundAndClaimBothBuyers(uint256 wishes) private {
        vm.expectRevert(V1.NothingToClaim.selector);
        vm.prank(FREE_ENTRANT);
        TREE.refund();

        _creditRefund(ALICE, ALICE_GIFT, REFERRAL_FEE);
        _assertState(V1.Outcome.Refunding, 2, wishes, BOB_GIFT, ALICE_GIFT + REFERRAL_FEE + OWNER_FEES);
        assertEq(TREE.treasuryContribution(BOB), BOB_GIFT);
        _creditRefund(BOB, BOB_GIFT, 0);
        _assertState(V1.Outcome.Refunding, 2, wishes, 0, GIFTS + REFERRAL_FEE + OWNER_FEES);

        _claim(ALICE, ALICE_GIFT + REFERRAL_FEE);
        _assertState(V1.Outcome.Refunding, 2, wishes, 0, BOB_GIFT + OWNER_FEES);
        _claim(BOB, BOB_GIFT);
        _assertState(V1.Outcome.Refunding, 2, wishes, 0, OWNER_FEES);
        _claim(ORIGINAL_OWNER, OWNER_FEES);
        _assertState(V1.Outcome.Refunding, 2, wishes, 0, 0);

        assertEq(ALICE.balance, ACTOR_FUNDS - ALICE_PRICE + ALICE_GIFT + REFERRAL_FEE);
        assertEq(BOB.balance, ACTOR_FUNDS - BOB_PRICE + BOB_GIFT);
        assertEq(FREE_ENTRANT.balance, ACTOR_FUNDS);
        assertTrue(TREE.refundsAvailable());
        _assertOrnament(0, ALICE_SLOT, ALICE, 1, ALICE_COLOR, ALICE_WISH);
        _assertOrnament(1, BOB_SLOT, BOB, 2, BOB_COLOR, BOB_WISH);
        _assertWish(0, FREE_ENTRANT, FREE_WISH);
        _assertWish(1, ALICE, ALICE_WISH);
        _assertWish(2, BOB, BOB_WISH);
    }

    function _creditRefund(address buyer, uint256 gift, uint256 priorCredit) private {
        uint256 beforeBalance = buyer.balance;
        vm.expectEmit(true, false, false, true, address(TREE));
        emit V1.RefundCredited(buyer, gift);
        vm.prank(buyer);
        TREE.refund();
        assertEq(TREE.treasuryContribution(buyer), 0);
        assertEq(TREE.claimable(buyer), priorCredit + gift);
        assertEq(buyer.balance, beforeBalance, "refund credits a pull balance");
        vm.expectRevert(V1.NothingToClaim.selector);
        vm.prank(buyer);
        TREE.refund();
    }

    function _claim(address account, uint256 amount) private {
        assertEq(TREE.claimable(account), amount);
        uint256 beforeBalance = account.balance;
        vm.expectEmit(true, false, false, true, address(TREE));
        emit V1.Claimed(account, amount);
        vm.prank(account);
        TREE.claim();
        assertEq(account.balance - beforeBalance, amount);
        assertEq(TREE.claimable(account), 0);
        vm.expectRevert(V1.NothingToClaim.selector);
        vm.prank(account);
        TREE.claim();
    }

    function _assertState(V1.Outcome outcome, uint256 ornaments, uint256 wishes, uint256 giftPool, uint256 credits)
        private
        view
    {
        assertEq(uint8(TREE.outcome()), uint8(outcome), "outcome");
        assertEq(TREE.ornamentCount(), ornaments, "ornament count");
        assertEq(TREE.wishCount(), wishes, "wish count");
        assertEq(TREE.treasury(), giftPool, "treasury");
        assertEq(TREE.totalClaimable(), credits, "total claimable");
        assertEq(address(TREE).balance, giftPool + credits, "solvency");
    }
}
