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
account for both sign-in buttons, a working faucet/deposit/withdraw, a simulated live draw and verifiable sample draws.

## Going live (devnet)

1. Program deployed and pool initialized (`initialize_pool(pool_id, interval, relayer)`), with `relayer` = the public
   key of `RELAYER_SECRET_KEY`. Set `NEXT_PUBLIC_PROGRAM_ID` and `NEXT_PUBLIC_POOL_ID`.
2. Fund the relayer with devnet SOL (it pays credit/withdraw/crank fees and DrawRecord rent) and the faucet wallet with
   devnet USDC from faucet.circle.com (or use a mock mint whose mint authority is the faucet key).
3. Pollar dashboard (Test mode app): enable **Solana** (Wallets > Settings), add the USDC mint
   `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` under Wallets > Tokens with **sponsor transfers** on (gasless), add the
   site origins under Developers > Websites, then set `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` and `POLLAR_SECRET_KEY`.
4. Optional: call `GET /api/crank` from a cron so draws start and finish without anyone watching.

After program changes: `anchor build` in the repo root, then `npm run sync-idl && npm run check-idl`.

## Map

| Path | What |
| --- | --- |
| `app/page.tsx`, `app/app`, `app/draws`, `app/draws/[round]`, `app/live` | Landing, dashboard, past draws, draw detail with "Verify this draw", live draw |
| `app/api/credit` | Pollar deposit: verify token (Pollar `POST /v3/tokens/verify`), check the payment tx, `credit_deposit` |
| `app/api/withdraw` | Pollar withdraw: verify token, relayer signs `withdraw` (funds only go to the owner's ATA) |
| `app/api/faucet` | Test USDC (+ a little SOL for Phantom users), rate-limited |
| `app/api/crank` | `start_draw` / `draw` / `rearm_draw` when due |
| `lib/program.ts` | Anchor 1.x client (`@anchor-lang/core`): PDAs, fetchers, events, instruction builders |
| `lib/verifyDraw.ts` | The SPEC verification algorithm (tested against `../docs/draw-test-vector.json`) |
| `components/PollarLayer.tsx` | Pollar provider, Google login, Solana address, access token, `sendPayment` |
| `lib/actions.ts` | Deposit / withdraw / faucet / draw for Phantom, Pollar and demo sessions |
| `lib/mock.ts` | Demo-mode data |
