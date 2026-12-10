// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";

contract V3ModelPayee {
    bool public refuses;
    uint256 public received;

    function setRefuses(bool value) external {
        refuses = value;
    }

    receive() external payable {
        require(!refuses, "model payee refuses");
        received += msg.value;
    }
}

/// @dev Only a test fixture uses SELFDESTRUCT, to model unsolicited ETH under Cancun semantics.
contract V3ModelDonation {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}

/// @dev Six actors include the fee beneficiary and a receiver that can reject delivery. Expected
/// balances come from paid inputs and signed winner selections, never from claimable()/giftPool().
/// Unexpected low-level outcomes latch `fault`; they cannot disappear as ignored handler reverts.
contract V3AccountingHandler is Test {
    uint256 private constant END = 1798761600;
    uint256 private constant KEY = 0xA11CE5; // Isolated oracle fixture, never a production signer.
    Tree public immutable tree;
    V3ModelPayee public immutable payee;
    address[6] public actors;
    uint256[6] public credits;
    uint256[6] public paid;
    uint256[6] public owned;
    uint256[] public authorIndices;
    uint16[] public purchasedSlots;
    mapping(uint16 => bool) public taken;
    uint256[] public selectedIds;
    uint256 public income;
    uint256 public withdrawn;
    uint256 public contributed;
    uint256 public donated;
    uint256 public award;
    uint256 public acceptedPurchases;
    uint256 public acceptedClaims;
    uint256 public authenticatedFailures;
    uint256 public rejectedCalls;
    bool public finished;
    bool public fault;
    bytes32 public immutable frozenRules;
    bytes32 public rollingWishes;
    bytes32 public expectedSnapshot;

    uint256 public attemptCount;
    uint256 public active;
    mapping(uint256 => uint64) public starts;
    mapping(uint256 => uint64) public binds;
    mapping(uint256 => bytes16) public goals;
    mapping(uint256 => uint8) public statuses;
    mapping(uint256 => bytes32) public requests;
    uint256 private nextRequest = 1;
    bytes private previousDelivery;

    constructor(Tree target) {
        tree = target;
        frozenRules = target.rulesHash();
        payee = new V3ModelPayee();
        for (uint256 i; i < 4; ++i) {
            actors[i] = makeAddr(string.concat("v3/model/", vm.toString(i)));
        }
        actors[4] = address(payee);
        actors[5] = target.owner();
        _snapshot();
    }

    function _price(uint256 kind) private pure returns (uint256) {
        uint256[7] memory prices = [uint256(1), 2, 3, 5, 8, 12, 20];
        return prices[kind - 1] * 0.001 ether;
    }

    function _call(address from, uint256 value, bytes memory data) private returns (bool ok) {
        vm.prank(from);
        (ok,) = address(tree).call{value: value}(data);
        if (!ok) fault = true;
    }

    function _reject(address from, uint256 value, bytes memory data, bytes4 error) private {
        vm.prank(from);
        (bool ok, bytes memory reason) = address(tree).call{value: value}(data);
        if (ok || reason.length != 4 || bytes4(reason) != error) fault = true;
        ++rejectedCalls;
    }

    function _snapshot() private {
        expectedSnapshot = keccak256(
            abi.encode(block.chainid, address(tree), uint256(1), authorIndices.length, rollingWishes, contributed)
        );
    }

    function purchase(uint256 who, uint16 slotSeed, uint8 kindSeed, uint256 referralSeed) public {
        uint256 index = who % 6;
        uint16 slot = uint16(bound(slotSeed, 0, 9999));
        uint8 kind = uint8(bound(kindSeed, 1, 7));
        uint256 price = _price(kind);
        uint256 ref = referralSeed % 7;
        address referrer = ref == 6 ? address(0) : actors[ref];
        address buyer = actors[index];
        vm.deal(buyer, buyer.balance + price);
        bytes memory data = abi.encodeCall(tree.buy, (slot, kind, uint24(who), "model wish", referrer));
        if (vm.getBlockTimestamp() >= END) {
            _reject(buyer, price, data, Tree.NotOpen.selector);
            return;
        }
        if (taken[slot]) {
            _reject(buyer, price, data, Tree.SlotTaken.selector);
            return;
        }
        if (!_call(buyer, price, data)) return;
        uint256 referral = ref < 6 && ref != index && owned[ref] != 0 ? price / 4 : 0;
        if (referral != 0) credits[ref] += referral;
        uint256 fee = price / 20 * 3;
        credits[5] += fee;
        contributed += price - fee - referral;
        income += price;
        ++owned[index];
        taken[slot] = true;
        authorIndices.push(index);
        purchasedSlots.push(slot);
        ++acceptedPurchases;
        rollingWishes =
            keccak256(abi.encode(rollingWishes, authorIndices.length, buyer, slot, keccak256(bytes("model wish"))));
        _snapshot();
    }

    function claim(uint256 who, bool refuse) public {
        uint256 index = who % 6;
        address account = actors[index];
        payee.setRefuses(refuse);
        uint256 before = account.balance;
        uint256 amount = credits[index];
        if (amount == 0) {
            _reject(account, 0, abi.encodeCall(tree.claim, ()), Tree.NothingToClaim.selector);
        } else if (index == 4 && refuse) {
            _reject(account, 0, abi.encodeCall(tree.claim, ()), Tree.TransferFailed.selector);
        } else if (_call(account, 0, abi.encodeCall(tree.claim, ()))) {
            if (account.balance != before + amount) fault = true;
            paid[index] += amount;
            withdrawn += amount;
            credits[index] = 0;
            ++acceptedClaims;
        }
    }

    function donate(uint96 amountSeed) external {
        uint256 amount = bound(amountSeed, 1, 1 ether);
        vm.deal(address(this), amount);
        new V3ModelDonation{value: amount}(payable(address(tree)));
        donated += amount;
    }

    function advanceTime(uint32 delta) external {
        vm.warp(vm.getBlockTimestamp() + bound(delta, 0, 3 days));
        vm.roll(vm.getBlockNumber() + 1);
    }

    function _start() private returns (bool) {
        if (!_call(actors[5], 0, abi.encodeCall(tree.startAttempt, ()))) return false;
        active = ++attemptCount;
        starts[active] = uint64(vm.getBlockTimestamp());
        statuses[active] = uint8(Tree.AttemptStatus.Active);
        return true;
    }

    function _void() private returns (bool) {
        if (!_call(actors[0], 0, abi.encodeCall(tree.voidExpiredAttempt, ()))) return false;
        statuses[active] = uint8(Tree.AttemptStatus.Voided);
        active = 0;
        return true;
    }

    function _bind() private returns (bool) {
        bytes16 goal = bytes16(keccak256(abi.encode("model goal", active)));
        if (!_call(actors[5], 0, abi.encodeCall(tree.bindGoal, (goal)))) return false;
        goals[active] = goal;
        binds[active] = uint64(vm.getBlockTimestamp());
        return true;
    }

    function manageAttempt(uint8 operation) external {
        uint256 op = operation % 4;
        if (op == 0) {
            _reject(actors[0], 0, abi.encodeCall(tree.startAttempt, ()), Tree.Unauthorized.selector);
        } else if (op == 1) {
            if (vm.getBlockTimestamp() >= END && authorIndices.length > 0 && !finished && active == 0) _start();
            else _reject(actors[5], 0, abi.encodeCall(tree.startAttempt, ()), Tree.SettlementUnavailable.selector);
        } else if (op == 2) {
            if (active != 0 && goals[active] == bytes16(0) && vm.getBlockTimestamp() < starts[active] + 1 hours) {
                _bind();
            } else {
                bytes4 error = active == 0 ? Tree.Unauthorized.selector : Tree.SettlementUnavailable.selector;
                _reject(actors[5], 0, abi.encodeCall(tree.bindGoal, (bytes16(uint128(7)))), error);
            }
        } else {
            if (active != 0 && goals[active] == bytes16(0) && vm.getBlockTimestamp() >= starts[active] + 1 hours) {
                _void();
            } else {
                _reject(actors[0], 0, abi.encodeCall(tree.voidExpiredAttempt, ()), Tree.SettlementUnavailable.selector);
            }
        }
    }

    function _ready() private returns (bool) {
        if (vm.getBlockTimestamp() < END || authorIndices.length == 0 || finished) return false;
        if (active != 0 && goals[active] == bytes16(0) && vm.getBlockTimestamp() >= starts[active] + 1 hours) {
            if (!_void()) return false;
        }
        if (active == 0 && !_start()) return false;
        return goals[active] != bytes16(0) || _bind();
    }

    function _attestation(bytes32[] memory answer) private returns (OracleV2.OracleAttestation memory a) {
        a.requestId = bytes32(nextRequest++);
        a.chainId = block.chainid;
        a.answerType = 5;
        a.answer = abi.encode(answer);
        a.fromBlock = uint64(vm.getBlockNumber() - 1);
        a.toBlock = a.fromBlock;
        a.questionHash = keccak256(bytes(tree.questionDocument(a.fromBlock, a.toBlock)));
        a.panelSize = 50;
        a.quorum = 50;
        a.agreed = 50;
        a.issuedAt = uint64(vm.getBlockTimestamp());
        a.expiresAt = a.issuedAt + 1 days;
    }

    /// @dev Different rotations select different subsets; signed ordering is descending by traversal.
    /// The independent payout model counts smaller IDs instead of copying the contract's insertion sort.
    function deliver(uint256 seed, uint8 modeSeed) public {
        if (!_ready()) return;
        uint256 n = authorIndices.length;
        uint256 k = n < 10 ? n : 10;
        uint256 mode = modeSeed % 4;
        bytes32[] memory ids = new bytes32[](k);
        for (uint256 i; i < k; ++i) {
            ids[i] = bytes32((seed % n + n - i) % n + 1);
        }
        if (mode == 1) {
            for (uint256 i; i < k; ++i) {
                ids[i] = bytes32(type(uint256).max);
            }
        } else if (mode == 3) {
            ids[k - 1] = k == 1 ? bytes32(0) : ids[0];
        }
        OracleV2.OracleAttestation memory a = _attestation(ids);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, tree.attestationDigest(a));
        bytes memory signature = abi.encodePacked(r, s, v);
        if (mode == 2) a.figure = 1; // Valid payload and signature separately, inconsistent together.
        bytes memory data = abi.encodeCall(tree.settle, (a, signature));
        if (mode >= 2) {
            bytes4 error = mode == 2
                ? Tree.InvalidAttestation.selector
                : k == 1 ? Tree.InvalidWishId.selector : Tree.DuplicateWish.selector;
            _reject(actors[2], 0, data, error);
            if (tree.usedRequestIds(a.requestId) || tree.attemptRequestIds(active) != bytes32(0)) fault = true;
            return;
        }
        if (!_call(actors[2], 0, data)) return;
        requests[active] = a.requestId;
        previousDelivery = data;
        if (mode == 1) {
            ++authenticatedFailures;
            statuses[active] = uint8(Tree.AttemptStatus.Voided);
        } else {
            finished = true;
            award = contributed;
            statuses[active] = uint8(Tree.AttemptStatus.Settled);
            for (uint256 i; i < k; ++i) {
                uint256 rank;
                for (uint256 j; j < k; ++j) {
                    if (uint256(ids[j]) < uint256(ids[i])) ++rank;
                }
                credits[authorIndices[uint256(ids[i]) - 1]] += award / k + (rank < award % k ? 1 : 0);
                selectedIds.push(uint256(ids[i]));
            }
        }
        active = 0;
    }

    function replay() external {
        if (previousDelivery.length == 0) return;
        bytes4 error = active == 0 || goals[active] == bytes16(0) || finished
            ? Tree.SettlementUnavailable.selector
            : Tree.InvalidAttestation.selector;
        _reject(actors[3], 0, previousDelivery, error);
    }

    function meddle(uint8 operation) external {
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        bytes memory data = operation % 2 == 0
            ? abi.encodeCall(tree.openSales, ())
            : abi.encodeCall(tree.setJudgingTerms, (vm.addr(KEY), 100, 100, 100, "replacement", defs));
        _reject(actors[0], 0, data, Tree.Unauthorized.selector);
        _reject(actors[5], 0, data, Tree.Frozen.selector);
    }

    function checkAccounting() public view {
        assertFalse(fault, "unexpected success, revert, or payment delta in handler");
        uint256 outstanding;
        uint256 distributed;
        uint256 ownedCount;
        for (uint256 i; i < 6; ++i) {
            assertEq(tree.claimable(actors[i]), credits[i], "wrong recipient entitlement");
            assertEq(tree.slotsOf(actors[i]).length, owned[i], "wrong ornament owner count");
            outstanding += credits[i];
            distributed += paid[i];
            ownedCount += owned[i];
        }
        assertEq(distributed, withdrawn);
        assertEq(payee.received(), paid[4], "receiver paid too much or too little");
        assertEq(tree.totalClaimable(), outstanding);
        assertEq(tree.giftPool(), finished ? 0 : contributed);
        assertEq(tree.totalGiftContributed(), contributed);
        assertEq(income, outstanding + withdrawn + tree.giftPool(), "paid value not conserved");
        assertEq(address(tree).balance + withdrawn, income + donated, "ETH not conserved");
        assertEq(address(tree).balance, outstanding + tree.giftPool() + donated, "forced ETH became a liability");
        assertEq(ownedCount, authorIndices.length);
        assertEq(tree.wishCount(), authorIndices.length);
        assertEq(tree.ornamentCount(), authorIndices.length);
        assertEq(tree.wishesHash(), rollingWishes);
        assertEq(tree.snapshotHash(), expectedSnapshot, "claim, delay or settlement changed snapshot");
        assertEq(tree.rulesHash(), frozenRules);
        assertTrue(tree.salesOpened());
        assertEq(tree.salesOpen(), vm.getBlockTimestamp() < END);
        assertEq(tree.settled(), finished);
        assertEq(tree.activeAttempt(), active);
        assertEq(tree.attemptCount(), attemptCount);
    }

    function checkRecords() public view {
        for (uint256 id = 1; id <= authorIndices.length; ++id) {
            Tree.Wish memory wish = tree.wishById(id);
            assertEq(wish.author, actors[authorIndices[id - 1]]);
            assertEq(wish.id, id);
            assertEq(wish.slot, purchasedSlots[id - 1]);
            assertEq(wish.wish, "model wish");
            (address holder,,, uint16 slot, string memory text, uint256 wishId) = tree.ornaments(wish.slot);
            assertEq(holder, wish.author);
            assertEq(slot, wish.slot);
            assertEq(text, wish.wish);
            assertEq(wishId, id);
        }
        for (uint256 n = 1; n <= attemptCount; ++n) {
            (address starter, uint64 start, uint64 boundAt, bytes16 goal, Tree.AttemptStatus status) = tree.attempts(n);
            assertEq(starter, actors[5]);
            assertEq(start, starts[n]);
            assertEq(boundAt, binds[n]);
            assertEq(goal, goals[n]);
            assertEq(uint8(status), statuses[n]);
            assertEq(tree.attemptRequestIds(n), requests[n]);
            if (goal != bytes16(0)) assertTrue(tree.usedGoalIds(goal));
            if (requests[n] != bytes32(0)) assertTrue(tree.usedRequestIds(requests[n]));
        }
        uint256[] memory winners = tree.winners();
        uint256 k = authorIndices.length < 10 ? authorIndices.length : 10;
        assertEq(winners.length, finished ? k : 0);
        for (uint256 i; i < winners.length; ++i) {
            assertGt(winners[i], i == 0 ? 0 : winners[i - 1], "duplicate/unsorted winning ID");
            uint256 matches;
            for (uint256 j; j < selectedIds.length; ++j) {
                if (selectedIds[j] == winners[i]) ++matches;
            }
            assertEq(matches, 1, "unsigned wish won");
        }
    }
}

contract TreeV3AccountingInvariantTest is Test {
    address private constant OWNER = 0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9;
    uint256 private constant END = 1798761600;
    Tree private tree;
    V3AccountingHandler private handler;

    function setUp() public {
        vm.chainId(1);
        vm.warp(END - 12 days);
        vm.roll(1000);
        tree = new Tree(OWNER);
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.startPrank(OWNER);
        tree.setJudgingTerms(vm.addr(0xA11CE5), 50, 50, 50, "Independent accounting model", defs);
        tree.openSales();
        vm.stopPrank();
        handler = new V3AccountingHandler(tree);
        // Seed both repeat buyers and eligible referrals, including the fee beneficiary as buyer.
        for (uint16 i; i < 12; ++i) {
            handler.purchase(i, i, uint8(i % 7 + 1), i == 0 ? 6 : (i - 1) % 6);
        }
        bytes4[] memory selectors = new bytes4[](8);
        selectors[0] = handler.purchase.selector;
        selectors[1] = handler.claim.selector;
        selectors[2] = handler.donate.selector;
        selectors[3] = handler.advanceTime.selector;
        selectors[4] = handler.manageAttempt.selector;
        selectors[5] = handler.deliver.selector;
        selectors[6] = handler.replay.selector;
        selectors[7] = handler.meddle.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 128
    function invariant_independentEntitlementsAndLifecycle() public view {
        handler.checkAccounting();
        handler.checkRecords();
    }

    function testModelReachesRefusalDelayedFailureReplayRetryAndFullDrain() public {
        uint256 payeeCredit = tree.claimable(address(handler.payee()));
        assertGt(payeeCredit, 0, "seed must create a contract-payee referral");
        handler.claim(4, true);
        assertEq(tree.claimable(address(handler.payee())), payeeCredit);
        handler.claim(4, false);
        assertEq(handler.payee().received(), payeeCredit);
        handler.donate(7);
        vm.warp(END);
        handler.manageAttempt(1);
        handler.manageAttempt(2);
        vm.warp(END + 365 days);
        handler.manageAttempt(3); // A bound attempt still cannot expire.
        handler.deliver(3, 1); // Authenticated failure releases the attempt, never its gifts.
        assertEq(handler.authenticatedFailures(), 1);
        handler.checkAccounting();
        handler.checkRecords();
        handler.manageAttempt(1);
        handler.manageAttempt(2);
        handler.replay();
        handler.deliver(2, 3); // Authentic signature over duplicate IDs.
        handler.deliver(2, 2); // Tampered result.
        assertFalse(tree.settled());
        handler.checkAccounting();
        handler.checkRecords();
        handler.deliver(2, 0);
        afterInvariant();
        assertEq(address(tree).balance, 7);
        assertGt(handler.acceptedClaims(), 0);
        assertGe(handler.rejectedCalls(), 5);
    }

    /// @dev Every generated sequence must still permit an authenticated verdict and full withdrawal.
    /// This also exercises successful delivery when random actions have only failed or delayed jobs.
    function afterInvariant() public {
        if (vm.getBlockTimestamp() < END) vm.warp(END);
        handler.deliver(13, 0);
        for (uint256 i; i < 6; ++i) {
            handler.claim(i, false);
        }
        handler.checkAccounting();
        handler.checkRecords();
        assertTrue(tree.settled());
        assertEq(tree.totalClaimable(), 0);
        assertEq(tree.giftPool(), 0);
        assertEq(address(tree).balance, handler.donated());
    }
}
