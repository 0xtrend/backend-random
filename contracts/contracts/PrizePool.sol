// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Prize pool for the holder draw (no caps, no withdrawals)
/// @notice Funded automatically by the FeeSplitter with half of every creator fee.
///         HYPE can only leave this contract as a prize to a round's three winners (50% / 30% / 20%).
///         There is no withdraw function, not even for the admin.
/// Flow per round:
///  1. propose(roundId, pot, winners, resultsHash)  keeper, once per round, pot <= what's in the pool
///  2. wait `vetoDelay` seconds: the guardian can veto a wrong round (its pot stays for the next round)
///  3. finalize(roundId)  anyone, pays the winners
/// A stolen keeper key can therefore at most propose itself as winner, and the guardian can veto it.
contract PrizePool is AccessControl, Pausable, ReentrancyGuard {
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");

    uint256 public immutable roundSeconds;
    uint256 public immutable vetoDelay;

    struct Pending {
        uint256 roundId;
        uint256 pot;
        uint256 readyAt;
        address[3] winners;
        bytes32 resultsHash;
    }
    Pending public pending; // roundId == 0 means none

    uint256 public lastRoundId;
    uint256 public totalFunded;
    uint256 public totalPaid;
    uint256 public roundsPaid;
    /// prizes a winner could not receive directly (e.g. a contract that rejects HYPE); claim(to) later
    mapping(address => uint256) public owed;
    uint256 public totalOwed;

    event Funded(address indexed from, uint256 amount);
    event RoundProposed(uint256 indexed roundId, uint256 pot, address[3] winners, bytes32 resultsHash, uint256 readyAt);
    event RoundVetoed(uint256 indexed roundId);
    event RoundPaid(uint256 indexed roundId, uint256 pot, address[3] winners, uint256[3] amounts, bytes32 resultsHash);
    event PrizeOwed(address indexed winner, uint256 amount);
    event Claimed(address indexed winner, address to, uint256 amount);

    error BadRound();
    error RoundPending();
    error NoPendingRound();
    error TooEarly();
    error NotEnoughFunds();
    error BadWinners();
    error ZeroAddress();
    error NothingOwed();
    error CallFailed();

    constructor(address admin, address operator, address guardian, uint256 _roundSeconds, uint256 _vetoDelay) {
        if (admin == address(0) || operator == address(0) || guardian == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, operator);
        _grantRole(GUARDIAN_ROLE, guardian);
        roundSeconds = _roundSeconds;
        vetoDelay = _vetoDelay;
    }

    receive() external payable { _funded(); }
    function fund() external payable { _funded(); }
    function _funded() internal { totalFunded += msg.value; emit Funded(msg.sender, msg.value); }

    /// @notice HYPE available for the next round (excludes owed prizes and a pending round's pot).
    function available() public view returns (uint256) {
        return address(this).balance - totalOwed - (pending.roundId == 0 ? 0 : pending.pot);
    }

    /// @param roundId end time of the round (unix seconds, multiple of roundSeconds)
    function propose(uint256 roundId, uint256 pot, address[3] calldata winners, bytes32 resultsHash)
        external onlyRole(OPERATOR_ROLE) whenNotPaused
    {
        if (pending.roundId != 0) revert RoundPending();
        if (roundId == 0 || roundId % roundSeconds != 0 || roundId > block.timestamp || roundId <= lastRoundId) revert BadRound();
        if (pot == 0 || pot > available()) revert NotEnoughFunds();
        for (uint256 i; i < 3; i++) {
            if (winners[i] == address(0)) revert BadWinners();
            for (uint256 j; j < i; j++) if (winners[i] == winners[j]) revert BadWinners();
        }
        lastRoundId = roundId;
        pending = Pending(roundId, pot, block.timestamp + vetoDelay, winners, resultsHash);
        emit RoundProposed(roundId, pot, winners, resultsHash, block.timestamp + vetoDelay);
    }

    /// @notice Guardian or admin cancels the pending round; its pot stays in the pool for the next round.
    function veto() external {
        if (!hasRole(GUARDIAN_ROLE, msg.sender) && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert AccessControlUnauthorizedAccount(msg.sender, GUARDIAN_ROLE);
        if (pending.roundId == 0) revert NoPendingRound();
        emit RoundVetoed(pending.roundId);
        delete pending;
    }

    /// @notice Anyone can pay out the pending round once the veto window has passed.
    function finalize() external whenNotPaused nonReentrant {
        Pending memory p = pending;
        if (p.roundId == 0) revert NoPendingRound();
        if (block.timestamp < p.readyAt) revert TooEarly();
        delete pending;
        totalPaid += p.pot;
        roundsPaid++;

        uint256[3] memory amounts = [p.pot * 50 / 100, p.pot * 30 / 100, 0];
        amounts[2] = p.pot - amounts[0] - amounts[1];
        for (uint256 i; i < 3; i++) {
            // fixed gas stipend: a winner contract can't block the round; failures become claimable
            (bool ok,) = p.winners[i].call{value: amounts[i], gas: 30_000}("");
            if (!ok) { owed[p.winners[i]] += amounts[i]; totalOwed += amounts[i]; emit PrizeOwed(p.winners[i], amounts[i]); }
        }
        emit RoundPaid(p.roundId, p.pot, p.winners, amounts, p.resultsHash);
    }

    /// @notice A winner collects a prize that could not be sent directly, to any address they choose.
    function claim(address to) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amt = owed[msg.sender];
        if (amt == 0) revert NothingOwed();
        owed[msg.sender] = 0;
        totalOwed -= amt;
        (bool ok,) = to.call{value: amt}("");
        if (!ok) revert CallFailed();
        emit Claimed(msg.sender, to, amt);
    }

    function pause() external {
        if (!hasRole(GUARDIAN_ROLE, msg.sender) && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert AccessControlUnauthorizedAccount(msg.sender, GUARDIAN_ROLE);
        _pause();
    }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }

    function pendingWinners() external view returns (address[3] memory) { return pending.winners; }
}
