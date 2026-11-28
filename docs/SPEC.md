# LuckySave: technical spec

No-loss prize savings on Solana. Savers deposit USDC; the pool's yield funds a prize; a provably fair draw adds the prize to one saver's balance, weighted by the money each saver held since the previous draw. Principal can always be withdrawn, and only to its owner.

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
| `MIN_DEPOSIT` | 1_000_000 (1 USDC). Also the smallest balance a partial withdrawal may leave. |
| `MIN_DRAW_INTERVAL_SECS` | 60 |
| `MAX_DRAW_INTERVAL_SECS` | 2_592_000 (30 days). Also the furthest ahead `update_settings` may set `next_draw_at`. |
| `DRAW_DELAY_SLOTS` | 8 |
| `REARM_AFTER_SLOTS` | 400 (`rearm_draw` is allowed once `current_slot > target_slot + 400`) |

## Accounts

### `Pool`: PDA `["pool", pool_id.to_le_bytes()]` (pool_id: u64)

| Field | Type | Meaning |
|---|---|---|
| pool_id | u64 | |
| authority | Pubkey | admin: may call `update_settings` and `sweep_unallocated` only |
| relayer | Pubkey | server key: may `credit_deposit`, and `withdraw` for **managed** savers only |
| mint | Pubkey | USDC mint |
| vault | Pubkey | **ATA(pool PDA, mint)**, created at init (`associated_token::authority = pool`). Any wallet that sends USDC to the *pool PDA address* lands in the vault. |
| bump | u8 | |
| total_principal | u64 | sum of all saver balances (deposits plus compounded prizes) |
| prize_pot | u64 | prize funds not yet awarded |
| draw_interval_secs | i64 | `MIN_DRAW_INTERVAL_SECS..=MAX_DRAW_INTERVAL_SECS` |
| next_draw_at | i64 | unix seconds; `start_draw` is allowed at or after this time |
| status | enum `PoolStatus { Open, Drawing }` | |
| target_slot | u64 | set by `start_draw` |
| snapshot_total | u64 | sum of the savers' draw weights, frozen at `start_draw` |
| round | u32 | number of completed draws (the first draw creates DrawRecord round 1) |
| last_winner | Pubkey | |
| last_prize | u64 | |
| savers | `Vec<Saver>` (max_len 64) | |

`Saver { owner: Pubkey, balance: u64, total_won: u64, fresh: u64, managed: bool }`.

- `balance`: what the saver can withdraw (deposits plus compounded prizes). It is always 0 or at least `MIN_DEPOSIT`. Remove a saver entry when its balance reaches 0 (use `swap_remove`, which is order-independent; the draw uses the order at freeze time, which the record snapshots).
- `fresh`: the part of `balance` deposited or credited since the last completed draw. It does not count in the next draw. Every completed draw sets `fresh = 0` for all savers; a compounded prize goes to `balance` and is never fresh. Withdrawals take fresh money first (`fresh -= min(fresh, amount)`). **Round 0 rule:** before the first draw (`round == 0`) deposits are not fresh, because there is no earlier draw to hold money through.
- **Draw weight** = `balance - fresh`: the money held since the last draw. A deposit made just before `start_draw` (even in the same transaction) has weight 0 in that draw.
- `managed`: true when `credit_deposit` created the entry (a Pollar saver). Only then may the relayer withdraw for it. A `deposit` signed by the owner sets it to false, and a credit to an existing entry leaves it unchanged. Wallet (Phantom) savers can only be withdrawn by their owner.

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
| savers | `Vec<SaverSnapshot { owner: Pubkey, balance: u64 }>` (max_len 64): every saver at freeze time, in vault order. `balance` holds the saver's **draw weight** (`balance - fresh`, before the prize), which can be 0. The weights sum to `snapshot_total`, and `winner_index` indexes this list. |

## Instructions

1. **`initialize_pool(pool_id: u64, draw_interval_secs: i64, relayer: Pubkey)`**
   - Signer: authority (payer). Anyone can create an unused `pool_id` (see Known limitations).
   - Requires `MIN_DRAW_INTERVAL_SECS <= draw_interval_secs <= MAX_DRAW_INTERVAL_SECS`, otherwise `InvalidDrawInterval`.
   - Creates the Pool and the vault ATA (mint passed as an account), and sets `next_draw_at = now + draw_interval_secs`.
2. **`deposit(amount: u64)`**
   - Signer: owner. Transfers `amount` from the owner's USDC ATA into the vault (token CPI, owner signs).
   - Requires `status == Open` and `amount >= MIN_DEPOSIT`.
   - Adds to the owner's saver entry, or creates one (error `PoolFull` past 64), with `managed = false`. After round 0 the amount is also added to `fresh`. `total_principal += amount`. Emits `Deposited`.
3. **`credit_deposit(owner: Pubkey, amount: u64, payment_id: [u8;32])`**
   - Signer: must equal `pool.relayer`. Used for Pollar (Google-login) savers, whose managed wallets can send tokens but cannot sign program instructions.
   - Requires `status == Open`, `amount >= MIN_DEPOSIT`, and **`vault.amount >= total_principal + prize_pot + amount`**; otherwise error `UnallocatedFundsMissing`. The server can only credit money that really arrived.
   - Creates the CreditReceipt (replay protection), credits the saver and emits `Deposited` (via = 1). A new entry gets `managed = true`. After round 0 the amount is also added to `fresh`.
4. **`withdraw(amount: u64)`**
   - Signer `authority_signer` must be the saver's `owner`, **or** `pool.relayer` when the saver is `managed` (otherwise `Unauthorized`).
   - Accounts include `saver_owner` (the owner's pubkey) and `owner_token_account = ATA(saver_owner, mint)`, created with `init_if_needed` (payer = signer).
   - **Funds can only go to the owner's ATA.** Requires `status == Open` and balance >= amount. The balance left must be 0 or at least `MIN_DEPOSIT` (`RemainderTooSmall`), so offer "withdraw all" instead of leaving less than 1 USDC. Transfer from the vault with pool PDA signer seeds, decrement balances (fresh money first), remove the saver if the balance is 0. Emits `Withdrawn`.
5. **`fund_prize(amount: u64)`**
   - Anyone. Transfers from the funder's ATA into the vault; `prize_pot += amount`. Emits `PrizeFunded`.
   - On devnet this simulates yield. On mainnet, yield from a lending protocol would be routed here.
6. **`start_draw()`**
   - Permissionless. Requires `status == Open`, `now >= next_draw_at`, `prize_pot > 0` (`NoPrize`) and `total_principal > 0` (`NoSavers`).
   - Computes `total_weight = sum(balance - fresh)`.
   - If `total_weight > 0`: sets `status = Drawing`, `target_slot = current_slot + DRAW_DELAY_SLOTS` and `snapshot_total = total_weight`. Emits `DrawStarted`.
   - If `total_weight == 0` (money is saved, but all of it arrived since the last draw): **postpones** instead of drawing. Sets `fresh = 0` for every saver, `next_draw_at = now + draw_interval_secs`, and leaves `status = Open` and the prize pot as they are. Emits `DrawPostponed`; the transaction succeeds. Failing here instead would block every later draw, because fresh money only matures when a draw completes. Cranks must therefore still call `start_draw` when the weights sum to 0.
   - While Drawing, `deposit`, `credit_deposit`, `withdraw` and `sweep_unallocated` fail with `DrawInProgress`.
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
   - Winner: iterate `savers` in order with a running sum of **draw weights** (`balance - fresh`); the first index where `running_sum > ticket` wins. A saver with weight 0 can never win.
   - Award:
     - `winner.balance += prize_pot`, `winner.total_won += prize_pot`, `total_principal += prize_pot`, `prize_pot = 0`
     - `fresh = 0` for every saver
     - `round = round_next`, set `last_winner` and `last_prize`
     - `next_draw_at = now + draw_interval_secs` (saturating), `status = Open`
   - Creates the DrawRecord (with the weight snapshot taken *before* the prize is added) and emits `DrawCompleted`.
8. **`rearm_draw()`**
   - Permissionless. Requires `status == Drawing` and `current_slot > target_slot + REARM_AFTER_SLOTS`.
   - Sets a new `target_slot = current_slot + DRAW_DELAY_SLOTS`.
9. **`update_settings(draw_interval_secs: Option<i64>, relayer: Option<Pubkey>, next_draw_at: Option<i64>)`**
   - Signer: authority. Demo convenience, for example to make the next draw available now.
   - `draw_interval_secs` must be within `MIN_DRAW_INTERVAL_SECS..=MAX_DRAW_INTERVAL_SECS` (`InvalidDrawInterval`).
   - `next_draw_at` must be at most `now + MAX_DRAW_INTERVAL_SECS` (`NextDrawTooFar`). A time in the past is allowed and makes the draw due now.
10. **`sweep_unallocated(amount: u64)`**
    - Signer: authority. Accounts: `authority`, `pool`, `vault`.
    - Requires `status == Open`, `amount > 0` (`AmountTooSmall`) and `amount <= vault.amount - total_principal - prize_pot` (`UnallocatedFundsMissing`).
    - `prize_pot += amount`. No tokens move: money that reached the vault but can never be credited stays with the savers as prize money. Examples are a Pollar payment below `MIN_DEPOSIT`, or one from a new saver while the pool was full. Emits `UnallocatedSwept`.

## Errors

`PoolFull`, `DrawInProgress`, `DrawNotReady`, `NoPrize`, `NoSavers`, `TargetSlotNotReached`, `DrawExpired`, `RearmNotAllowed`, `InsufficientBalance`, `SaverNotFound`, `Unauthorized`, `UnallocatedFundsMissing`, `AmountTooSmall`, `MathOverflow`, `InvalidSlotHashes`, `InvalidDrawInterval`, `NextDrawTooFar`, `RemainderTooSmall` (codes 6000 to 6017 in this order; append only). Each needs a clear human message; the demo shows some of them on purpose.

## Events

- `Deposited { owner, amount, via: u8 }` (0 = wallet, 1 = credited)
- `Withdrawn { owner, amount, by: Pubkey }`
- `PrizeFunded { funder, amount }`
- `DrawStarted { round_next: u32, target_slot, snapshot_total }`
- `DrawCompleted { round: u32, winner, prize, ticket, hash_slot, slot_hash }`
- `DrawPostponed { round_next: u32, next_draw_at: i64 }`: `start_draw` found no money held through a draw, so it made all savings count and moved the draw
- `UnallocatedSwept { by: Pubkey, amount }`

## Verification algorithm (must match exactly in the app)

Given a DrawRecord, anyone can recompute:

1. `random = sha256(slot_hash ‖ pool ‖ u32_le(round))`
2. `ticket = u64_le(random[0..8]) % snapshot_total`
3. Walk the saver snapshot; the winner is the first index whose running balance sum exceeds `ticket`. The snapshot's `balance` values are the draw **weights** (`balance - fresh`), and they sum to `snapshot_total`.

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
  - `/app`: dashboard. My balance, my chance this round (my draw weight `balance - fresh` / the sum of all weights; money deposited since the last draw counts from the next one), deposit and withdraw, my history, "get test USDC" (devnet faucet).
  - `/draws`: past draws. `/draws/[round]`: draw detail with a **"Verify this draw"** button that runs the algorithm above in the browser on the on-chain DrawRecord and shows each step.
  - A live draw experience. When the pool is Drawing: a countdown to the target slot, then a reveal animation of the winner and a link to the transaction in Solana Explorer (devnet).
- **Two ways to save**
  1. **Phantom:** the wallet signs `deposit` and `withdraw` directly.
  2. **Pollar (Google login):**
     - Deposit: Pollar `sendPayment` sends USDC to the **pool PDA address**, landing in its ATA vault. Then the app calls `POST /api/credit` with the Pollar access token and the payment signature. Before paying, check that `amount >= MIN_DEPOSIT`, the pool is Open, and the user already has an entry or the pool has fewer than 64 savers. A payment that cannot be credited stays unallocated until the authority sweeps it into the prize pot.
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

## Known limitations

Accepted for the hackathon. The upgrade path for the draw is a VRF (MagicBlock).

- **Withheld draws can be re-rolled.** Once the target slot is produced, anyone can compute the winner off-chain. If nobody calls `draw` while the target hash is in the SlotHashes window (about 512 slots, about 3.5 minutes), `rearm_draw` picks a new target slot and a new outcome. A saver who dislikes the result could wait and rearm. Mitigation: an always-on crank calls `draw` promptly (for example, ping `/api/crank` every ~30 s; Vercel Hobby crons run only once a day), and `draw` is permissionless, so any saver can call it.
- **Block producers can bias the draw.** The leader of the target slot can grind or skip it (leaders hold 4 consecutive slots). Because `start_draw` is permissionless, its caller can choose a moment when slot `S + 8` belongs to a friendly validator. The draw is fair against users but not against a colluding validator. Mixing several slot hashes does not remove the last producer's advantage; a VRF does.
- **`initialize_pool` is permissionless.** Anyone can claim an unused `pool_id` and become its authority and relayer, and the app derives the deposit address from `NEXT_PUBLIC_POOL_ID`. Deploy with a random `pool_id` and initialize the pool right after deploying. Before enabling deposits, the app should check that `pool.authority`, `pool.relayer` and `pool.mint` are the expected keys.
- **The first draw has no holding requirement.** Before draw 1 (`round == 0`), every deposit counts, so a last-moment deposit can still win round 1 with balance weight. From round 1 on, only money held through a draw counts.
- **The relayer is trusted for managed savers.** It can withdraw a managed (Pollar) saver at any time while the pool is Open, for example just before `start_draw`, which removes that saver from the draw. The money still goes only to the saver's own token account. The authority can rotate the relayer. Wallet savers are not affected.
- **The authority's powers.** It can change the schedule (within the bounds above), rotate the relayer, and sweep unallocated vault funds into the prize pot. A sweep can include a payment the server has not credited yet, so credit pending payments before sweeping. It can never move principal or the prize pot out of the vault.
- **Capacity.** At most 64 savers. Because every balance is at least `MIN_DEPOSIT`, filling the pool locks at least 64 USDC. On devnet that is still free test money, so watch for squatting and use a new `pool_id` if needed.
