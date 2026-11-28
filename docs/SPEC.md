# LuckySave: technical spec

No-loss prize savings on Solana. Savers deposit USDC; the pool's yield funds a prize; a provably fair draw adds the prize to one saver's balance, weighted by balance. Principal can always be withdrawn, and only to its owner.

This spec is the contract between the Anchor program (`programs/luckysave`) and the web app (`app/`). If something here is impossible, change the code to the closest working design and record the deviation.

## Stack

- **Anchor 1.1.2** (CLI and `anchor-lang = "1.1.2"`), with `anchor-spl = "1.1.2"` (features `token`, `associated_token`). Enable `anchor-lang` feature `init-if-needed`. Add `anchor-spl/idl-build` to the `idl-build` feature.
- Anchor 1.x API notes:
  - `CpiContext::new(program_id, accounts)` takes the program **ID**, not an AccountInfo; see `instructions/initialize.rs` in the template.
  - Tests use **LiteSVM** in Rust (`programs/luckysave/tests/*.rs`, run by `cargo test` after `anchor build`).
- Toolchain on this Mac:
  - Run `export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"` first.
  - Platform tools v1.52 are installed in `~/.cache/solana`.
  - Never use `--force-tools-install`: GitHub downloads are extremely slow here.
- Program ID: `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` (keypair in `target/deploy/luckysave-keypair.json`; keep it).
- **Token: USDC, 6 decimals.**
  - Devnet: Circle devnet USDC, mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. The program must not hard-code the mint; the pool stores whatever mint it was created with.
  - Tests: create a mock 6-decimal mint.
- Web app: Next.js (App Router, TypeScript, Tailwind) in `app/`. Solana web3.js v1, `@solana/wallet-adapter-*` (Phantom), `@solana/spl-token`, and the Anchor 1.x TS client (`@anchor-lang/core`; verify the package name and version on npm). Pollar SDK `@pollar/react@0.12.0` and `@pollar/core@0.12.0`, pinned. Older versions stop working on 30 Nov 2026.

## Constants

| Name | Value |
|---|---|
| `POOL_SEED` | `b"pool"` |
| `RECEIPT_SEED` | `b"receipt"` |
| `DRAW_SEED` | `b"draw"` |
| `MAX_SAVERS` | 64 |
| `MIN_DEPOSIT` | 100_000 (0.10 USDC) |
| `DRAW_DELAY_SLOTS` | 8 |
| `REARM_AFTER_SLOTS` | 400 (`rearm_draw` is allowed once `current_slot > target_slot + 400`) |

## Accounts

### `Pool`: PDA `["pool", pool_id.to_le_bytes()]` (pool_id: u64)

| Field | Type | Meaning |
|---|---|---|
| pool_id | u64 | |
| authority | Pubkey | admin: may call `update_settings` only |
| relayer | Pubkey | server key: may `credit_deposit` and trigger `withdraw` for a saver |
| mint | Pubkey | USDC mint |
| vault | Pubkey | **ATA(pool PDA, mint)**, created at init (`associated_token::authority = pool`). Any wallet that sends USDC to the *pool PDA address* lands in the vault. |
| bump | u8 | |
| total_principal | u64 | sum of all saver balances (deposits plus compounded prizes) |
| prize_pot | u64 | prize funds not yet awarded |
| draw_interval_secs | i64 | |
| next_draw_at | i64 | unix seconds; `start_draw` is allowed at or after this time |
| status | enum `PoolStatus { Open, Drawing }` | |
| target_slot | u64 | set by `start_draw` |
| snapshot_total | u64 | total_principal frozen at `start_draw` |
| round | u32 | number of completed draws (the first draw creates DrawRecord round 1) |
| last_winner | Pubkey | |
| last_prize | u64 | |
| savers | `Vec<Saver>` (max_len 64) | |

`Saver { owner: Pubkey, balance: u64, total_won: u64 }`. Remove a saver entry when its balance reaches 0 (use `swap_remove`, which is order-independent; the draw uses the order at freeze time, which the record snapshots).

**Vault invariant:** `vault.amount >= total_principal + prize_pot`.

### `CreditReceipt`: PDA `["receipt", pool, payment_id]` (payment_id: [u8; 32])

Fields: `pool`, `owner`, `amount`, `payment_id`, `credited_at`. Created with `init` in `credit_deposit`, so the same payment can never be credited twice. The server sets `payment_id = sha256(payment transaction signature bytes)`.

### `DrawRecord`: PDA `["draw", pool, round.to_le_bytes()]` (round: u32, the round number this draw completes)

| Field | Type |
|---|---|
| pool | Pubkey |
| round | u32 |
| target_slot | u64 |
| hash_slot | u64 (the slot whose hash was used) |
| slot_hash | [u8; 32] |
| random | [u8; 32] |
| snapshot_total | u64 |
| ticket | u64 |
| winner_index | u16 |
| winner | Pubkey |
| prize | u64 |
| drawn_at | i64 |
| savers | `Vec<SaverSnapshot { owner: Pubkey, balance: u64 }>` (max_len 64): balances at freeze time, in vault order |

## Instructions

1. **`initialize_pool(pool_id: u64, draw_interval_secs: i64, relayer: Pubkey)`**
   - Signer: authority (payer).
   - Creates the Pool and the vault ATA (mint passed as an account), and sets `next_draw_at = now + draw_interval_secs`.
2. **`deposit(amount: u64)`**
   - Signer: owner. Transfers `amount` from the owner's USDC ATA into the vault (token CPI, owner signs).
   - Requires `status == Open` and `amount >= MIN_DEPOSIT`.
   - Adds to the owner's saver entry, or creates one (error `PoolFull` past 64). `total_principal += amount`. Emits `Deposited`.
3. **`credit_deposit(owner: Pubkey, amount: u64, payment_id: [u8;32])`**
   - Signer: must equal `pool.relayer`. Used for Pollar (Google-login) savers, whose managed wallets can send tokens but cannot sign program instructions.
   - Requires `status == Open`, `amount >= MIN_DEPOSIT`, and **`vault.amount >= total_principal + prize_pot + amount`**; otherwise error `UnallocatedFundsMissing`. The server can only credit money that really arrived.
   - Creates the CreditReceipt (replay protection), credits the saver and emits `Deposited` (via = 1).
4. **`withdraw(amount: u64)`**
   - Signer `authority_signer` must be the saver's `owner` **or** `pool.relayer`.
   - Accounts include `saver_owner` (the owner's pubkey) and `owner_token_account = ATA(saver_owner, mint)`, created with `init_if_needed` (payer = signer).
   - **Funds can only go to the owner's ATA.** Requires `status == Open` and balance >= amount. Transfer from the vault with pool PDA signer seeds, decrement balances, remove the saver if the balance is 0. Emits `Withdrawn`.
5. **`fund_prize(amount: u64)`**
   - Anyone. Transfers from the funder's ATA into the vault; `prize_pot += amount`. Emits `PrizeFunded`.
   - On devnet this simulates yield. On mainnet, yield from a lending protocol would be routed here.
6. **`start_draw()`**
   - Permissionless. Requires `status == Open`, `now >= next_draw_at`, `prize_pot > 0` and `total_principal > 0`.
   - Sets `status = Drawing`, `target_slot = current_slot + DRAW_DELAY_SLOTS` and `snapshot_total = total_principal`. Emits `DrawStarted`.
   - While Drawing, `deposit`, `credit_deposit` and `withdraw` fail with `DrawInProgress`.
7. **`draw()`**
   - Permissionless (the caller pays for the DrawRecord). Requires `status == Drawing` and `current_slot > target_slot`.
   - Reads the **SlotHashes sysvar** (`SysvarS1otHashes111111111111111111111111111`, passed as an account with an address constraint) by parsing raw data:
     - layout: u64 entry count, then entries `(slot: u64, hash: [u8;32])`, newest first
     - pick the entry with the **smallest slot >= target_slot**
     - if the oldest entry's slot > target_slot, the window has passed: error `DrawExpired`, and use `rearm_draw`
     - if no entry has slot >= target_slot yet: error `TargetSlotNotReached`
   - Randomness:
     - `random = sha256(slot_hash || pool_pubkey || round_next.to_le_bytes())`, where `round_next = round + 1` (u32)
     - `r = u64::from_le_bytes(random[0..8])`
     - `ticket = r % snapshot_total`
   - Winner: iterate `savers` in order with a running sum; the first index where `running_sum > ticket` wins.
   - Award:
     - `winner.balance += prize_pot`, `winner.total_won += prize_pot`, `total_principal += prize_pot`, `prize_pot = 0`
     - `round = round_next`, set `last_winner` and `last_prize`
     - `next_draw_at = now + draw_interval_secs`, `status = Open`
   - Creates the DrawRecord (with the savers snapshot taken *before* the prize is added) and emits `DrawCompleted`.
8. **`rearm_draw()`**
   - Permissionless. Requires `status == Drawing` and `current_slot > target_slot + REARM_AFTER_SLOTS`.
   - Sets a new `target_slot = current_slot + DRAW_DELAY_SLOTS`.
9. **`update_settings(draw_interval_secs: Option<i64>, relayer: Option<Pubkey>, next_draw_at: Option<i64>)`**
   - Signer: authority. Demo convenience, for example to make the next draw available now.

## Errors

`PoolFull`, `DrawInProgress`, `DrawNotReady`, `NoPrize`, `NoSavers`, `TargetSlotNotReached`, `DrawExpired`, `RearmNotAllowed`, `InsufficientBalance`, `SaverNotFound`, `Unauthorized`, `UnallocatedFundsMissing`, `AmountTooSmall`, `MathOverflow`, `InvalidSlotHashes`. Each needs a clear human message; the demo shows some of them on purpose.

## Events

- `Deposited { owner, amount, via: u8 }` (0 = wallet, 1 = credited)
- `Withdrawn { owner, amount, by: Pubkey }`
- `PrizeFunded { funder, amount }`
- `DrawStarted { round_next: u32, target_slot, snapshot_total }`
- `DrawCompleted { round: u32, winner, prize, ticket, hash_slot, slot_hash }`

## Verification algorithm (must match exactly in the app)

Given a DrawRecord, anyone can recompute:

1. `random = sha256(slot_hash ‖ pool ‖ u32_le(round))`
2. `ticket = u64_le(random[0..8]) % snapshot_total`
3. Walk the saver snapshot; the winner is the first index whose running balance sum exceeds `ticket`.

The program test suite writes a deterministic test vector to `docs/draw-test-vector.json`:

```json
{
  "slot_hash": "<hex>",
  "pool": "<base58>",
  "round": 1,
  "savers": [{ "owner": "<base58>", "balance": "<u64 string>" }],
  "snapshot_total": "<u64 string>",
  "random": "<hex>",
  "ticket": "<u64 string>",
  "winner_index": 0
}
```

The app's verifier must reproduce it.

## Web app (`app/`)

- **Pages**
  - `/`: hero ("Save in dollars. Never lose a cent. Win every week."), live pool stats (prize pot, total saved, number of savers, countdown to the next draw), sign-in buttons (Google via Pollar, or Phantom).
  - `/app`: dashboard. My balance, my chance this round (my balance / total), deposit and withdraw, my history, "get test USDC" (devnet faucet).
  - `/draws`: past draws. `/draws/[round]`: draw detail with a **"Verify this draw"** button that runs the algorithm above in the browser on the on-chain DrawRecord and shows each step.
  - A live draw experience. When the pool is Drawing: a countdown to the target slot, then a reveal animation of the winner and a link to the transaction in Solana Explorer (devnet).
- **Two ways to save**
  1. **Phantom:** the wallet signs `deposit` and `withdraw` directly.
  2. **Pollar (Google login):**
     - Deposit: Pollar `sendPayment` sends USDC to the **pool PDA address**, landing in its ATA vault. Then the app calls `POST /api/credit` with the Pollar access token and the payment signature.
     - Withdraw: `POST /api/withdraw` with the access token. The server's relayer key signs `withdraw` for that user, and the funds can only go to the user's own ATA.
     - Fallback, if Pollar refuses an off-curve (PDA) destination: send to a server deposit address, and the server forwards into the vault before crediting.
- **API routes** (Next.js route handlers). All secrets come from env and are never committed. Provide `.env.example`.
  - `POST /api/credit`:
    1. Verify the Pollar access token with Pollar's server API and get the user's Solana address.
    2. Fetch the payment tx and confirm it moved `amount` of the pool mint from the user to the vault.
    3. Call `credit_deposit(owner, amount, sha256(signature))`.
  - `POST /api/withdraw`: verify the token, then call `withdraw` signed by the relayer for that owner.
  - `POST /api/faucet`: send demo test USDC from the faucet wallet to an address, with a simple per-address rate limit.
  - `POST /api/crank`: call `start_draw` or `draw` when due. Anyone can also do it from the UI.
- **Env:**
  - public: `NEXT_PUBLIC_RPC_URL` (devnet), `NEXT_PUBLIC_PROGRAM_ID`, `NEXT_PUBLIC_POOL_ID`, `NEXT_PUBLIC_USDC_MINT`, `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY`
  - server: `POLLAR_SECRET_KEY`, `RELAYER_SECRET_KEY` (JSON byte array), `FAUCET_SECRET_KEY` (JSON byte array, optional; defaults to the relayer)
- **Mock mode:** if the program or pool env vars are missing, the UI renders with clearly labelled demo data, so `npm run build` and the screenshots work standalone.
- **Look and feel:** a calm, trustworthy fintech feel, mobile-first. Big numbers for prize pot, your chance and the countdown. No crypto jargon on the surface: say "dollars" and "account", with on-chain details one click away.
