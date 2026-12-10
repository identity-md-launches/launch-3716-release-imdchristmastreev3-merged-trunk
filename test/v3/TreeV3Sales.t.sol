// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {TreeV3Fixture} from "./TreeV3Fixture.sol";

/// @dev A payee that re-enters or refuses during claim().
contract ClaimPayee {
    Tree public immutable tree;
    uint8 public mode; // 0 accept, 1 re-enter claim, 2 re-enter buy, 3 refuse
    bytes4 public lastInnerError;
    uint256 public received;

    constructor(Tree t) {
        tree = t;
    }

    function setMode(uint8 value) external {
        mode = value;
    }

    function buy(uint16 slot, uint8 kind, address referrer) external payable {
        tree.buy{value: msg.value}(slot, kind, 0, "Payee wish", referrer);
    }

    function claim() external {
        tree.claim();
    }

    receive() external payable {
        received += msg.value;
        if (mode == 1) {
            try tree.claim() {}
            catch (bytes memory err) {
                lastInnerError = bytes4(err);
            }
        } else if (mode == 2) {
            try tree.buy{value: 0.001 ether}(9999, 1, 0, "again", address(0)) {}
            catch (bytes memory err) {
                lastInnerError = bytes4(err);
            }
        } else if (mode == 3) {
            revert("no thanks");
        }
    }
}

/// @notice Purchases, prices, splits, cutoff, frozen terms and pull claims on isolated local trees.
contract TreeV3SalesTest is TreeV3Fixture {
    Tree tree;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    event OrnamentBought(
        uint16 indexed slot, address indexed buyer, uint8 kind, uint24 color, string wish, address indexed referrer
    );
    event WishSubmitted(uint256 indexed wishId, address indexed author, string wish);

    function setUp() public {
        tree = _deploy();
    }

    // --- Closed sale -----------------------------------------------------------------------------

    function testFreshDeploymentIsClosedUnconfiguredAndEmpty() public view {
        assertEq(tree.owner(), OWNER);
        assertEq(tree.feeBeneficiary(), OWNER);
        assertFalse(tree.salesOpened());
        assertFalse(tree.salesOpen());
        assertFalse(tree.settled());
        assertEq(tree.oracleSigner(), address(0));
        assertEq(tree.minPanelSize(), 0);
        assertEq(tree.minQuorum(), 0);
        assertEq(tree.minAgreed(), 0);
        assertEq(tree.rulesHash(), bytes32(0));
        assertEq(bytes(tree.question()).length, 0);
        assertEq(tree.judgingDefinitions().length, 0);
        assertEq(tree.wishCount(), 0);
        assertEq(tree.ornamentCount(), 0);
        assertEq(tree.giftPool(), 0);
        assertEq(tree.totalGiftContributed(), 0);
        assertEq(tree.totalClaimable(), 0);
        assertEq(tree.attemptCount(), 0);
        assertEq(tree.activeAttempt(), 0);
        assertEq(address(tree).balance, 0);
    }

    function testInitialBuyIsRejectedThroughADirectCall() public {
        vm.deal(alice, 1 ether);
        for (uint8 kind = 1; kind <= 7; ++kind) {
            uint256 cost = tree.price(kind);
            vm.prank(alice);
            (bool ok, bytes memory ret) =
                address(tree).call{value: cost}(abi.encodeCall(Tree.buy, (kind, kind, 0, "A wish", address(0))));
            assertFalse(ok, "closed sale accepted a purchase");
            assertEq(bytes4(ret), Tree.NotOpen.selector);
        }
        // Terms alone do not open the sale.
        _terms(tree);
        vm.prank(alice);
        (bool accepted, bytes memory data) =
            address(tree).call{value: 0.001 ether}(abi.encodeCall(Tree.buy, (0, 1, 0, "A wish", address(0))));
        assertFalse(accepted);
        assertEq(bytes4(data), Tree.NotOpen.selector);
        // No receive, fallback or free entry.
        vm.prank(alice);
        (accepted,) = address(tree).call{value: 1}("");
        assertFalse(accepted);
        vm.prank(alice);
        (accepted,) = address(tree).call(abi.encodeWithSignature("submitWish(string)", "free"));
        assertFalse(accepted);
        assertEq(alice.balance, 1 ether);
        assertEq(address(tree).balance, 0);
        assertEq(tree.wishCount(), 0);
        assertFalse(tree.salesOpened());
        assertFalse(tree.salesOpen());
    }

    function testOnlyOwnerConfiguresAndOpens() public {
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.prank(alice);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "q", defs);
        vm.prank(alice);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.openSales();
        // Opening needs terms first.
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.openSales();
        // The signer cannot be the owner or zero.
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(OWNER, 50, 50, 50, "q", defs);
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(address(0), 50, 50, 50, "q", defs);
    }

    // --- Prices and splits -----------------------------------------------------------------------

    function testSevenLegacyPricesAreExact() public {
        _open(tree);
        uint256[7] memory expected =
            [uint256(0.001 ether), 0.002 ether, 0.003 ether, 0.005 ether, 0.008 ether, 0.012 ether, 0.02 ether];
        uint256[7] memory listed = tree.prices();
        vm.deal(alice, 10 ether);
        for (uint8 kind = 1; kind <= 7; ++kind) {
            assertEq(tree.price(kind), expected[kind - 1]);
            assertEq(listed[kind - 1], expected[kind - 1]);
            vm.prank(alice);
            vm.expectRevert(Tree.WrongPrice.selector);
            tree.buy{value: expected[kind - 1] - 1}(kind, kind, 0, "A wish", address(0));
            vm.prank(alice);
            vm.expectRevert(Tree.WrongPrice.selector);
            tree.buy{value: expected[kind - 1] + 1}(kind, kind, 0, "A wish", address(0));
            vm.prank(alice);
            tree.buy{value: expected[kind - 1]}(kind, kind, 0, "A wish", address(0));
        }
        vm.prank(alice);
        vm.expectRevert(Tree.InvalidKind.selector);
        tree.buy{value: 0.001 ether}(100, 0, 0, "A wish", address(0));
        vm.prank(alice);
        vm.expectRevert(Tree.InvalidKind.selector);
        tree.buy{value: 0.02 ether}(100, 8, 0, "A wish", address(0));
        vm.expectRevert(Tree.InvalidKind.selector);
        tree.price(0);
        vm.expectRevert(Tree.InvalidKind.selector);
        tree.price(8);
        assertEq(tree.wishCount(), 7);
        _assertSolvent(tree);
    }

    function testSplitsAre85_10_5WithoutAnd25_60_10_5WithReferrer() public {
        _open(tree);
        for (uint8 kind = 1; kind <= 7; ++kind) {
            uint256 cost = tree.price(kind);
            uint256 pool = tree.giftPool();
            uint256 fees = tree.claimable(OWNER);
            uint256 referral = tree.claimable(alice);
            // No referrer: 85% gifts, 10% founder + 5% operations to the common beneficiary.
            _buy(tree, alice, uint16(kind) * 2, kind, address(0));
            assertEq(tree.giftPool() - pool, cost * 85 / 100);
            assertEq(tree.claimable(OWNER) - fees, cost * 10 / 100 + cost * 5 / 100);
            assertEq(tree.claimable(alice), referral);
            // Eligible referrer: 25% referrer, 60% gifts, 10% + 5% fees.
            pool = tree.giftPool();
            fees = tree.claimable(OWNER);
            _buy(tree, bob, uint16(kind) * 2 + 1, kind, alice);
            assertEq(tree.claimable(alice) - referral, cost * 25 / 100);
            assertEq(tree.giftPool() - pool, cost * 60 / 100);
            assertEq(tree.claimable(OWNER) - fees, cost * 15 / 100);
            _assertSolvent(tree);
        }
        // Totals over the seven prices (0.051 ETH per pass).
        assertEq(tree.giftPool(), 0.051 ether * 85 / 100 + 0.051 ether * 60 / 100);
        assertEq(tree.claimable(alice), 0.051 ether * 25 / 100);
        assertEq(tree.claimable(OWNER), 2 * 0.051 ether * 15 / 100);
        assertEq(tree.totalGiftContributed(), tree.giftPool());
    }

    function _buyExpecting(address who, uint16 slot, address referrer, address recorded) private {
        vm.deal(who, who.balance + 0.001 ether);
        vm.expectEmit(true, true, true, true, address(tree));
        emit OrnamentBought(slot, who, 1, 0, "A wish", recorded);
        vm.prank(who);
        tree.buy{value: 0.001 ether}(slot, 1, 0, "A wish", referrer);
    }

    function testDirectReferralEligibility() public {
        _open(tree);
        // Zero, self and a wallet without an ornament earn nothing: gifts keep 85%.
        _buyExpecting(alice, 0, address(0), address(0));
        assertEq(tree.giftPool(), 0.00085 ether);

        _buyExpecting(alice, 1, alice, address(0)); // self, although alice already owns one
        assertEq(tree.giftPool(), 0.0017 ether);
        assertEq(tree.claimable(alice), 0);

        _buyExpecting(bob, 2, carol, address(0)); // carol owns nothing yet
        assertEq(tree.giftPool(), 0.00255 ether);
        assertEq(tree.claimable(carol), 0);

        // Eligibility is read before the purchase is recorded: a first-time buyer naming itself earns nothing.
        _buyExpecting(carol, 3, carol, address(0));
        assertEq(tree.claimable(carol), 0);
        assertEq(tree.giftPool(), 0.0034 ether);

        // A holder that is neither zero nor the buyer earns 25%.
        _buyExpecting(bob, 4, carol, carol);
        assertEq(tree.claimable(carol), 0.00025 ether);
        assertEq(tree.giftPool(), 0.004 ether);
        assertEq(tree.claimable(OWNER), 5 * 0.00015 ether);
        _assertSolvent(tree);
    }

    // --- Wishes and slots ------------------------------------------------------------------------

    function testOneNonEmptyPaidWishPerPurchaseIncludingRepeatBuyers() public {
        _open(tree);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(Tree.EmptyWish.selector);
        tree.buy{value: 0.001 ether}(0, 1, 0, "", address(0));
        vm.prank(alice);
        vm.expectRevert(Tree.WishTooLong.selector);
        tree.buy{value: 0.001 ether}(0, 1, 0, string(new bytes(281)), address(0));
        vm.prank(alice);
        vm.expectRevert(Tree.WrongPrice.selector);
        tree.buy(0, 1, 0, "unpaid", address(0));

        vm.expectEmit(true, true, true, true, address(tree));
        emit WishSubmitted(1, alice, "first");
        vm.prank(alice);
        tree.buy{value: 0.001 ether}(10, 1, 0x112233, "first", address(0));
        vm.expectEmit(true, true, true, true, address(tree));
        emit WishSubmitted(2, alice, "second");
        vm.prank(alice);
        tree.buy{value: 0.002 ether}(11, 2, 0, "second", address(0));
        _buy(tree, bob, 12, 1, address(0));
        vm.prank(alice);
        tree.buy{value: 0.001 ether}(13, 1, 0, string(new bytes(280)), address(0));
        vm.prank(alice);
        tree.buy{value: 0.001 ether}(14, 1, 0, "x", address(0));

        assertEq(tree.wishCount(), 5);
        assertEq(tree.ornamentCount(), 5);
        assertEq(tree.slotsOf(alice).length, 4);
        assertEq(tree.slotsOf(bob).length, 1);
        Tree.Wish memory w = tree.wishById(2);
        assertEq(w.id, 2);
        assertEq(w.author, alice);
        assertEq(w.slot, 11);
        assertEq(w.wish, "second");
        assertEq(tree.wishById(3).author, bob);
        assertEq(tree.wishById(5).author, alice);
        (address holder, uint8 kind, uint24 color, uint16 slot, string memory wish, uint256 wishId) = tree.ornaments(10);
        assertEq(holder, alice);
        assertEq(kind, 1);
        assertEq(color, 0x112233);
        assertEq(slot, 10);
        assertEq(wish, "first");
        assertEq(wishId, 1);
        Tree.Wish[] memory page = tree.wishesPage(1, 10);
        assertEq(page.length, 4);
        assertEq(page[0].id, 2);
        vm.expectRevert(Tree.InvalidWishId.selector);
        tree.wishById(0);
        vm.expectRevert(Tree.InvalidWishId.selector);
        tree.wishById(6);
    }

    function testSameBlockSlotRaceHasOneWinner() public {
        _open(tree);
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);
        uint256 blockNumber = vm.getBlockNumber();
        uint256 time = vm.getBlockTimestamp();
        vm.prank(alice);
        tree.buy{value: 0.02 ether}(4242, 7, 1, "alice first", address(0));
        // Same block, same slot, a higher-priced and a same-priced attempt.
        vm.prank(bob);
        vm.expectRevert(Tree.SlotTaken.selector);
        tree.buy{value: 0.02 ether}(4242, 7, 2, "bob second", address(0));
        vm.prank(bob);
        vm.expectRevert(Tree.SlotTaken.selector);
        tree.buy{value: 0.001 ether}(4242, 1, 2, "bob second", alice);
        vm.prank(alice);
        vm.expectRevert(Tree.SlotTaken.selector);
        tree.buy{value: 0.02 ether}(4242, 7, 1, "alice again", address(0));
        assertEq(vm.getBlockNumber(), blockNumber);
        assertEq(vm.getBlockTimestamp(), time);
        assertEq(bob.balance, 1 ether);
        (address holder,,,, string memory wish, uint256 wishId) = tree.ornaments(4242);
        assertEq(holder, alice);
        assertEq(wish, "alice first");
        assertEq(wishId, 1);
        assertEq(tree.wishCount(), 1);
        // The loser takes another slot in the same block.
        vm.prank(bob);
        tree.buy{value: 0.001 ether}(4243, 1, 2, "bob second", alice);
        assertEq(tree.wishCount(), 2);
        // Slots are 0..9999.
        vm.prank(bob);
        vm.expectRevert(Tree.InvalidSlot.selector);
        tree.buy{value: 0.001 ether}(10_000, 1, 0, "out of range", address(0));
        vm.prank(bob);
        tree.buy{value: 0.001 ether}(9999, 1, 0, "last slot", address(0));
        _assertSolvent(tree);
    }

    // --- Cutoff ----------------------------------------------------------------------------------

    function testCutoffIsExclusiveAt2027() public {
        assertEq(tree.deadline(), 1798761600);
        _open(tree);
        vm.warp(END - 1);
        assertTrue(tree.salesOpen());
        _buy(tree, alice, 0, 1, address(0));
        vm.warp(END);
        assertFalse(tree.salesOpen());
        assertTrue(tree.salesOpened());
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(Tree.NotOpen.selector);
        tree.buy{value: 0.001 ether}(1, 1, 0, "late", address(0));
        vm.warp(END + 365 days);
        vm.prank(alice);
        vm.expectRevert(Tree.NotOpen.selector);
        tree.buy{value: 0.001 ether}(1, 1, 0, "late", address(0));
        assertEq(tree.wishCount(), 1);
    }

    function testSalesCannotOpenAtOrAfterCutoffAndAttemptsCannotStartBeforeIt() public {
        _terms(tree);
        vm.warp(END);
        vm.prank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.openSales();

        Tree other = _deploy();
        _open(other);
        _buy(other, alice, 0, 1, address(0));
        vm.warp(END - 1);
        vm.prank(OWNER);
        vm.expectRevert(Tree.SettlementUnavailable.selector);
        other.startAttempt();
        vm.warp(END);
        vm.prank(OWNER);
        assertEq(other.startAttempt(), 1);
    }

    // --- Frozen terms ----------------------------------------------------------------------------

    function testTermsAreReplaceableBeforeOpeningAndFrozenAfter() public {
        Tree.Definition[] memory defs = new Tree.Definition[](2);
        defs[0] = Tree.Definition("goal", "first");
        defs[1] = Tree.Definition("rules", "first rules");
        vm.prank(OWNER);
        tree.setJudgingTerms(vm.addr(7), 100, 60, 70, "First question.", defs);
        assertEq(tree.judgingDefinitions().length, 2);
        _terms(tree); // replaces, never appends
        Tree.Definition[] memory stored = tree.judgingDefinitions();
        assertEq(stored.length, 1);
        assertEq(stored[0].key, "rules");
        bytes32 rules = tree.rulesHash();
        assertEq(
            rules,
            keccak256(abi.encode(vm.addr(KEY), uint16(50), uint16(50), uint16(50), "Return winning wish IDs.", stored))
        );
        vm.prank(OWNER);
        tree.openSales();

        vm.prank(OWNER);
        vm.expectRevert(Tree.Frozen.selector);
        tree.setJudgingTerms(vm.addr(7), 100, 60, 70, "Second question.", defs);
        vm.prank(OWNER);
        vm.expectRevert(Tree.Frozen.selector);
        tree.openSales();
        vm.prank(alice);
        vm.expectRevert(Tree.Unauthorized.selector);
        tree.setJudgingTerms(vm.addr(7), 100, 60, 70, "Second question.", defs);
        // Still frozen after the cutoff and after purchases.
        _buy(tree, alice, 0, 1, address(0));
        vm.warp(END + 1);
        vm.prank(OWNER);
        vm.expectRevert(Tree.Frozen.selector);
        tree.setJudgingTerms(vm.addr(7), 100, 60, 70, "Second question.", defs);

        assertEq(tree.oracleSigner(), vm.addr(KEY));
        assertEq(tree.minPanelSize(), 50);
        assertEq(tree.minQuorum(), 50);
        assertEq(tree.minAgreed(), 50);
        assertEq(tree.question(), "Return winning wish IDs.");
        assertEq(tree.rulesHash(), rules);
        assertEq(tree.judgingDefinitions().length, 1);
    }

    // --- Review finding 73b782b7: frozen terms describe a strict majority of their panel ---------

    function testTermsMustFreezeAStrictMajorityOfThePanel() public {
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.startPrank(OWNER);
        vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), 100, 50, 50, "q", defs);
        tree.setJudgingTerms(vm.addr(KEY), 100, 50, 51, "q", defs);
        tree.setJudgingTerms(vm.addr(KEY), 100, 51, 51, "q", defs);
        tree.setJudgingTerms(vm.addr(KEY), 99, 50, 50, "q", defs);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "q", defs);
        vm.stopPrank();
        assertEq(tree.minPanelSize(), 50);
        assertEq(tree.minQuorum(), 50);
        assertEq(tree.minAgreed(), 50);
    }

    function testFuzzTermsAcceptOnlyAMajorityWithinTheLimits(uint16 panel, uint16 quorum, uint16 agreed) public {
        panel = uint16(bound(panel, 45, 105));
        quorum = uint16(bound(quorum, 45, 105));
        agreed = uint16(bound(agreed, 45, 105));
        // Within the 50..100 limits the majority rule excludes one point, half of a full panel: visit it often.
        if (agreed % 4 == 0) (panel, quorum, agreed) = (100, 50, 50);
        bool valid = panel >= 50 && quorum >= 50 && agreed >= quorum && agreed <= panel && panel <= 100
            && uint256(agreed) * 2 > panel;
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.prank(OWNER);
        if (!valid) vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), panel, quorum, agreed, "q", defs);
        assertEq(tree.minAgreed(), valid ? agreed : 0);
    }

    // --- Review finding 47995710: the oracle lowercases an exact address or 32-byte hex value ----

    string private constant MIXED_ADDRESS = "0x5598AA9146215BC13EB26F2C692AD1461FD32982";
    string private constant LOWER_ADDRESS = "0x5598aa9146215bc13eb26f2c692ad1461fd32982";
    string private constant MIXED_WORD = "0x91A3E491C9DC4A399BBC418154F1BDEEA77713BD81914D8BFEE20E14CBB39944";
    string private constant LOWER_WORD = "0x91a3e491c9dc4a399bbc418154f1bdeea77713bd81914d8bfee20e14cbb39944";

    function _setValue(string memory question, string memory key, string memory value, bool refused) private {
        Tree.Definition[] memory defs = new Tree.Definition[](1);
        defs[0] = Tree.Definition(key, value);
        vm.prank(OWNER);
        if (refused) vm.expectRevert(Tree.InvalidConfiguration.selector);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, question, defs);
    }

    function testUpperCaseAddressOrHashTextIsRefusedBeforeItCanFreeze() public {
        // Exactly 0x and 40 or 64 hex digits with an upper-case digit: the service would hash another document.
        _setValue("q", "signer", MIXED_ADDRESS, true);
        _setValue("q", "signer", MIXED_WORD, true);
        _setValue(MIXED_ADDRESS, "signer", "v", true);
        _setValue(MIXED_WORD, "signer", "v", true);
        _setValue("q", "signer", "0x000000000000000000000000000000000000000A", true);
        _setValue("q", "signer", "0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", true);
        _setValue("q", MIXED_WORD, "v", true); // a key is checked by the same rule (and sorts before binding)
        assertEq(tree.oracleSigner(), address(0), "refused terms were stored");

        // The lower-case forms, and anything that is not exactly such a value, are text as before.
        _setValue("q", "signer", LOWER_ADDRESS, false);
        _setValue("q", "signer", LOWER_WORD, false);
        _setValue(LOWER_ADDRESS, "signer", "v", false);
        _setValue("q", "signer", "0x0000000000000000000000000000000000000001", false);
        _setValue("q", "signer", string.concat("Signer ", MIXED_ADDRESS, "."), false);
        _setValue("q", "signer", string.concat(MIXED_ADDRESS, "A"), false); // 41 digits
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298", false); // 39 digits
        _setValue("q", "signer", "0X5598AA9146215BC13EB26F2C692AD1461FD32982", false); // not the 0x prefix
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298G", false); // not hex
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298/", false);
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298:", false);
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298@", false);
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298`", false);
        _setValue("q", "signer", "0x5598AA9146215BC13EB26F2C692AD1461FD3298g", false);
        _setValue("q", "signer", "ABCDEF", false);

        // The frozen lower-case value is what the canonical document carries.
        _setValue("q", "signer", LOWER_ADDRESS, false);
        vm.prank(OWNER);
        tree.openSales();
        _buy(tree, alice, 0, 7, address(0));
        _startAndBind(tree, bytes16(uint128(1)));
        string memory document = tree.questionDocument(90, 99);
        assertTrue(vm.contains(document, string.concat('"signer":"', LOWER_ADDRESS, '"},"evidence"')));
    }

    // --- Audit finding 57e68e52: accepted terms must fit one mainnet transaction -----------------

    function _repeat(bytes1 c, uint256 n) private pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i; i < n; ++i) {
            b[i] = c;
        }
        return string(b);
    }

    function _fullTerms(uint256 count) private pure returns (bytes memory) {
        Tree.Definition[] memory defs = new Tree.Definition[](count);
        for (uint256 i; i < count; ++i) {
            bytes memory key = bytes(_repeat("k", 64));
            key[0] = "c";
            key[1] = bytes1(uint8(48 + i / 10));
            key[2] = bytes1(uint8(48 + i % 10));
            defs[i] = Tree.Definition(string(key), _repeat("v", 512));
        }
        return abi.encodeCall(Tree.setJudgingTerms, (address(0xBEEF), 100, 51, 51, _repeat("q", 2000), defs));
    }

    /// @dev Intrinsic transaction gas for calldata: EIP-2028 pricing and the EIP-7623 floor.
    function _transactionGas(bytes memory data, uint256 execution) private pure returns (uint256) {
        uint256 zeros;
        for (uint256 i; i < data.length; ++i) {
            if (data[i] == 0) ++zeros;
        }
        uint256 nonzeros = data.length - zeros;
        uint256 standard = 21_000 + 4 * zeros + 16 * nonzeros + execution;
        uint256 floor = 21_000 + 10 * (zeros + 4 * nonzeros);
        return standard > floor ? standard : floor;
    }

    function testLargestAcceptedTermsFitTheMainnetTransactionGasCap() public {
        uint256 cap = 16_777_216; // EIP-7825
        assertEq(tree.MAX_DEFINITIONS(), 16);
        bytes memory data = _fullTerms(16);

        vm.prank(OWNER);
        uint256 before = gasleft();
        (bool ok,) = address(tree).call(data);
        uint256 first = _transactionGas(data, before - gasleft());
        assertTrue(ok, "largest accepted terms refused");
        assertEq(tree.judgingDefinitions().length, 16);
        emit log_named_uint("first full-size setJudgingTerms, transaction gas", first);
        assertLt(first * 5, cap * 4, "largest accepted terms leave less than 20% under the cap");

        // Replacing a full set clears and rewrites every slot; that must fit as well.
        vm.prank(OWNER);
        before = gasleft();
        (ok,) = address(tree).call(data);
        uint256 second = _transactionGas(data, before - gasleft());
        assertTrue(ok);
        emit log_named_uint("replacement full-size setJudgingTerms, transaction gas", second);
        assertLt(second * 5, cap * 4);

        // One more entry is refused whatever the gas.
        vm.prank(OWNER);
        (ok, data) = address(tree).call(_fullTerms(17));
        assertFalse(ok);
        assertEq(bytes4(data), Tree.InvalidConfiguration.selector);
        assertEq(tree.judgingDefinitions().length, 16);
    }

    // --- Pull claims -----------------------------------------------------------------------------

    function testClaimsArePulledOnceAndOnlyByTheCreditedWallet() public {
        _open(tree);
        _buy(tree, alice, 0, 7, address(0));
        _buy(tree, bob, 1, 7, alice);
        assertEq(tree.claimable(alice), 0.005 ether);
        assertEq(tree.claimable(OWNER), 0.006 ether);
        assertEq(alice.balance, 0);

        vm.prank(carol);
        vm.expectRevert(Tree.NothingToClaim.selector);
        tree.claim();

        uint256 pool = tree.giftPool();
        vm.prank(alice);
        tree.claim();
        assertEq(alice.balance, 0.005 ether);
        assertEq(tree.claimable(alice), 0);
        vm.prank(alice);
        vm.expectRevert(Tree.NothingToClaim.selector);
        tree.claim();

        uint256 ownerBefore = OWNER.balance;
        vm.prank(OWNER);
        tree.claim();
        assertEq(OWNER.balance, ownerBefore + 0.006 ether);
        // Fee and referral claims never touch the reserved gifts.
        assertEq(tree.giftPool(), pool);
        assertEq(tree.totalClaimable(), 0);
        assertEq(address(tree).balance, pool);
    }

    function testReentrantPayeeIsPaidOnceAndARefusingPayeeBlocksOnlyItself() public {
        _open(tree);
        ClaimPayee payee = new ClaimPayee(tree);
        payee.buy{value: 0.001 ether}(0, 1, address(0));
        _buy(tree, alice, 1, 7, address(payee));
        _buy(tree, bob, 2, 7, alice);
        assertEq(tree.claimable(address(payee)), 0.005 ether);

        // Refusing the payment restores the credit and leaves every other claim working.
        payee.setMode(3);
        vm.expectRevert(Tree.TransferFailed.selector);
        payee.claim();
        assertEq(tree.claimable(address(payee)), 0.005 ether);
        vm.prank(alice);
        tree.claim();
        assertEq(alice.balance, 0.005 ether);
        _assertSolvent(tree);

        // Re-entering claim() during the payment is refused; the payee is paid exactly once.
        payee.setMode(1);
        uint256 balanceBefore = address(tree).balance;
        payee.claim();
        assertEq(payee.lastInnerError(), Tree.Reentrant.selector);
        assertEq(payee.received(), 0.005 ether);
        assertEq(address(payee).balance, 0.005 ether);
        assertEq(address(tree).balance, balanceBefore - 0.005 ether);
        assertEq(tree.claimable(address(payee)), 0);
        _assertSolvent(tree);

        // Re-entering buy() during a payment is refused as well.
        _buy(tree, carol, 3, 7, address(payee));
        payee.setMode(2);
        payee.claim();
        assertEq(payee.lastInnerError(), Tree.Reentrant.selector);
        assertEq(tree.wishCount(), 4);
        (address last,,,,,) = tree.ornaments(9999);
        assertEq(last, address(0));
        _assertSolvent(tree);
    }

    function testForcedEthIsNeitherALiabilityNorWithdrawable() public {
        _open(tree);
        _buy(tree, alice, 0, 1, address(0));
        vm.deal(address(tree), address(tree).balance + 1 ether);
        assertEq(tree.giftPool() + tree.totalClaimable(), 0.001 ether);
        vm.prank(OWNER);
        tree.claim();
        assertEq(address(tree).balance, 1 ether + tree.giftPool());
    }
}
