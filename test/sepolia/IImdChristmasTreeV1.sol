// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @dev Subset of deployments/abi/ImdChristmasTree.json used by the pinned fork.
interface IImdChristmasTreeV1 {
    enum FailureRule {
        RefundBuyers,
        KeepOpen
    }

    enum Outcome {
        Pending,
        Settled,
        Refunding
    }

    struct Ornament {
        address owner;
        uint8 kind;
        uint24 color;
        uint16 slot;
        string wish;
    }

    struct Wish {
        address author;
        string wish;
    }

    error Unauthorized();
    error Frozen();
    error InvalidConfiguration();
    error UnsupportedFailureRule();
    error NotOpen();
    error InvalidSlot();
    error SlotTaken();
    error InvalidKind();
    error WrongPrice();
    error AlreadyEntered();
    error SettlementUnavailable();
    error InvalidWishId();
    error DuplicateWish();
    error RefundUnavailable();
    error NothingToClaim();

    event OrnamentBought(
        uint16 indexed slot, address indexed buyer, uint8 kind, uint24 color, string wish, address indexed referrer
    );
    event WishSubmitted(uint256 indexed wishId, address indexed author, string wish);
    event Settled(uint256[10] wishIds, uint256 amount);
    event RefundCredited(address indexed buyer, uint256 amount);
    event Claimed(address indexed account, uint256 amount);

    function owner() external view returns (address);
    function pendingOwner() external view returns (address);
    function feeBeneficiary() external view returns (address);
    function launched() external view returns (bool);
    function deadline() external view returns (uint256);
    function judge() external view returns (address);
    function winnerSharesBps(uint256 index) external view returns (uint16);
    function settlementWindow() external view returns (uint256);
    function failureRule() external view returns (FailureRule);
    function failureRuleConfigured() external view returns (bool);
    function judgingPolicySha256() external view returns (bytes32);
    function judgingPolicyURI() external view returns (string memory);
    function slotData() external view returns (uint16, bytes32);
    function SLOT_COUNT() external view returns (uint16);
    function price(uint8 kind) external view returns (uint256);
    function prices() external view returns (uint256[7] memory);
    function treasury() external view returns (uint256);
    function totalClaimable() external view returns (uint256);
    function claimable(address account) external view returns (uint256);
    function treasuryContribution(address buyer) external view returns (uint256);
    function hasWish(address author) external view returns (bool);
    function wishCount() external view returns (uint256);
    function wishesPage(uint256 start, uint256 count) external view returns (Wish[] memory);
    function ornamentCount() external view returns (uint256);
    function ornaments(uint16 slot) external view returns (address, uint8, uint24, uint16, string memory);
    function ornamentsPage(uint256 start, uint256 count) external view returns (Ornament[] memory);
    function slotsOf(address account) external view returns (uint16[] memory);
    function outcome() external view returns (Outcome);
    function settlementEnd() external view returns (uint256);
    function refundsAvailable() external view returns (bool);
    function setDeadline(uint256 value) external;
    function setJudge(address value) external;
    function setWinnerSharesBps(uint16[10] calldata shares) external;
    function setSettlementWindow(uint256 value) external;
    function setFailureRule(FailureRule value) external;
    function setJudgingPolicy(bytes32 digest, string calldata uri) external;
    function setSlotData(uint16 version, bytes32 digest) external;
    function launch() external;
    function buy(uint16 slot, uint8 kind, uint24 color, string calldata wish, address referrer) external payable;
    function submitWish(string calldata wish) external;
    function settle(uint256[10] calldata wishIds) external;
    function declareShortfall() external;
    function refund() external;
    function claim() external;
}
