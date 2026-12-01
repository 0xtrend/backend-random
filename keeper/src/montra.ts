import { encodeFunctionData, parseAbi, type Address, type Hex } from "viem";

/**
 * Montra integration — PLACEHOLDERS.
 * Montra's public docs give no contract addresses, ABIs or function names.
 * Fill these in once the Montra team sends: registry/factory/hook/router addresses + ABIs,
 * the creator-fee claim function, and confirmation a contract can be the fee recipient.
 *
 * Each builder returns calldata that the Treasury runs via execute(target, value, data).
 * The admin Safe must allowlist (target, selector) first.
 */

export type Call = { target: Address; value: bigint; data: Hex; label: string };

/**
 * Montra launch hook on Elysium — found on-chain (not in docs), verified 2026-12-01 by simulation:
 *  - claim(poolId, to): only recipientOf(poolId) may call (else NotRecipient()). `to` is free.
 *  - updateRecipient(poolId, newRecipient): only current recipient.
 *  - lowerTotalFee(poolId, fee): recipient only, fails with FeeIsLocked() once lockFee() is called.
 *  - pendingCreator(poolId): unclaimed creator fees.
 */
export const MONTRA_HOOK: Address = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec";
export const MONTRA_FACTORY: Address = "0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15";
export const UNIV4_POOL_MANAGER: Address = "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1";

export const montraHookAbi = parseAbi([
  "function claim(bytes32 poolId, address to)",
  "function pendingCreator(bytes32 poolId) view returns (uint256)",
  "function recipientOf(bytes32 poolId) view returns (address)",
  "function quoteOf(bytes32 poolId) view returns (address)",
  "function currentBuyFeeRate(bytes32 poolId) view returns (uint24)",
  "function updateRecipient(bytes32 poolId, address newRecipient)",
  "function lowerTotalFee(bytes32 poolId, uint24 fee)",
  "function lockFee(bytes32 poolId)",
]);

/** Claim accrued creator fees to the treasury (treasury must be recipientOf(poolId)). */
export function buildClaimCreatorFees(treasury: Address, poolId: Hex): Call {
  return {
    target: MONTRA_HOOK,
    value: 0n,
    data: encodeFunctionData({ abi: montraHookAbi, functionName: "claim", args: [poolId, treasury] }),
    label: "montra.claim",
  };
}

/** Swap HYPE -> token through Montra's router, output to the treasury. */
export function buildBuyback(_treasury: Address, _token: Address, _hypeIn: bigint, _minOut: bigint): Call | null {
  // TODO(montra): router swap with recipient = treasury and a real minOut from a quote (lens/API).
  return null;
}

/** Quote expected token out for hypeIn, to set slippage protection. */
export async function quoteBuy(_token: Address, _hypeIn: bigint): Promise<bigint | null> {
  // TODO(montra): use Montra lens contract or https://api.montraxyz.com once endpoints are known.
  return null;
}

/**
 * Add HYPE (+ reserved project tokens) to the Treasury-owned position in our Montra pool.
 * Returns null until confirmed: the Montra hook implements beforeAddLiquidity and may block
 * outside LPs. Ask Montra which contract/function to call, then return it here and allowlist it.
 */
export function buildAddLiquidity(_treasury: Address, _token: Address, _hypeIn: bigint): Call | null {
  return null;
}
