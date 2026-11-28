# LuckySave web app

Next.js 16 (App Router, TypeScript, Tailwind v4) front end and API routes for LuckySave. The contract between
this app and the program is `../docs/SPEC.md`.

## Run

```bash
npm install
cp .env.example .env.local   # leave PROGRAM_ID / POOL_ID empty for demo mode
npm run dev                  # http://localhost:3000
npm test                     # verifier + program-client tests
npm run lint && npm run build
```

Without `NEXT_PUBLIC_PROGRAM_ID` / `NEXT_PUBLIC_POOL_ID` the app runs in **demo mode**: labelled sample data, a demo
account for both sign-in buttons, a working faucet/deposit/withdraw, sample prize circles (and creating new ones), a
simulated live draw and verifiable sample draws. The demo follows the program's rules: $1 minimum, fresh money counts
from the draw after next, a withdrawal leaves $0 or at least $1.

## Going live (devnet)

1. Program deployed (current build) and the featured circle created with
   `initialize_pool(pool_id, name, draw_interval_secs, relayer)`, where `relayer` is the public key of
   `RELAYER_SECRET_KEY`: run `node scripts/init-pool.mjs 1w --prize 5` (it prints `NEXT_PUBLIC_POOL_ID`). Set
   `NEXT_PUBLIC_PROGRAM_ID` and `NEXT_PUBLIC_POOL_ID`. Step by step, with the Vercel variables:
   [../docs/OPERATIONS.md](../docs/OPERATIONS.md).
2. Fund the relayer with devnet SOL (it pays sweep/credit/withdraw/crank fees, DrawRecord rent, and about 0.002 SOL of
   rent per Google saver's deposit box, once per circle) and the faucet wallet with devnet USDC from faucet.circle.com
   (or use a mock mint whose mint authority is the faucet key).
3. Pollar dashboard (Test mode app): enable **Solana** (Wallets > Settings), add the USDC mint
   `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` under Wallets > Tokens with **sponsor transfers** on (gasless), add the
   site origins under Developers > Websites, then set `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` and `POLLAR_SECRET_KEY`.
4. Optional: call `GET /api/crank` (or `/api/crank?pool=<circle id>`) from a cron so draws start and finish without
   anyone watching.

After program changes: `anchor build` in the repo root, then `npm run sync-idl && npm run check-idl`.

## Map

| Path | What |
| --- | --- |
| `app/page.tsx`, `app/app`, `app/draws`, `app/draws/[round]`, `app/live` | Landing, dashboard, past draws, draw detail with "Verify this draw", live draw (the featured circle) |
| `app/circles`, `app/circles/new`, `app/c/[poolId]`, `app/c/[poolId]/draws/[round]` | Prize circles: list (getProgramAccounts), create (Phantom signs `initialize_pool` + `fund_prize`), a circle's page (dashboard, share, add to prize, run draw), its draws |
| `app/api/config` | Public settings only: relayer public key, program id, mint, featured circle |
| `app/api/deposit-box` | Pollar deposit, step 1 (first deposit in a circle): verify the token, then create the saver's deposit box token account, ATA(PDA ["deposit", pool, owner], mint), paid by the relayer |
| `app/api/sweep` | Pollar deposit, step 2: `{ pool, owner }`, no token. The relayer pays the fee for `sweep_deposit(owner)` (permissionless: the box decides who is credited). Validated, rate-limited, and checked first (empty box, draw running, under $1, full circle), so a failing sweep costs nothing |
| `app/api/credit` | Pollar deposit fallback, when Pollar refuses the deposit box (featured circle only): verify token (Pollar `POST /v3/tokens/verify`), check the payment tx, forward it into the vault, `credit_deposit` |
| `app/api/withdraw` | Pollar withdraw: verify token, relayer signs `withdraw` (funds only go to the owner's ATA) |
| `app/api/faucet` | Test USDC (+ a little SOL for Phantom users), rate-limited |
| `app/api/crank` | `start_draw` / `draw` / `rearm_draw` when due; `?pool=<circle id>` (default: featured) |
| `lib/program.ts` | Anchor 1.x client (`@anchor-lang/core`): PDAs, fetchers (per circle), `fetchCircles`, events, instruction builders incl. `buildInitializePoolIx` |
| `lib/circles.ts`, `lib/circle-context.tsx` | Circle helpers (ids, name rules, draw weights and chance) and the context that tells every component which circle it shows |
| `scripts/init-pool.mjs` | Creates the featured circle with the CLI wallet (see docs/OPERATIONS.md) |
| `lib/verifyDraw.ts` | The SPEC verification algorithm: sha256(hash A ‖ hash B ‖ pool ‖ u32_le(round)), the ticket and the walk, plus the block-slot rule (tested against `../docs/draw-test-vector.json`) |
| `components/PollarLayer.tsx` | Pollar provider, Google login, Solana address, access token, `sendPayment` |
| `lib/actions.ts` | Deposit / withdraw / faucet / draw for Phantom, Pollar and demo sessions. Pollar deposits: open the box if needed, `sendPayment` to the deposit box, then `/api/sweep`; the `/api/credit` fallback only if Pollar refuses the box address and nothing was sent |
| `lib/mock.ts` | Demo-mode data |
