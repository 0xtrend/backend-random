# Protocol-Owned Treasury on Elysium (Montra)

Montra creator fees (HYPE) → **Treasury** → 50% Treasury-owned liquidity in our Montra pool, 50% holder prize draw every 15 minutes, run by the keeper (`keeper/src/draw.ts`, `npm run draw`).
No user deposits, no shares. Owned by a Safe multisig.

**Deployed (Elysium mainnet, 99901):**
- Treasury `0x8e309Ae10d93c8091dc11C09749dBc5F8A3810Aa` — [explorer](https://elysium.kinetiq.xyz/explorer/address/0x8e309Ae10d93c8091dc11C09749dBc5F8A3810Aa)
- FeeSplitter `0xff0193861B40A4cD05212F698B67A76637944373` — [explorer](https://elysium.kinetiq.xyz/explorer/address/0xff0193861B40A4cD05212F698B67A76637944373) (the Montra creator-fee recipient)
- PrizePool `0xD7155ce9fa3f483E9C617074264Ec563864e88c2` — [explorer](https://elysium.kinetiq.xyz/explorer/address/0xD7155ce9fa3f483E9C617074264Ec563864e88c2) (15-minute rounds, 5-minute veto window)

## How fees move (no caps, nothing drainable)
1. Montra creator fees → **FeeSplitter**. Anyone can call `claim()`: it pulls the fees and sends exactly 50% to the
   PrizePool and 50% to the Treasury. No key chooses the split.
2. Every 15 minutes the keeper runs the draw (`keeper/src/draw.ts`) and calls `PrizePool.propose(round, pot, winners, resultsHash)`.
   The pot can't exceed what's in the pool, one round at a time, no repeats or future rounds.
3. After 5 minutes anyone calls `finalize()` and the winners get 50/30/20. During those 5 minutes the guardian can `veto()`
   a wrong round; its pot stays for the next one.
4. **The PrizePool has no withdraw function.** HYPE leaves it only as prizes. A winner that can't receive HYPE gets it as `owed`
   and calls `claim(to)`.

At launch: creator fees → FeeSplitter (`0xff0193861B40A4cD05212F698B67A76637944373`), then the admin calls `FeeSplitter.setPoolId(poolId)` once.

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

## Testing against real Montra
`FORK=1 POOL_ID=<live HYPE pool with unclaimed fees> npx hardhat run scripts/fork-check.ts` (in `contracts/`) copies
Elysium locally, points that pool's real creator fees at our FeeSplitter, claims, and runs a full round
(veto, propose, finalize). Nothing is sent to the real chain.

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
