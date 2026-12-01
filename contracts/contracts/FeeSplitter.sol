// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IMontraHook {
    function claim(bytes32 poolId, address to) external;
    function updateRecipient(bytes32 poolId, address newRecipient) external;
    function lowerTotalFee(bytes32 poolId, uint24 newFee) external;
    function lockFee(bytes32 poolId) external;
}

interface IPrizePool {
    function fund() external payable;
}

/// @title Montra creator-fee recipient that splits every fee 50/50 on-chain
/// @notice Set this contract as the token's creator-fee recipient at launch.
///         Anyone can call claim(): it pulls the fees from the Montra hook and sends exactly half to the
///         PrizePool and half to the Treasury. No key decides the split or where the money goes.
contract FeeSplitter is AccessControl, ReentrancyGuard {
    IMontraHook public immutable hook;
    address public immutable treasury;
    address public immutable prizePool;
    bytes32 public poolId;

    uint256 public totalSplit;
    uint256 public totalToPrizes;
    uint256 public totalToTreasury;

    event PoolIdSet(bytes32 poolId);
    event Split(uint256 amount, uint256 toPrizes, uint256 toTreasury);

    error PoolIdAlreadySet();
    error PoolIdNotSet();
    error ZeroAddress();
    error SendFailed();

    constructor(address _hook, address _treasury, address _prizePool, address admin) {
        if (_hook == address(0) || _treasury == address(0) || _prizePool == address(0) || admin == address(0)) revert ZeroAddress();
        hook = IMontraHook(_hook);
        treasury = _treasury;
        prizePool = _prizePool;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    receive() external payable {}

    /// @notice One-time: the Montra pool id of our token (known only after launch).
    function setPoolId(bytes32 _poolId) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (poolId != bytes32(0)) revert PoolIdAlreadySet();
        poolId = _poolId;
        emit PoolIdSet(_poolId);
    }

    /// @notice Permissionless: pull creator fees from Montra into this contract, then split them.
    function claim() external nonReentrant {
        if (poolId == bytes32(0)) revert PoolIdNotSet();
        hook.claim(poolId, address(this));
        _split();
    }

    /// @notice Permissionless: split whatever HYPE is sitting here.
    function flush() external nonReentrant { _split(); }

    function _split() internal {
        uint256 bal = address(this).balance;
        if (bal == 0) return;
        uint256 toPrizes = bal / 2;
        uint256 toTreasury = bal - toPrizes;
        totalSplit += bal;
        totalToPrizes += toPrizes;
        totalToTreasury += toTreasury;
        IPrizePool(prizePool).fund{value: toPrizes}();
        (bool ok,) = treasury.call{value: toTreasury}("");
        if (!ok) revert SendFailed();
        emit Split(bal, toPrizes, toTreasury);
    }

    // ---- creator-only Montra settings, forwarded by the admin ----
    /// @dev Moves future creator fees elsewhere (e.g. to a newer splitter). Admin only.
    function updateRecipient(address newRecipient) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newRecipient == address(0)) revert ZeroAddress();
        hook.updateRecipient(poolId, newRecipient);
    }
    function lowerTotalFee(uint24 newFee) external onlyRole(DEFAULT_ADMIN_ROLE) { hook.lowerTotalFee(poolId, newFee); }
    function lockFee() external onlyRole(DEFAULT_ADMIN_ROLE) { hook.lockFee(poolId); }
}
