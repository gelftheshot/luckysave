# LuckySave operations (devnet)

How to take the app from demo mode to a live devnet deployment: make the relayer key, create the featured prize
circle with `app/scripts/init-pool.mjs`, and set the Vercel environment. The contract is `docs/SPEC.md`.

## 0. Go-live checklist (state on 28 Nov 2026)

Done on devnet: the current program build is deployed, and the featured circle exists.

| What | Value (all public) |
| --- | --- |
| Live site | https://luckysave-lovat.vercel.app |
| Program | `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` |
| Featured circle | "LuckySave Global", id `14404972323098870850`, address `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd`, draws every 10 minutes, started with a $5 prize, created by `HBbWM3DhCEpwm6MkM1MptfxKVR6NPcrdRTP89G24QgC2` |
| Relayer (public key) | `8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68` (held 1 SOL and 20 USDC on 28 Nov) |
| Mint | Circle's devnet USDC, `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |

Still to do, in this order:

1. **Commit and push** the working tree. The live site still serves the commit before Circles, Blinks and deposit
   boxes, and that build cannot decode the redeployed program's accounts, so setting the variables alone is not enough.
2. **Vercel > Settings > Environment Variables (Production):** `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_PROGRAM_ID`,
   `NEXT_PUBLIC_POOL_ID=14404972323098870850`, `NEXT_PUBLIC_USDC_MINT`, `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY`,
   `POLLAR_SECRET_KEY`, `RELAYER_SECRET_KEY`, and (recommended) `FAUCET_SECRET_KEY` for a separate faucet wallet
   (section 5). Then **redeploy**: `NEXT_PUBLIC_*` values are built into the site.
3. **Check:** `curl https://luckysave-lovat.vercel.app/api/config` answers `"mock":false` and
   `"relayer":"8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68"`; `/circles` lists "LuckySave Global"; the yellow demo
   banner is gone.
4. **Pollar dashboard:** add `luckysave-lovat.vercel.app` under Developers > Websites, and check that Pollar's gas
   wallet has devnet SOL.
5. **Fund the relayer with 4 to 5 devnet SOL** (it sat exactly at the old 1 SOL reserve). It pays the featured
   circle's DrawRecord rent (about 0.02 SOL per draw, so about 0.12 SOL an hour at 10-minute draws), sweeps, Google
   withdrawals and new deposit boxes. Below 0.5 SOL the server stops paying for other circles' draws and boxes.
6. **Fund the faucet with test dollars:** each "Get test dollars" sends $5, so 200 USDC serves about 40 judges, and
   the featured circle's sponsor prize takes $1 per draw (section 7). Use faucet.circle.com from several addresses, or
   switch to a 6-decimal mock mint whose mint authority is the faucet (then the faucet mints; that needs a new featured
   circle created with `--mint`, and the mint added in Pollar with sponsored transfers).
7. **Keep draws running:** ping `https://luckysave-lovat.vercel.app/api/crank` every minute from cron-job.org (a
   GET; Vercel Hobby crons run once a day).
8. **Test one Google deposit of $1** on the live site and open the transaction linked in the success notice:
   `sweep_deposit` means the deposit-box route works, `credit_deposit` means Pollar refused the box and the forwarding
   fallback ran (section 8a). Update the Pollar paragraph in docs/SUBMISSION.md and the 0:33 line in
   docs/VIDEO-SCRIPT.md to match.
9. **GitHub:** move docs/README-DRAFT.md to the repo root as README.md, and change the repo description to
   "Prize-linked savings on Solana: save dollars, withdraw anytime, win prize draws anyone can re-check".

## 1. What you need

- Solana CLI 3.x (`solana`, `solana-keygen`) and Node 20.12 or newer (Node 22 or 24 recommended).
  ```bash
  export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
  cd app && npm install
  ```
- A CLI wallet with devnet SOL at `~/.config/solana/id.json`. It becomes the featured circle's **authority** (its admin:
  it can change the draw schedule, rotate the relayer and sweep unallocated money into the prize; it can never move
  savings or the prize out of the vault). Creating a circle costs about 0.031 SOL of rent.
- The **current** program build deployed at `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` (section 3).

## 2. Make the relayer key

The relayer is the server's key. It sweeps Google-login (Pollar) savers' deposit boxes into their savings (anyone may;
the relayer just pays the fee), credits fallback payments, withdraws for those savers (only to their own token account),
and pays the fees of `/api/deposit-box`, `/api/sweep`, `/api/credit`, `/api/withdraw` and `/api/crank`. Circles created
in the app use it too, so Google savers can join them.

```bash
solana-keygen new --no-bip39-passphrase -o ~/.config/solana/luckysave-relayer.json
solana-keygen pubkey ~/.config/solana/luckysave-relayer.json        # the public key: safe to share
solana airdrop 2 "$(solana-keygen pubkey ~/.config/solana/luckysave-relayer.json)" --url devnet   # or faucet.solana.com
```

If a relayer key already exists, reuse it: the app's `RELAYER_SECRET_KEY` must be the key the featured circle was
created with.

The file holds the **secret** key as a JSON array of 64 numbers, and that array is the value of `RELAYER_SECRET_KEY`.
Treat it like a password: keep the file outside the repository, and never commit it, paste it into an issue or chat, or
prefix it with `NEXT_PUBLIC_`. To add it to `app/.env.local` (git ignores `.env*`):

```bash
printf 'RELAYER_SECRET_KEY=%s\n' "$(tr -d ' \n' < ~/.config/solana/luckysave-relayer.json)" >> app/.env.local
```

Keep the relayer well above 0.5 SOL (fund it with 4 to 5). Each draw creates a DrawRecord (about 0.02 SOL of rent,
paid by whoever runs `draw`). Each Google saver's deposit box needs a token account (about 0.002 SOL of rent, once per
saver and circle, opened by `/api/deposit-box`), and each fallback deposit creates a credit receipt (about 0.0017 SOL).
Below its 0.5 SOL reserve (`RELAYER_RESERVE_LAMPORTS` in `app/lib/server/env.ts`) the server keeps doing only what
nobody else can: Google savers' withdrawals, sweeps and the featured circle's draws. Other circles' draws, their new
deposit boxes and fallback credits wait (a wallet can still run those draws).

## 3. Deploy the current program build

The Pool account gained `creator` and `name`, `initialize_pool` takes a name, the DrawRecord now stores two block hashes
(A and B), and `sweep_deposit` is new, so the deployed program must be the current build before any circle is created.
Do not initialize a circle with an older build.

```bash
anchor build                                                          # repo root
solana program show 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ --url devnet   # compare with target/deploy/luckysave.so
# If the new .so is larger than the program's data account, extend it first. On 28 Nov the build was 374,208 bytes and
# devnet's program data 344,368 bytes, so extend by at least about 30 KB:
solana program extend 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ 40000 --url devnet
solana program deploy target/deploy/luckysave.so --program-id target/deploy/luckysave-keypair.json --url devnet
cd app && npm run sync-idl && npm run check-idl                        # keep app/lib/idl in step with the build
```

`init-pool.mjs` refuses to send if the deployed program is older than the app's IDL (see below), so a missed deploy is
caught before anything is created.

## 4. Create the featured circle

```bash
cd app
node scripts/init-pool.mjs 1w --prize 5 --dry-run    # checks and simulates; sends nothing
node scripts/init-pool.mjs 1w --prize 5              # creates "LuckySave Global" and funds a 5 USDC prize
```

- **Interval** (required): `2m` (for a demo), `1h`, `1d`, `1w`, or seconds from 60 to 2592000.
- `--prize <usdc>` (optional) funds the first prize from the CLI wallet's USDC account. Get devnet USDC at
  faucet.circle.com (network: Solana Devnet).
- Settings come from the environment, else from `app/.env.local` (or `--env-file <path>`):
  `RELAYER_SECRET_KEY` (only its public key is used), `NEXT_PUBLIC_RPC_URL` (default devnet),
  `NEXT_PUBLIC_PROGRAM_ID` (default: the IDL's program id) and `NEXT_PUBLIC_USDC_MINT` (default: Circle's devnet USDC).
- Other options: `--name` (default `LuckySave Global`, 1 to 32 bytes), `--keypair <path>` (authority; default
  `~/.config/solana/id.json`), `--relayer <public key>` (instead of `RELAYER_SECRET_KEY`), `--pool-id <u64>` (default:
  random), `--new`. Run `node scripts/init-pool.mjs --help` for the full list.

Before sending, the script checks that the program is deployed, that the mint exists, that the wallet has the SOL for
rent and the USDC for the prize, and that `NEXT_PUBLIC_POOL_ID` does not already point to an existing circle (pass `--new`
to create another one anyway). It then **simulates** the transaction and decodes the simulated Pool with the app's IDL:
if the name, id, relayer, creator, interval or prize differ, the deployed program is an older build and nothing is sent.
It prints public keys only, never a secret.

The output ends with the values to set (example from a local rehearsal; your id and address will differ):

```
Created "LuckySave Global": circle 9473425329331357379
  Pool id       9473425329331357379
  Pool address  HmWzZnzTxLNBSu7UnmjCqbJ72FqMLr3nqUUrBUmw7pqY
  ...
  NEXT_PUBLIC_POOL_ID=9473425329331357379
  NEXT_PUBLIC_PROGRAM_ID=2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ
  NEXT_PUBLIC_USDC_MINT=4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

Create the circle right after deploying. Anyone can claim an unused `pool_id`, and the random id prevents squatting
(docs/SPEC.md "Known limitations"). Check the printed authority, relayer and mint before you point the app at it.

## 5. Vercel environment variables

Project > Settings > Environment Variables, for **Production** (and Preview, if you use preview deployments):

| Name | Kind | Value |
| --- | --- | --- |
| `NEXT_PUBLIC_RPC_URL` | public | `https://api.devnet.solana.com`, or a private devnet RPC that allows `getProgramAccounts` |
| `NEXT_PUBLIC_PROGRAM_ID` | public | `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` |
| `NEXT_PUBLIC_POOL_ID` | public | the pool id printed by `init-pool.mjs` |
| `NEXT_PUBLIC_USDC_MINT` | public | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` | public | `pub_testnet_...` (empty: no Google sign-in) |
| `POLLAR_SECRET_KEY` | secret | `sec_testnet_...` |
| `RELAYER_SECRET_KEY` | secret | the JSON array from section 2 |
| `FAUCET_SECRET_KEY` | secret, recommended | a separate keypair holding devnet USDC and about 1 SOL; defaults to the relayer, which then pays for the faucet |
| `RPC_URL` | secret, optional | a private RPC for the API routes; defaults to `NEXT_PUBLIC_RPC_URL` |
| `FAUCET_AMOUNT_USD` | optional | test dollars per faucet request (default 5) |
| `SPONSOR_PRIZE_USD` | optional | the featured circle's devnet sponsor prize per draw (default 1; 0 turns it off), paid by the faucet wallet |

- Mark the secrets as **Sensitive**. Only names starting with `NEXT_PUBLIC_` reach the browser, so a secret must never
  start with it.
- `NEXT_PUBLIC_*` values are built into the site: **redeploy** after changing them.
- Without `NEXT_PUBLIC_PROGRAM_ID` or `NEXT_PUBLIC_POOL_ID` the site runs in demo mode.
- Fund the faucet wallet with devnet USDC (faucet.circle.com) and SOL. It sends only the app's own test dollars (the
  featured circle's mint, or `NEXT_PUBLIC_USDC_MINT`), only to wallet addresses, and at most once per address every
  10 minutes, 5 an hour per IP and 40 an hour in total. Phantom users with under 0.01 SOL also get 0.05 SOL (enough to
  create a circle), at most 10 an hour. When the faucet is the relayer, it stops below 1 SOL and adds SOL only above
  2 SOL, so it can never eat the relayer's reserve; a separate faucet key stops below 0.05 SOL and adds SOL above 0.5.
- The routes that need no sign-in (`/api/faucet`, `/api/sweep`, a POST to `/api/crank`) accept only
  `Content-Type: application/json`, so other websites cannot make their visitors' browsers call them. The limits are
  per server instance (in memory); a shared store (Upstash, Vercel KV) would make them global.

## 6. Check the deployment

```bash
curl -s https://<site>/api/config    # relayer = your relayer's public key, featuredPoolId = NEXT_PUBLIC_POOL_ID, mock = false
curl -s https://<site>/api/crank     # {"action":"none","message":"The next draw opens in ...s."}
curl -s -X POST https://<site>/api/sweep -H 'content-type: application/json' \
  -d '{"owner":"<any Solana address>"}'   # 409 {"code":"DepositBoxEmpty",...}: the route reached the chain
```

Then open `/circles` (the featured circle comes first), `/c/<pool id>`, and `/app`. `/api/config` only ever returns
public values: the relayer's public key, the program id, the mint and the featured circle.

## 7. Keep the draws running

`GET` or `POST /api/crank?pool=<circle id>` runs `start_draw` or `draw` when one is due (`pool` defaults to the featured
circle). `draw` needs both block hashes, so it runs once the slot is past `target_slot + 8` (17 slots, about 7 seconds,
after `start_draw`). Both are permissionless; the relayer only pays fees and the DrawRecord rent. Pages that show a
circle also start and finish due draws while someone is watching. Each IP may call it 30 times a minute.

- **The featured circle's sponsor prize.** A draw pays out the whole prize pot, and on devnet nothing refills it, so
  the crank adds `SPONSOR_PRIZE_USD` (default $1) from the faucet wallet with `fund_prize` when the pot is empty and
  someone is saving: right after each draw, or together with `start_draw` when the draw is due (one transaction).
  At most once per round and 12 times an hour, and only while the faucet holds the test dollars. It stands in for the
  interest savings would earn on mainnet; the app labels prizes as sponsor-funded on devnet. Other circles get no
  sponsor prize: anyone can add to theirs with "Add to the prize pot".

- Vercel Hobby crons run once a day, so ping the featured circle from an external scheduler (cron-job.org, UptimeRobot)
  about every minute: `https://<site>/api/crank`. A draw left unfinished until block A leaves the SlotHashes window
  (about 512 slots, roughly 3.5 minutes) can be re-armed (docs/SPEC.md "Known limitations"), and the crank re-arms
  automatically: `rearm_draw` is allowed exactly when `draw` fails with `DrawExpired`.
- Other circles: because anyone can create a circle, the server pays for at most one `draw` per circle every 100
  seconds (shorter than the 2-minute demo interval, so a demo circle gets every draw) and 30 an hour in total, per
  server instance, only while the relayer holds at least 0.5 SOL, and only for circles that use the app's mint
  (anyone can mint their own test tokens for free; such a circle gets `409 FOREIGN_MINT`). A draw attempt that fails (for example the target
  block was skipped) costs nothing and does not count. Otherwise the crank answers 429 or 503 with
  `"code": "CRANK_BUDGET"`: pages that show the draw keep retrying every 8 seconds, and a Phantom user can finish it with
  "Finish the draw with Phantom" (their wallet pays the DrawRecord rent). `start_draw` (fee only) is not limited.
- The automatic crank in the pages never asks a wallet to sign: it calls `/api/crank` only. The wallet signs only when
  someone clicks "Run the draw" or "Finish the draw with Phantom" and the server declined.
- When every dollar in a circle arrived after its last draw, `start_draw` postpones the draw by one interval instead
  (the crank answers `"action": "postponed"`).

## 8. Prize circles created in the app

`/circles/new` signs `initialize_pool` (plus `fund_prize` for a starting prize) with the creator's Phantom wallet. The
new circle uses the featured circle's mint, so the faucet works in it, and the relayer from `/api/config`, so Google
savers can join. The creator pays about 0.031 devnet SOL of rent. Google sign-in saving is offered only in circles
whose relayer is the app's key, and `/api/deposit-box`, `/api/credit` and `/api/withdraw` refuse other circles
(`FOREIGN_RELAYER`). `/api/sweep` works in any circle: a sweep can only credit the box's owner. The forwarding fallback
for Pollar payments (to the relayer's address) is accepted for the featured circle only, because such a payment is not
tied to one circle.

## 8a. Google deposits: deposit boxes

A Google (Pollar) deposit goes to the saver's own deposit box, the PDA `["deposit", pool, owner]` (docs/SPEC.md):

1. First deposit in a circle: the app calls `POST /api/deposit-box` with the Pollar access token. The relayer creates the
   box's token account, ATA(box, mint), with the idempotent Associated Token instruction (about 0.002 SOL, once). It
   allows 10 new boxes an hour per user; for circles other than the featured one, 60 an hour in total and only while
   the relayer holds 0.5 SOL (`BOX_BUDGET`).
2. Pollar's `sendPayment` sends the USDC to the box address, and Pollar's gas wallet pays the fee.
3. The app calls `POST /api/sweep` with `{ pool, owner }` (no token). The relayer pays the fee for `sweep_deposit(owner)`,
   which moves the whole box into the vault, credited to `owner`. Limits: 30 requests a minute per IP and one sweep a
   second per box. Answers with `waiting` (base units in the box) and a `code` when the money has to wait:
   `DepositBoxEmpty` (still landing; the app retries), `DrawInProgress` (retried after the draw), `AmountTooSmall`
   (under $1: the next deposit tops it up) or `PoolFull`. The dashboard shows any money waiting in the box with an
   "Add it to my savings" button.
4. Fallback: if Pollar refuses the box address and nothing was sent, the app pays the relayer's forwarding address and
   `/api/credit` forwards and credits it (`credit_deposit`), for the featured circle only. The route credits only a
   plain payment: a transaction that calls the LuckySave program is refused (its money is already in someone's
   savings), the user's token accounts must have lost the amount overall, a forwarded payment must be under a day old,
   and wallet sign-ins (Pollar's Sign in with Solana) are refused. It looks at the payment once per request (the app
   retries for about 30 seconds) and is limited to 20 requests a minute per IP before Pollar is asked, 10 credits per
   user and 60 in total an hour, and none below the relayer's 0.5 SOL reserve (`CREDIT_BUDGET`).

Not verified yet: whether Pollar accepts a program-owned (off-curve) destination. Pollar's docs say sponsored transfers
create the recipient's token account; the app opens the box's token account first anyway. Test one Google deposit on
devnet after deploying and open the transaction linked in the success notice: `sweep_deposit` means the box route
worked, `credit_deposit` means the fallback ran (Pollar refused the box address).

## 9. Troubleshooting

| Message | Meaning |
| --- | --- |
| `did not create the circle this app's IDL describes` | The deployed program is an older build. Deploy (section 3). |
| `NEXT_PUBLIC_POOL_ID=... already exists` | The featured circle exists. Keep it, or pass `--new`. |
| `The authority needs about 0.031 SOL` | Airdrop devnet SOL to the CLI wallet. |
| `/circles` cannot load circles | The RPC refuses `getProgramAccounts`. Use one that allows it. |
| Google deposit: `This circle doesn't use LuckySave's server key` | The circle's relayer is not the app's key; save with Phantom there. |
| Crank 429/503 `CRANK_BUDGET` | The relayer's draw budget for community circles; finish the draw with a wallet, or top up the relayer. |
| Sweep 409 `DepositBoxEmpty` | Nothing has reached that box yet (or it was already swept). The app retries for about 20 seconds. |
| Sweep 400 `AmountTooSmall` | The box holds less than $1; it is added together with the next deposit. |
| Deposit box 503 `BOX_BUDGET` | The relayer's budget for new boxes in community circles, or the relayer is under 0.5 SOL. |
| Faucet 503 `FAUCET_LOW_SOL` / `FAUCET_EMPTY` | Top up the faucet wallet's SOL (above 1 SOL when it is the relayer) or its test dollars. |
| Faucet, sweep or crank 415 | The request was not sent as `Content-Type: application/json` (curl: add `-H 'content-type: application/json'`). |
| 409 `FOREIGN_MINT` | The circle uses a mint other than the app's, so the server does not pay for it. Its savers can use their wallets. |
| Credit 429/503 `CREDIT_BUDGET` | The hourly credit budget is used up or the relayer is under its reserve; the payment waits, "Finish deposit" retries. |

## 10. Helper scripts for the demo video

- `node scripts/cheat-deposit.mjs --keypair <saver wallet>.json` (in `app/`): waits until the featured circle's draw
  starts, then sends a raw `deposit` and prints the program's `DrawInProgress` error (the 1:31 shot). Add `--land` to
  record the failed transaction on chain for Explorer, `--pool-id` for another circle. The wallet needs a little SOL
  and a token account for the circle's USDC (use "Get test dollars").
- `node scripts/make-images.mjs --fonts <Geist font dir>` (in `app/`): renders the favicon, the Apple icon, the
  1200x630 link preview (`public/og.png`) and the blink image (`public/blinks/luckysave-join.png`) with the copy rules of
  docs/STORY.md. Get the fonts with `npm pack geist@1.3.1 && tar -xzf geist-1.3.1.tgz` (package/dist/fonts/geist-sans).

## 11. Rehearse locally

Everything above was rehearsed against a local validator running the current build, with throwaway keys:

```bash
solana-test-validator --reset --bpf-program 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ target/deploy/luckysave.so
# create a 6-decimal test mint and fund a throwaway keypair, then:
RELAYER_SECRET_KEY="$(cat relayer.json)" node scripts/init-pool.mjs 1w --prize 5 \
  --keypair authority.json --rpc http://127.0.0.1:8899 --mint <test mint> --env-file /dev/null
```
