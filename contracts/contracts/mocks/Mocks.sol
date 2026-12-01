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
