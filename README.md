# Protocol-Owned Treasury on Elysium (Montra)

Montra creator fees (HYPE) → **Treasury** → 50% Treasury-owned liquidity in our Montra pool, 50% holder prize draw every 15 minutes, run by the keeper (`keeper/src/draw.ts`, `npm run draw`).
No user deposits, no shares. Owned by a Safe multisig.

**Deployed (Elysium mainnet, 99901):**
- Treasury `0x8e309Ae10d93c8091dc11C09749dBc5F8A3810Aa` — [explorer](https://elysium.kinetiq.xyz/explorer/address/0x8e309Ae10d93c8091dc11C09749dBc5F8A3810Aa)
- PrizePool `0xf1349fEF33708D766A4249c344b6B1E33145ea37` — [explorer](https://elysium.kinetiq.xyz/explorer/address/0xf1349fEF33708D766A4249c344b6B1E33145ea37) (max 2 HYPE per round, 20 HYPE per day, 15-minute rounds)

## Prize payouts
Every 15 minutes the keeper runs the draw (`keeper/src/draw.ts`), moves the round's pot from the Treasury into the PrizePool
(`Treasury.execute(prizePool, pot, fund())`, allowlisted) and calls `PrizePool.payRound`, which pays 50/30/20 on-chain.
The pool only allows one payout per round, never a future round, caps the pot per round and per day, and stores a hash of
the published results file. A winner that can't receive HYPE gets it as `owed` and calls `claim(to)`.
Admin setup (once): `Treasury.setAllowedCall(0xf1349fEF33708D766A4249c344b6B1E33145ea37, 0xb60d4288, true)`.

```
contracts/   Hardhat project: Treasury.sol + tests + deploy script (Elysium mainnet 99901 / testnet 99801)
keeper/      TypeScript (viem) bot: claim fees → size buyback within limits → swap → burn
```

## Treasury roles
| Role | Who | Can |
|---|---|---|
| Admin | Safe multisig | allowlist calls, set limits, approve spenders, withdraw, unpause |
| Operator | keeper hot wallet | run **allowlisted** (target, function) calls, within per-call + daily HYPE limits; burn allowlisted tokens |
| Guardian | anyone trusted | pause only |

## Run
```bash
cd contracts && npm test                 # 7 tests
cp .env.example .env                     # fill ADMIN_SAFE, OPERATOR, GUARDIAN, DEPLOYER_KEY
npm run deploy:testnet

cd ../keeper && cp .env.example .env     # TREASURY_ADDRESS, TOKEN_ADDRESS, DRY_RUN=true
npm run once
```

## Launch order
1. Create Safe on Elysium (Safe 1.3.0 is deployed there — see addresses in `keeper/src/chain.ts` / Elysium docs).
2. Deploy Treasury (testnet first).
3. Launch token on Montra with **Creator fees → Another address = Treasury**.
4. From Safe: `setAllowedCall(montraClaim, selector)`, `setAllowedCall(montraRouter, swapSelector)`, `setBurnable(token)`.
5. Run keeper with `DRY_RUN=true`, then `false`.

## Blocked on Montra team
- Contract addresses + ABIs (registry, factory, hook, router, lens, fee claim).
- Can a **contract** be the creator-fee recipient, and who can call claim?
- Can outsiders add liquidity to a Montra v4 pool? (If yes → add an LP strategy instead of / alongside burn.)
- Who can lower/lock the fee?

Fill in `keeper/src/montra.ts` once you have them.

## Known limitation
The allowlist checks target + function, **not arguments**. A compromised operator key could call an allowlisted router
with a different recipient. Mitigations: per-call/daily limits (already in), keep the operator key on a server only,
and once the Montra router ABI is known, add a small adapter contract that hard-codes `recipient = treasury`.

## Out of scope (for now)
HyperCore trading — Elysium's read precompile / CoreWriter are not confirmed live and the token has no HyperCore listing.
