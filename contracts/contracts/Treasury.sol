// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title Protocol-owned treasury (no deposits, no shares)
/// @notice Receives Montra creator fees (HYPE) and lets a keeper bot put them to work
///         ONLY through calls the admin multisig has explicitly allowlisted.
/// Roles:
///  - DEFAULT_ADMIN_ROLE (Safe multisig): allowlists, limits, withdrawals, unpause.
///  - OPERATOR_ROLE (keeper bot hot wallet): runs allowlisted calls within limits.
///  - GUARDIAN_ROLE: can pause instantly; cannot move funds.
contract Treasury is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// target => function selector => allowed for operator
    mapping(address => mapping(bytes4 => bool)) public allowedCall;
    /// tokens the operator may burn (send to DEAD)
    mapping(address => bool) public burnable;

    uint256 public maxHypePerCall;
    uint256 public dailyHypeLimit;
    uint256 public spentToday;
    uint256 public dayStart;

    // Accounting (raw HYPE in; per-token burns)
    uint256 public totalHypeReceived;
    mapping(address => uint256) public totalBurned;

    event HypeReceived(address indexed from, uint256 amount);
    event CallAllowed(address indexed target, bytes4 indexed selector, bool allowed);
    event BurnableSet(address indexed token, bool allowed);
    event LimitsSet(uint256 maxHypePerCall, uint256 dailyHypeLimit);
    event Executed(address indexed target, bytes4 indexed selector, uint256 value, bytes result);
    event Burned(address indexed token, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    error CallNotAllowed(address target, bytes4 selector);
    error PerCallLimit(uint256 value, uint256 max);
    error DailyLimit(uint256 wouldSpend, uint256 limit);
    error NotBurnable(address token);
    error CallFailed(bytes reason);
    error ZeroAddress();

    constructor(address admin, address operator, address guardian, uint256 _maxHypePerCall, uint256 _dailyHypeLimit) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        if (operator != address(0)) _grantRole(OPERATOR_ROLE, operator);
        if (guardian != address(0)) _grantRole(GUARDIAN_ROLE, guardian);
        _setLimits(_maxHypePerCall, _dailyHypeLimit);
        dayStart = block.timestamp;
    }

    receive() external payable {
        totalHypeReceived += msg.value;
        emit HypeReceived(msg.sender, msg.value);
    }

    // ---------------- Operator ----------------

    /// @notice Run an allowlisted call (e.g. Montra claim, router swap). HYPE value is rate-limited.
    function execute(address target, uint256 value, bytes calldata data)
        external
        onlyRole(OPERATOR_ROLE)
        whenNotPaused
        nonReentrant
        returns (bytes memory result)
    {
        bytes4 selector = data.length >= 4 ? bytes4(data[:4]) : bytes4(0);
        if (!allowedCall[target][selector]) revert CallNotAllowed(target, selector);
        _spend(value);
        bool ok;
        (ok, result) = target.call{value: value}(data);
        if (!ok) revert CallFailed(result);
        emit Executed(target, selector, value, result);
    }

    /// @notice Permanently burn tokens held by the treasury (buyback-and-burn).
    function burn(address token, uint256 amount) external onlyRole(OPERATOR_ROLE) whenNotPaused nonReentrant {
        if (!burnable[token]) revert NotBurnable(token);
        totalBurned[token] += amount;
        IERC20(token).safeTransfer(DEAD, amount);
        emit Burned(token, amount);
    }

    // ---------------- Guardian ----------------

    function pause() external {
        if (!hasRole(GUARDIAN_ROLE, msg.sender) && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) {
            revert AccessControlUnauthorizedAccount(msg.sender, GUARDIAN_ROLE);
        }
        _pause();
    }

    // ---------------- Admin (Safe) ----------------

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function setAllowedCall(address target, bytes4 selector, bool allowed) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (target == address(0)) revert ZeroAddress();
        allowedCall[target][selector] = allowed;
        emit CallAllowed(target, selector, allowed);
    }

    function setBurnable(address token, bool allowed) external onlyRole(DEFAULT_ADMIN_ROLE) {
        burnable[token] = allowed;
        emit BurnableSet(token, allowed);
    }

    function setLimits(uint256 _maxHypePerCall, uint256 _dailyHypeLimit) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setLimits(_maxHypePerCall, _dailyHypeLimit);
    }

    /// @notice Approve a spender (e.g. Montra router / Permit2). Admin-only so the bot can't approve arbitrary addresses.
    function approveToken(address token, address spender, uint256 amount) external onlyRole(DEFAULT_ADMIN_ROLE) {
        IERC20(token).forceApprove(spender, amount);
    }

    /// @notice Move funds out. token = address(0) for native HYPE.
    function withdraw(address token, address to, uint256 amount) external onlyRole(DEFAULT_ADMIN_ROLE) nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (token == address(0)) {
            (bool ok, bytes memory r) = to.call{value: amount}("");
            if (!ok) revert CallFailed(r);
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
        emit Withdrawn(token, to, amount);
    }

    // ---------------- Internal ----------------

    function _setLimits(uint256 _maxHypePerCall, uint256 _dailyHypeLimit) internal {
        maxHypePerCall = _maxHypePerCall;
        dailyHypeLimit = _dailyHypeLimit;
        emit LimitsSet(_maxHypePerCall, _dailyHypeLimit);
    }

    function _spend(uint256 value) internal {
        if (value == 0) return;
        if (value > maxHypePerCall) revert PerCallLimit(value, maxHypePerCall);
        if (block.timestamp >= dayStart + 1 days) {
            dayStart = block.timestamp;
            spentToday = 0;
        }
        uint256 next = spentToday + value;
        if (next > dailyHypeLimit) revert DailyLimit(next, dailyHypeLimit);
        spentToday = next;
    }
}
