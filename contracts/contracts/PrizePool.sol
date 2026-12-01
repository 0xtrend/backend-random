// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Prize pool for the holder draw
/// @notice The Treasury sends the prize half here (operator calls Treasury.execute(pool, pot, fund())).
///         The keeper then pays each round's three winners 50% / 30% / 20%.
/// Limits that bound a stolen keeper key:
///  - one payout per round, rounds at least `roundSeconds` apart, round id = round end time (not in the future)
///  - pot per round <= maxPotPerRound, total paid per day <= dailyPayoutLimit
///  - the split is computed here, the keeper only chooses the winners
/// Each round also records a hash of the published results file, so anyone can match payouts to the draw.
contract PrizePool is AccessControl, Pausable, ReentrancyGuard {
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");

    uint256 public immutable roundSeconds;
    uint256 public maxPotPerRound;
    uint256 public dailyPayoutLimit;
    uint256 public paidToday;
    uint256 public dayStart;

    uint256 public lastRoundId;
    uint256 public totalFunded;
    uint256 public totalPaid;
    uint256 public roundsPaid;
    /// prizes a winner could not receive directly (e.g. a contract that rejects HYPE); claim(to) later
    mapping(address => uint256) public owed;
    uint256 public totalOwed;

    event Funded(address indexed from, uint256 amount);
    event RoundPaid(uint256 indexed roundId, uint256 pot, address[3] winners, uint256[3] amounts, bytes32 resultsHash);
    event PrizeOwed(address indexed winner, uint256 amount);
    event Claimed(address indexed winner, uint256 amount);
    event LimitsSet(uint256 maxPotPerRound, uint256 dailyPayoutLimit);
    event Withdrawn(address indexed to, uint256 amount);

    error BadRound();
    error PotTooLarge();
    error DailyLimit();
    error NotEnoughFunds();
    error BadWinners();
    error ZeroAddress();
    error NothingOwed();
    error CallFailed();

    constructor(address admin, address operator, address guardian, uint256 _roundSeconds, uint256 _maxPotPerRound, uint256 _dailyPayoutLimit) {
        if (admin == address(0) || operator == address(0) || guardian == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, operator);
        _grantRole(GUARDIAN_ROLE, guardian);
        roundSeconds = _roundSeconds;
        _setLimits(_maxPotPerRound, _dailyPayoutLimit);
        dayStart = block.timestamp;
    }

    receive() external payable { _funded(); }
    function fund() external payable { _funded(); }
    function _funded() internal { totalFunded += msg.value; emit Funded(msg.sender, msg.value); }

    /// @notice HYPE available for new rounds (excludes prizes already owed to winners).
    function available() public view returns (uint256) { return address(this).balance - totalOwed; }

    /// @param roundId end time of the round (unix seconds, multiple of roundSeconds)
    function payRound(uint256 roundId, uint256 pot, address[3] calldata winners, bytes32 resultsHash)
        external onlyRole(OPERATOR_ROLE) whenNotPaused nonReentrant
    {
        if (roundId % roundSeconds != 0 || roundId > block.timestamp || roundId < lastRoundId + roundSeconds) revert BadRound();
        if (pot > maxPotPerRound) revert PotTooLarge();
        if (pot > available()) revert NotEnoughFunds();
        if (block.timestamp >= dayStart + 1 days) { dayStart = block.timestamp; paidToday = 0; }
        if (paidToday + pot > dailyPayoutLimit) revert DailyLimit();
        for (uint256 i; i < 3; i++) {
            if (winners[i] == address(0)) revert BadWinners();
            for (uint256 j; j < i; j++) if (winners[i] == winners[j]) revert BadWinners();
        }

        lastRoundId = roundId;
        paidToday += pot;
        totalPaid += pot;
        roundsPaid++;

        uint256[3] memory amounts = [pot * 50 / 100, pot * 30 / 100, 0];
        amounts[2] = pot - amounts[0] - amounts[1];
        for (uint256 i; i < 3; i++) {
            // fixed gas stipend: a winner contract can't grief the round; failures become claimable
            (bool ok,) = winners[i].call{value: amounts[i], gas: 30_000}("");
            if (!ok) { owed[winners[i]] += amounts[i]; totalOwed += amounts[i]; emit PrizeOwed(winners[i], amounts[i]); }
        }
        emit RoundPaid(roundId, pot, winners, amounts, resultsHash);
    }

    /// @notice Winner collects a prize that could not be sent directly, to any address they choose.
    function claim(address to) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amt = owed[msg.sender];
        if (amt == 0) revert NothingOwed();
        owed[msg.sender] = 0;
        totalOwed -= amt;
        (bool ok,) = to.call{value: amt}("");
        if (!ok) revert CallFailed();
        emit Claimed(msg.sender, amt);
    }

    function pause() external {
        if (!hasRole(GUARDIAN_ROLE, msg.sender) && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert AccessControlUnauthorizedAccount(msg.sender, GUARDIAN_ROLE);
        _pause();
    }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }

    function setLimits(uint256 _maxPotPerRound, uint256 _dailyPayoutLimit) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setLimits(_maxPotPerRound, _dailyPayoutLimit);
    }
    function _setLimits(uint256 a, uint256 b) internal { maxPotPerRound = a; dailyPayoutLimit = b; emit LimitsSet(a, b); }

    /// @notice Admin can move unallocated HYPE out (never prizes already owed to winners).
    function withdraw(address to, uint256 amount) external onlyRole(DEFAULT_ADMIN_ROLE) nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount > available()) revert NotEnoughFunds();
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert CallFailed();
        emit Withdrawn(to, amount);
    }
}
