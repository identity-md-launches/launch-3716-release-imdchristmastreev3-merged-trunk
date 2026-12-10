// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ImdChristmasTreeV3 as Tree} from "../../src/ImdChristmasTreeV3.sol";
import {OracleV2} from "../../src/v3/OracleV2.sol";

/// @dev Drives random purchases, claims, attempts, signed failures and verdicts against one local tree.
contract TreeV3Handler is Test {
    Tree public immutable tree;
    address public immutable owner;
    uint256 private immutable key;
    uint256 private constant END = 1798761600;
    address[] public actors;
    uint256 private nextRequest = 1;
    uint128 private nextGoal = 1;

    uint256 public purchases;
    uint256 public claims;
    uint256 public failures;
    uint256 public settlements;
    uint256 public refusedStarts;

    constructor(Tree t, address treeOwner, uint256 signerKey) {
        tree = t;
        owner = treeOwner;
        key = signerKey;
        for (uint256 i; i < 5; ++i) {
            actors.push(makeAddr(string.concat("actor", vm.toString(i))));
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function buyBatch(uint256 seed) external {
        for (uint256 i; i < 4; ++i) {
            uint256 word = uint256(keccak256(abi.encode(seed, i)));
            buy(word, uint16(word >> 16), uint8(word >> 40), word >> 64);
        }
    }

    function buy(uint256 actorSeed, uint16 slot, uint8 kind, uint256 referrerSeed) public {
        if (!tree.salesOpen()) return;
        slot = uint16(bound(slot, 0, 9999));
        kind = uint8(bound(kind, 1, 7));
        (address holder,,,,,) = tree.ornaments(slot);
        if (holder != address(0)) return;
        address buyer = actors[actorSeed % actors.length];
        address referrer = referrerSeed % 7 < 5 ? actors[referrerSeed % 5] : referrerSeed % 7 == 5 ? address(0) : buyer;
        uint256 cost = tree.price(kind);
        vm.deal(buyer, buyer.balance + cost);
        vm.prank(buyer);
        tree.buy{value: cost}(slot, kind, 0, "w", referrer);
        ++purchases;
    }

    function claim(uint256 seed) external {
        address account = seed % 6 == 5 ? owner : actors[seed % 5];
        if (tree.claimable(account) == 0) return;
        vm.prank(account);
        tree.claim();
        ++claims;
    }

    function passTime(uint32 delta) external {
        vm.warp(vm.getBlockTimestamp() + bound(delta, 1, 4 days));
        vm.roll(vm.getBlockNumber() + 1);
    }

    function start(uint256 seed) external {
        // A non-owner never gets the attempt, whatever the state.
        vm.prank(actors[seed % actors.length]);
        try tree.startAttempt() {
            revert("non-owner started an attempt");
        } catch {
            ++refusedStarts;
        }
        if (vm.getBlockTimestamp() < END || tree.wishCount() == 0 || tree.settled() || tree.activeAttempt() != 0) {
            return;
        }
        vm.prank(owner);
        tree.startAttempt();
    }

    function bind() external {
        uint256 n = tree.activeAttempt();
        if (n == 0) return;
        (, uint64 startedAt,, bytes16 goal,) = tree.attempts(n);
        if (goal != bytes16(0) || vm.getBlockTimestamp() >= uint256(startedAt) + 1 hours) return;
        vm.prank(owner);
        tree.bindGoal(bytes16(nextGoal++));
    }

    function voidExpired() external {
        uint256 n = tree.activeAttempt();
        if (n == 0) return;
        (, uint64 startedAt,, bytes16 goal,) = tree.attempts(n);
        if (goal != bytes16(0) || vm.getBlockTimestamp() < uint256(startedAt) + 1 hours) return;
        tree.voidExpiredAttempt();
    }

    /// @dev Drives whatever is still missing (start, release of an expired reservation, bind) and then
    /// delivers a signed failure or verdict for the bound Goal.
    function settle(uint256 seed, bool fail) external {
        if (vm.getBlockTimestamp() < END || tree.wishCount() == 0 || tree.settled()) return;
        uint256 n = tree.activeAttempt();
        if (n == 0) {
            vm.prank(owner);
            n = tree.startAttempt();
        }
        (, uint64 startedAt,, bytes16 goal,) = tree.attempts(n);
        if (goal == bytes16(0)) {
            if (vm.getBlockTimestamp() >= uint256(startedAt) + 1 hours) {
                tree.voidExpiredAttempt();
                vm.prank(owner);
                tree.startAttempt();
            }
            vm.prank(owner);
            tree.bindGoal(bytes16(nextGoal++));
        }
        uint256 total = tree.wishCount();
        uint256 k = tree.winnerCount();
        bytes32[] memory answer = new bytes32[](k);
        for (uint256 i; i < k; ++i) {
            answer[i] = fail ? bytes32(type(uint256).max) : bytes32((seed % total + i) % total + 1);
        }
        vm.roll(vm.getBlockNumber() + 1);
        OracleV2.OracleAttestation memory a;
        a.requestId = bytes32(nextRequest++);
        a.chainId = block.chainid;
        a.answerType = 5;
        a.answer = abi.encode(answer);
        a.toBlock = uint64(vm.getBlockNumber() - 1);
        a.fromBlock = a.toBlock;
        a.questionHash = keccak256(bytes(tree.questionDocument(a.fromBlock, a.toBlock)));
        a.panelSize = 50;
        a.quorum = 50;
        a.agreed = 50;
        a.issuedAt = uint64(vm.getBlockTimestamp());
        a.expiresAt = uint64(vm.getBlockTimestamp() + 1 days);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, tree.attestationDigest(a));
        tree.settle(a, abi.encodePacked(r, s, v));
        if (fail) ++failures;
        else ++settlements;
    }
}

/// @notice Audit finding 61bcea89: the liability invariant on the contract being released.
contract TreeV3InvariantTest is Test {
    address private constant OWNER = 0x48E4E74fE1d0c14404cEB57B9fec5b21329C6ec9;
    uint256 private constant END = 1798761600;
    uint256 private constant KEY = 0xA11CE5;
    Tree private tree;
    TreeV3Handler private handler;

    function setUp() public {
        vm.chainId(1);
        vm.warp(END - 8 days);
        vm.roll(1_000);
        tree = new Tree(OWNER);
        Tree.Definition[] memory defs = new Tree.Definition[](0);
        vm.startPrank(OWNER);
        tree.setJudgingTerms(vm.addr(KEY), 50, 50, 50, "Return winning wish IDs.", defs);
        tree.openSales();
        vm.stopPrank();
        handler = new TreeV3Handler(tree, OWNER, KEY);
        targetContract(address(handler));
    }

    function afterInvariant() public {
        emit log_named_uint("purchases", handler.purchases());
        emit log_named_uint("claims", handler.claims());
        emit log_named_uint("signed failures", handler.failures());
        emit log_named_uint("settlements", handler.settlements());
        emit log_named_uint("refused non-owner starts", handler.refusedStarts());
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 150
    /// forge-config: default.invariant.fail-on-revert = true
    function invariantBalanceEqualsGiftPoolPlusClaimable() public view {
        assertEq(address(tree).balance, tree.giftPool() + tree.totalClaimable(), "balance != liabilities");
        uint256 credited = tree.claimable(OWNER);
        for (uint256 i; i < handler.actorCount(); ++i) {
            credited += tree.claimable(handler.actors(i));
        }
        assertEq(credited, tree.totalClaimable(), "sum of credits != totalClaimable");
        assertEq(tree.wishCount(), tree.ornamentCount(), "one wish per ornament");
        assertLe(tree.activeAttempt(), tree.attemptCount());
        if (tree.settled()) {
            assertEq(tree.giftPool(), 0, "settled round still holds gifts");
            assertEq(tree.activeAttempt(), 0);
            assertEq(tree.winners().length, tree.winnerCount());
        } else {
            assertEq(tree.giftPool(), tree.totalGiftContributed(), "gifts left the reserve before settlement");
            assertEq(tree.winners().length, 0);
        }
    }
}
