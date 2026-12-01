// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockToken is ERC20 {
    constructor() ERC20("Mock", "MOCK") {}
    function mint(address to, uint256 amt) external { _mint(to, amt); }
}

/// Stands in for a Montra "swap HYPE -> token" router until real ABIs exist.
contract MockRouter {
    MockToken public immutable token;
    constructor(MockToken t) { token = t; }
    function buy(address to) external payable { token.mint(to, msg.value * 1000); }
}

/// Contract with no receive(): HYPE sent to it fails.
contract Rejecter {
    function claimFrom(address pool, address to) external { (bool ok,) = pool.call(abi.encodeWithSignature("claim(address)", to)); require(ok, "claim failed"); }
}

/// Minimal stand-in for the Montra launch hook: holds creator fees, only the recipient can claim.
contract MockHook {
    address public recipient;
    constructor(address r) { recipient = r; }
    receive() external payable {}
    function claim(bytes32, address to) external {
        require(msg.sender == recipient, "NotRecipient");
        (bool ok,) = to.call{value: address(this).balance}("");
        require(ok, "send");
    }
    function updateRecipient(bytes32, address n) external { require(msg.sender == recipient, "NotRecipient"); recipient = n; }
    function lowerTotalFee(bytes32, uint24) external {}
    function lockFee(bytes32) external {}
}
