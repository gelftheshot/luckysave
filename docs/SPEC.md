# LuckySave: technical spec

Prize-linked savings on Solana. Savers deposit USDC; interest or sponsors fund a prize (on devnet the prize is sponsor-funded test dollars); a draw that anyone can re-check adds the prize to one saver's balance, weighted by the money each saver held since the previous draw. Principal can always be withdrawn, and only to its owner.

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
| `DEPOSIT_SEED` | `b"deposit"`: a saver's deposit box, `["deposit", pool, owner]` |
| `MAX_SAVERS` | 64 |
| `MAX_NAME_LEN` | 32: the longest circle name, in bytes of UTF-8 after trimming |
| `MIN_DEPOSIT` | 1_000_000 (1 USDC). Also the smallest balance a partial withdrawal may leave. |
| `MIN_DRAW_INTERVAL_SECS` | 60 |
| `MAX_DRAW_INTERVAL_SECS` | 2_592_000 (30 days). Also the furthest ahead `update_settings` may set `next_draw_at`. |
| `DRAW_DELAY_SLOTS` | 8 (`start_draw` and `rearm_draw` set `target_slot = current_slot + 8`) |
| `LEADER_GAP_SLOTS` | 8: hash B is the first block at or after `target_slot + 8`, so hashes A and B normally come from different leaders (each leader produces 4 consecutive slots). `draw` needs `current_slot > target_slot + 8`. |

`REARM_AFTER_SLOTS` (400) was removed: `rearm_draw` is now allowed exactly when `draw` fails with `DrawExpired`.

## Prize circles

Every pool is a **prize circle**, and any group can create its own: a family, a group of friends or a savings club calls `initialize_pool` with an unused `pool_id` and a name. Creation is permissionless by design. The signer becomes the circle's `creator` and `authority` and picks its draw interval and relayer. Each circle has its own PDA, vault, savers (up to 64), prize pot, draws and DrawRecords, and its authority has no power over any other circle. To list circles, fetch the program's Pool accounts (`getProgramAccounts` with the Pool discriminator); for "circles I created", add a `memcmp` on `creator` at byte offset 238.

- New circles use a random u64 `pool_id`. If the id is taken, creation fails; retry with another.
- Names are neither unique nor verified. Identify a circle by its address, render the name as plain text, and show its creator.
- Wallet (Phantom) savers are safe in any circle. Google-login savers deposit through their deposit box, which no creator or relayer can redirect, but they withdraw through the circle's relayer. So offer Google-login saving only in circles whose `relayer` is the app's relayer key (see Known limitations). `NEXT_PUBLIC_POOL_ID` stays the app's default circle.

## Accounts

### `Pool` (a prize circle): PDA `["pool", pool_id.to_le_bytes()]` (pool_id: u64)

Fields in on-chain order. The fixed-size fields come first, so each has a fixed offset for `memcmp` filters (for example `creator` at byte 238, counting the 8-byte discriminator). The variable-length `name` and `savers` come last.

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
| creator | Pubkey | the wallet that created the circle (`authority` at creation) |
| name | String (`#[max_len(32)]`) | the circle's display name, chosen by its creator: trimmed, 1 to 32 bytes of UTF-8. Not unique and not verified. |
| savers | `Vec<Saver>` (max_len 64) | |

`Saver { owner: Pubkey, balance: u64, total_won: u64, fresh: u64, managed: bool }`.

- `balance`: what the saver can withdraw (deposits plus compounded prizes). It is always 0 or at least `MIN_DEPOSIT`. Remove a saver entry when its balance reaches 0 (use `swap_remove`, which is order-independent; the draw uses the order at freeze time, which the record snapshots).
- `fresh`: the part of `balance` deposited or credited since the last completed draw. It does not count in the next draw. Every completed draw sets `fresh = 0` for all savers; a compounded prize goes to `balance` and is never fresh. Withdrawals take fresh money first (`fresh -= min(fresh, amount)`). **Round 0 rule:** before the first draw (`round == 0`) deposits are not fresh, because there is no earlier draw to hold money through.
- **Draw weight** = `balance - fresh`: the money held since the last draw. A deposit made just before `start_draw` (even in the same transaction) has weight 0 in that draw.
- `managed`: true when `sweep_deposit` or `credit_deposit` created the entry (a Pollar saver: nobody signed for the owner). Only then may the relayer withdraw for it. A `deposit` signed by the owner sets it to false, and a sweep or credit to an existing entry leaves it unchanged. Wallet (Phantom) savers can only be withdrawn by their owner.

**Vault invariant:** `vault.amount >= total_principal + prize_pot`.

### Deposit box: PDA `["deposit", pool, owner]` (no account data)

Every possible saver of every circle has one, and nothing has to be created for it.

- The box itself holds no data and is never created. It only owns its token account, **ATA(deposit box, mint)**. The box is a PDA (off-curve), so in JS derive the token account with `getAssociatedTokenAddressSync(mint, box, true)` (`allowOwnerOffCurve`).
- Anyone can create that token account with the Associated Token program (`createAssociatedTokenAccountIdempotentInstruction`): the payer of the first payment, or the app.
- Only `sweep_deposit` can move tokens out of it. The program signs with the box's seeds, and the tokens can only go into this circle's vault, credited to `owner`. Because `owner` is part of the seeds, nobody (not the caller, the relayer or the authority) can credit the money to anyone else.
- The token account is never closed, so its rent (about 0.002 SOL) stays with it.

### `CreditReceipt`: PDA `["receipt", pool, payment_id]` (payment_id: [u8; 32])

Fields: `pool`, `owner`, `amount`, `payment_id`, `credited_at`. Created with `init` in `credit_deposit`, so the same payment can never be credited twice. The server sets `payment_id = sha256(payment transaction signature bytes)`.

### `DrawRecord`: PDA `["draw", pool, round.to_le_bytes()]` (round: u32, the round number this draw completes)

| Field | Type |
|---|---|
| pool | Pubkey |
| round | u32 |
| target_slot | u64 |
| hash_slot_a | u64: the slot of hash A, the first block at or after `target_slot` |
| slot_hash_a | [u8; 32] |
| hash_slot_b | u64: the slot of hash B, the first block at or after `target_slot + LEADER_GAP_SLOTS` |
| slot_hash_b | [u8; 32] |
| random | [u8; 32]: `sha256(slot_hash_a ‖ slot_hash_b ‖ pool ‖ u32_le(round))` |
| snapshot_total | u64 |
| ticket | u64 |
| winner_index | u16 |
| winner | Pubkey |
| prize | u64 |
| drawn_at | i64 |
| savers | `Vec<SaverSnapshot { owner: Pubkey, balance: u64 }>` (max_len 64): every saver at freeze time, in vault order. `balance` holds the saver's **draw weight** (`balance - fresh`, before the prize), which can be 0. The weights sum to `snapshot_total`, and `winner_index` indexes this list. |

## Instructions

1. **`initialize_pool(pool_id: u64, name: String, draw_interval_secs: i64, relayer: Pubkey)`**
   - Signer: authority (payer). Permissionless: any wallet can create a circle with an unused `pool_id` (see Prize circles).
   - `name` is trimmed: whitespace at both ends is removed (Unicode `White_Space`, as Rust's `str::trim`). The result must be 1 to `MAX_NAME_LEN` (32) bytes of UTF-8, otherwise `InvalidName`. The limit counts bytes, not characters: an accented letter takes 2 and an emoji 4. The trimmed name is stored.
   - Requires `MIN_DRAW_INTERVAL_SECS <= draw_interval_secs <= MAX_DRAW_INTERVAL_SECS`, otherwise `InvalidDrawInterval`.
   - Creates the Pool and the vault ATA (mint passed as an account). Sets `authority = creator = signer`, the trimmed `name`, and `next_draw_at = now + draw_interval_secs`.
   - App side: validate before sending with `new TextEncoder().encode(name.trim()).length` (1 to 32), not `String.length`, which counts UTF-16 units. JS and Rust trim slightly different exotic characters (U+0085, U+FEFF), and the program's check is the one that counts.
2. **`deposit(amount: u64)`**
   - Signer: owner. Transfers `amount` from the owner's USDC ATA into the vault (token CPI, owner signs).
   - Requires `status == Open` and `amount >= MIN_DEPOSIT`.
   - Adds to the owner's saver entry, or creates one (error `PoolFull` past 64), with `managed = false`. After round 0 the amount is also added to `fresh`. `total_principal += amount`. Emits `Deposited`.
3. **`sweep_deposit(owner: Pubkey)`**: the recommended way to credit a Pollar (Google-login) saver, whose managed wallet can send tokens but cannot sign program instructions
   - Permissionless: any signer (`payer`) can sweep any owner's box. Accounts: `payer`, `pool`, `mint`, `vault`, `deposit_box` (PDA `["deposit", pool, owner]`, checked by seeds), `deposit_token_account` (ATA(deposit_box, mint), checked by address; it may not exist), `token_program`.
   - Requires `status == Open` (`DrawInProgress`).
   - The amount is the box's **entire** balance. A missing or empty token account fails with `DepositBoxEmpty`. Less than `MIN_DEPOSIT` fails with `AmountTooSmall`, and the money waits in the box until it is topped up.
   - Transfers it into the vault (the box's PDA seeds sign), then credits `owner` like `credit_deposit` does: a new entry gets `managed = true` (`PoolFull` past 64, and the money then waits in the box), an existing entry keeps its `managed` flag, and after round 0 the amount is also added to `fresh`. `total_principal += amount`. Emits `Deposited` (via = 2).
   - It never creates the token account: there is nothing to sweep until a payment has created it.
4. **`credit_deposit(owner: Pubkey, amount: u64, payment_id: [u8;32])`**: the fallback
   - Signer: must equal `pool.relayer`. Kept for wallets that refuse to pay a PDA address such as a deposit box: the money then reaches the vault another way (for example through a server address that forwards it), and the relayer attributes it. The app's earlier flow (pay the pool PDA, then credit) also still works. Prefer `sweep_deposit`, which does not trust the relayer or the circle's authority.
   - Requires `status == Open`, `amount >= MIN_DEPOSIT`, and **`vault.amount >= total_principal + prize_pot + amount`**; otherwise error `UnallocatedFundsMissing`. The server can only credit money that really arrived.
   - Creates the CreditReceipt (replay protection), credits the saver and emits `Deposited` (via = 1). A new entry gets `managed = true`. After round 0 the amount is also added to `fresh`.
5. **`withdraw(amount: u64)`**
   - Signer `authority_signer` must be the saver's `owner`, **or** `pool.relayer` when the saver is `managed` (otherwise `Unauthorized`).
   - Accounts include `saver_owner` (the owner's pubkey) and `owner_token_account = ATA(saver_owner, mint)`, created with `init_if_needed` (payer = signer).
   - **Funds can only go to the owner's ATA.** Requires `status == Open` and balance >= amount. The balance left must be 0 or at least `MIN_DEPOSIT` (`RemainderTooSmall`), so offer "withdraw all" instead of leaving less than 1 USDC. Transfer from the vault with pool PDA signer seeds, decrement balances (fresh money first), remove the saver if the balance is 0. Emits `Withdrawn`.
6. **`fund_prize(amount: u64)`**
   - Anyone. Transfers from the funder's ATA into the vault; `prize_pot += amount`. Emits `PrizeFunded`.
   - On devnet this simulates yield. On mainnet, yield from a lending protocol would be routed here.
7. **`start_draw()`**
   - Permissionless. Requires `status == Open`, `now >= next_draw_at`, `prize_pot > 0` (`NoPrize`) and `total_principal > 0` (`NoSavers`).
   - Computes `total_weight = sum(balance - fresh)`.
   - If `total_weight > 0`: sets `status = Drawing`, `target_slot = current_slot + DRAW_DELAY_SLOTS` and `snapshot_total = total_weight`. Emits `DrawStarted`.
   - If `total_weight == 0` (money is saved, but all of it arrived since the last draw): **postpones** instead of drawing. Sets `fresh = 0` for every saver, `next_draw_at = now + draw_interval_secs`, and leaves `status = Open` and the prize pot as they are. Emits `DrawPostponed`; the transaction succeeds. Failing here instead would block every later draw, because fresh money only matures when a draw completes. Cranks must therefore still call `start_draw` when the weights sum to 0.
   - While Drawing, `deposit`, `sweep_deposit`, `credit_deposit`, `withdraw` and `sweep_unallocated` fail with `DrawInProgress`.
8. **`draw()`**
   - Permissionless (the caller pays for the DrawRecord). Requires `status == Drawing` (`DrawNotReady`) and `current_slot > target_slot + LEADER_GAP_SLOTS` (`TargetSlotNotReached`).
   - Reads the **SlotHashes sysvar** (`SysvarS1otHashes111111111111111111111111111`, passed as an account with an address constraint) by parsing raw data:
     - layout: u64 entry count, then entries `(slot: u64, hash: [u8;32])`, newest first
     - **A** = the entry with the **smallest slot >= target_slot**
     - **B** = the entry with the **smallest slot >= target_slot + LEADER_GAP_SLOTS** (8). Each leader produces 4 consecutive slots, so A and B normally come from different leaders. If the 8 slots from `target_slot` on produced no block at all, A and B are the same block.
     - if the oldest entry's slot > target_slot, A has left the window: error `DrawExpired`, and use `rearm_draw`
     - if no entry has slot >= target_slot + 8 yet (B not produced): error `TargetSlotNotReached`
   - Randomness:
     - `random = sha256(slot_hash_a || slot_hash_b || pool_pubkey || round_next.to_le_bytes())`, where `round_next = round + 1` (u32)
     - `r = u64::from_le_bytes(random[0..8])`
     - `ticket = r % snapshot_total`
   - Winner: iterate `savers` in order with a running sum of **draw weights** (`balance - fresh`); the first index where `running_sum > ticket` wins. A saver with weight 0 can never win.
   - Award:
     - `winner.balance += prize_pot`, `winner.total_won += prize_pot`, `total_principal += prize_pot`, `prize_pot = 0`
     - `fresh = 0` for every saver
     - `round = round_next`, set `last_winner` and `last_prize`
     - `next_draw_at = now + draw_interval_secs` (saturating), `status = Open`
   - Creates the DrawRecord (with A, B and the weight snapshot taken *before* the prize is added) and emits `DrawCompleted`.
9. **`rearm_draw()`**
   - Permissionless. Allowed **exactly when `draw` would fail with `DrawExpired`**: `status == Drawing`, `current_slot > target_slot + LEADER_GAP_SLOTS`, and the oldest SlotHashes entry is past `target_slot` (A has left the window). Otherwise `RearmNotAllowed`. Both instructions use the same decision (`randomness::draw_window`), so nobody can re-roll a draw while both hashes are available and the outcome is visible, and an expired draw can always be re-armed. There is no other waiting period.
   - Sets a new `target_slot = current_slot + DRAW_DELAY_SLOTS` and emits `DrawStarted` again.
10. **`update_settings(draw_interval_secs: Option<i64>, relayer: Option<Pubkey>, next_draw_at: Option<i64>)`**
   - Signer: authority. Demo convenience, for example to make the next draw available now.
   - `draw_interval_secs` must be within `MIN_DRAW_INTERVAL_SECS..=MAX_DRAW_INTERVAL_SECS` (`InvalidDrawInterval`).
   - `next_draw_at` must be at most `now + MAX_DRAW_INTERVAL_SECS` (`NextDrawTooFar`). A time in the past is allowed and makes the draw due now.
11. **`sweep_unallocated(amount: u64)`**
    - Signer: authority. Accounts: `authority`, `pool`, `vault`.
    - Requires `status == Open`, `amount > 0` (`AmountTooSmall`) and `amount <= vault.amount - total_principal - prize_pot` (`UnallocatedFundsMissing`).
    - `prize_pot += amount`. No tokens move: money that reached the vault but can never be credited stays with the savers as prize money. Examples are a payment to the vault (the `credit_deposit` path) below `MIN_DEPOSIT`, or one from a new saver while the pool was full. Deposit boxes are outside the vault, so their money can never be swept this way. Emits `UnallocatedSwept`.

## Errors

`PoolFull`, `DrawInProgress`, `DrawNotReady`, `NoPrize`, `NoSavers`, `TargetSlotNotReached`, `DrawExpired`, `RearmNotAllowed`, `InsufficientBalance`, `SaverNotFound`, `Unauthorized`, `UnallocatedFundsMissing`, `AmountTooSmall`, `MathOverflow`, `InvalidSlotHashes`, `InvalidDrawInterval`, `NextDrawTooFar`, `RemainderTooSmall`, `InvalidName`, `DepositBoxEmpty` (codes 6000 to 6019 in this order; append only). Each needs a clear human message; the demo shows some of them on purpose.

- `TargetSlotNotReached` (6005): the clock is not past `target_slot + 8` yet, or block B has not been produced. Retry in a few seconds.
- `RearmNotAllowed` (6007): `draw` would not fail with `DrawExpired` (see `rearm_draw`).
- `InvalidName` (6018): the circle name is empty or longer than 32 bytes after trimming.
- `DepositBoxEmpty` (6019): `sweep_deposit` found nothing to sweep, because the box's token account is missing or empty.

## Events

- `Deposited { owner, amount, via: u8 }` (0 = wallet `deposit`, 1 = `credit_deposit` by the relayer, 2 = `sweep_deposit` from the deposit box)
- `Withdrawn { owner, amount, by: Pubkey }`
- `PrizeFunded { funder, amount }`
- `DrawStarted { round_next: u32, target_slot, snapshot_total }`
- `DrawCompleted { round: u32, winner, prize, ticket, hash_slot_a, slot_hash_a, hash_slot_b, slot_hash_b }`: the same inputs and outcome as the DrawRecord
- `DrawPostponed { round_next: u32, next_draw_at: i64 }`: `start_draw` found no money held through a draw, so it made all savings count and moved the draw
- `UnallocatedSwept { by: Pubkey, amount }`

## Verification algorithm (must match exactly in the app)

Given a DrawRecord, anyone can recompute:

1. `random = sha256(slot_hash_a ‖ slot_hash_b ‖ pool ‖ u32_le(round))`: a 100-byte preimage (32 + 32 + 32 + 4), hash A first.
2. `ticket = u64_le(random[0..8]) % snapshot_total`
3. Walk the saver snapshot; the winner is the first index whose running balance sum exceeds `ticket`. The snapshot's `balance` values are the draw **weights** (`balance - fresh`), and they sum to `snapshot_total`.

The record also says where the hashes came from: `hash_slot_a >= target_slot` and `hash_slot_b >= target_slot + 8`, the first blocks at or after those slots. The program read both from the SlotHashes sysvar itself; the caller of `draw` cannot supply them.

The program test suite writes a deterministic test vector to `docs/draw-test-vector.json`:

```json
{
  "slot_hash_a": "<hex>",
  "slot_hash_b": "<hex>",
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
  - `/`: hero ("Save in dollars. Your deposit is never used for prizes."), live pool stats (prize pot, total saved, number of savers, countdown to the next draw), sign-in buttons (Google via Pollar, or Phantom).
  - `/app`: dashboard. My balance, my chance this round (my draw weight `balance - fresh` / the sum of all weights; money deposited since the last draw counts from the next one), deposit and withdraw, my history, "get test USDC" (devnet faucet).
  - `/draws`: past draws. `/draws/[round]`: draw detail with a **"Verify this draw"** button that runs the algorithm above in the browser on the on-chain DrawRecord and shows each step.
  - A live draw experience. When the pool is Drawing: a countdown until both hashes exist (slot `target_slot + LEADER_GAP_SLOTS + 1`, 17 slots or about 7 seconds after `start_draw`), then a reveal animation of the winner and a link to the transaction in Solana Explorer (devnet).
- **Two ways to save**
  1. **Phantom:** the wallet signs `deposit` and `withdraw` directly.
  2. **Pollar (Google login):**
     - Deposit (recommended, trustless): Pollar `sendPayment` sends USDC to the user's **deposit box**, the PDA `["deposit", pool, user]`; it lands in ATA(deposit box, mint). Then anyone calls `sweep_deposit(user)`: the app does it right after the payment (`POST /api/credit`), and the crank or any saver can retry later. No access-token check, payment parsing or receipt is needed, because the box's address decides who is credited. Before paying, check that `amount >= MIN_DEPOSIT`, the pool is Open, `pool.relayer` is the app's relayer key (withdrawals need it; it can differ in circles other people created), and the user already has an entry or the pool has fewer than 64 savers. A payment that cannot be swept yet (under 1 USDC, the circle full, a draw in progress) waits in the box and is still the user's.
     - Withdraw: `POST /api/withdraw` with the access token. The server's relayer key signs `withdraw` for that user, and the funds can only go to the user's own ATA.
     - Fallback (`credit_deposit`), only if Pollar refuses an off-curve (PDA) destination: send to a server deposit address; the server forwards into the vault, verifies the payment and calls `credit_deposit`. This path trusts the relayer and the circle's authority until the credit (see Known limitations).
- **API routes** (Next.js route handlers). All secrets come from env and are never committed. Provide `.env.example`.
  - `POST /api/credit`:
    - Deposit box (recommended): call `sweep_deposit(owner)` for the user's box, signed and paid by the relayer key (any key may). The box decides who is credited, so the route only needs a rate limit (simulate first, so a failing sweep costs no fee).
    - Fallback (`credit_deposit`):
      1. Verify the Pollar access token with Pollar's server API and get the user's Solana address.
      2. Fetch the payment tx and confirm it moved `amount` of the pool mint from the user to the vault.
      3. Call `credit_deposit(owner, amount, sha256(signature))`.
  - `POST /api/withdraw`: verify the token, then call `withdraw` signed by the relayer for that owner.
  - `POST /api/faucet`: send demo test USDC from the faucet wallet to an address, with a simple per-address rate limit.
  - `POST /api/crank`: call `start_draw` or `draw` when due (`draw` once the clock is past `target_slot + 8`; on `DrawExpired`, `rearm_draw`). Anyone can also do it from the UI.
- **Env:**
  - public: `NEXT_PUBLIC_RPC_URL` (devnet), `NEXT_PUBLIC_PROGRAM_ID`, `NEXT_PUBLIC_POOL_ID`, `NEXT_PUBLIC_USDC_MINT`, `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY`
  - server: `POLLAR_SECRET_KEY`, `RELAYER_SECRET_KEY` (JSON byte array), `FAUCET_SECRET_KEY` (JSON byte array, optional; defaults to the relayer)
- **Mock mode:** if the program or pool env vars are missing, the UI renders with clearly labelled demo data, so `npm run build` and the screenshots work standalone.
- **Look and feel:** a calm, trustworthy fintech feel, mobile-first. Big numbers for prize pot, your chance and the countdown. No crypto jargon on the surface: say "dollars" and "account", with on-chain details one click away.

## Known limitations

Accepted for the hackathon. The upgrade path for the draw is a VRF (MagicBlock or ORAO).

- **Withheld draws can be re-rolled.** Once block B is produced, anyone can compute the winner off-chain. If nobody calls `draw` while hash A is in the SlotHashes window (about 512 slots, about 3.5 minutes), `rearm_draw` picks a new target slot and a new outcome. A saver who dislikes the result could wait and rearm. Mitigation: an always-on crank calls `draw` promptly (for example, ping `/api/crank` every ~30 s; Vercel Hobby crons run only once a day), and `draw` is permissionless, so any saver can call it.
- **Block producers can still bias the draw.** `random` mixes hash A (the first block at or after `target_slot`) and hash B (the first block at or after `target_slot + 8`). Each leader produces 4 consecutive slots, so A and B normally come from different leaders (not when one validator leads both windows, or when a run of skipped slots puts both blocks in one leader's window).
  - What this changes: the leader that produces A can no longer steer the draw, because it cannot know B yet.
  - What it does not change: the leader that produces B sees A first, so it can skip its slots (up to 4 tries) or grind its block until the winner suits it. An attack therefore still needs only one validator, the leader of B's window, not the leaders of both windows. Mixing in more slot hashes would only move this last producer's advantage to the last of them.
  - Because `start_draw` is permissionless and the leader schedule is public, its caller can start the draw at a moment when a friendly validator will produce B (around slot `S + 16`). The draw is fair against users but not against a colluding validator. A VRF (MagicBlock or ORAO) removes this.
- **Anyone can create a circle and claim any unused `pool_id`.** This is the Prize circles feature, and it has two side effects:
  - Squatting: someone can take an id first, so that creation fails. New circles use random ids. The app derives its default circle's deposit address from `NEXT_PUBLIC_POOL_ID`, so initialize that circle right after deploying, and before enabling deposits check that `pool.authority`, `pool.relayer` and `pool.mint` are the expected keys.
  - Look-alike names: a creator can pick any name, including another circle's name or "LuckySave". A name is display text, never proof of who runs a circle.
- **In someone else's circle, Google-login savers trust its creator for withdrawals, not for deposits.** The creator is the circle's authority: it chooses the relayer, can rotate it at any time, and can sweep unallocated vault money. Wallet savers are not affected, because their deposits are credited in the same instruction and only they can withdraw.
  - Deposits through the deposit box are trustless: the payment waits in the box, which only `sweep_deposit` can empty, and only into its owner's balance. No creator, authority or relayer can sweep it into the prize pot or credit it to someone else.
  - Withdrawals still trust the circle: a Google-login saver cannot sign, so the circle's relayer withdraws for them (only to their own token account). If the creator rotates the relayer away from the app's key, managed savers cannot withdraw through the app until the new relayer acts for them. So the app offers Google-login saving only in circles whose `relayer` is its own key, re-checks that right before each payment, and says that the circle's creator is trusted.
  - The `credit_deposit` fallback keeps the older, larger risk: a payment sits unallocated in the vault between its arrival and the credit, so a hostile creator could sweep it into the prize pot or credit it to someone else through a relayer it controls.
  - Circles whose authority is the app's own key carry none of these risks.
- **The first draw has no holding requirement.** Before draw 1 (`round == 0`), every deposit counts, so a last-moment deposit can still win round 1 with balance weight. From round 1 on, only money held through a draw counts.
- **The relayer is trusted for managed savers' withdrawals.** It can withdraw a managed (Pollar) saver at any time while the pool is Open, for example just before `start_draw`, which removes that saver from the draw. The money still goes only to the saver's own token account. The authority can rotate the relayer. Wallet savers are not affected, and deposits no longer need the relayer: `sweep_deposit` is permissionless.
- **The authority's powers.** It can change the schedule (within the bounds above), rotate the relayer, and sweep unallocated vault funds into the prize pot. Deposit-box money is outside the vault until it is swept and credited, so it is never unallocated. With the `credit_deposit` fallback, a sweep can include a payment the server has not credited yet, so credit pending payments before sweeping. The authority can never move principal or the prize pot out of the vault.
- **Money in a deposit box waits until a sweep succeeds.** Under 1 USDC it needs a top-up; while the circle is full (64 savers) or drawing, the sweep fails and the money stays in the box. It can only ever become its owner's balance, but there is no instruction yet to send it back to the owner's wallet, so a payment into a circle that stays full waits until a slot frees up. Only the box's ATA for the circle's mint is swept: other tokens, or USDC sent to any other token account the box might own, cannot be moved.
- **Capacity.** At most 64 savers. Because every balance is at least `MIN_DEPOSIT`, filling the pool locks at least 64 USDC. On devnet that is still test money with no value, so watch for squatting and use a new `pool_id` if needed.

## Fair Grants

The second pillar. A sponsor (an NGO, a school, an alumni or diaspora group, a company) posts **N grants of $X USDC**, or **$0 allocations** such as school seats, housing units or turn order. People apply for free: with their own wallet, co-signed by the app's relayer after its rate limit, or through the relayer alone after Google sign-in. At the deadline the applicant list is **locked (hashed) before any random number exists**. The recipients are then picked from the block hashes of two later leader windows, the same two-leader rule as Save & Win (`randomness::draw_window`). Each recipient is paid USDC from a program vault, and anyone can re-verify the draw in the browser.

Everything here is additive. The Pool, Saver, DrawRecord and CreditReceipt layouts, the existing instructions and the error codes 6000 to 6019 are unchanged. The code is in `programs/luckysave/src/fair.rs` (account and pure draw logic) and `src/instructions/*_fair_*.rs` plus `remove_entrant.rs`. The tests are in `tests/test_fair.rs`.

### Constants

| Name | Value |
|---|---|
| `FAIR_SEED` | `b"fair"`: FairDraw PDA `["fair", organizer, draw_id.to_le_bytes()]` |
| `MAX_FAIR_ENTRANTS` | 200 applicants per draw |
| `MAX_FAIR_WINNERS` | 20: `winners_wanted` is 1 to 20 at creation |
| `MAX_CRITERIA_LEN` | 200 bytes of UTF-8 after trimming |
| `MAX_FAIR_REMOVED` | 50: the first 50 removed wallets are remembered and cannot apply again. Later removals still work but are not remembered |
| `MAX_FAIR_OPEN_SECS` | 31_536_000 (365 days): the furthest ahead `closes_at` may be |
| `FAIR_PAYOUT_GRACE_SECS` | 2_592_000 (30 days): how long after the pick `close_fair_draw` waits for unpaid recipients |
| `FAIR_VIA_SELF` / `FAIR_VIA_RELAYER` | 0 / 1: how an applicant was entered |

The draw reuses `DRAW_DELAY_SLOTS` (8), `LEADER_GAP_SLOTS` (8) and `MAX_NAME_LEN` (32). All of these are in the IDL's `constants`.

### `FairDraw`: PDA `["fair", organizer, draw_id.to_le_bytes()]` (draw_id: u64)

One account per draw, 8,857 bytes (under the 10,240 bytes one instruction can allocate; a compile-time assertion keeps it there). The organizer pays its rent, about 0.0625 SOL, plus about 0.002 SOL for the vault. The account is never closed, so the draw can be re-verified later.

- The organizer is part of the address: any wallet can post draws, and two organizers can both use `draw_id` 1. New draws should use a random u64 `draw_id`; if it is taken, creation fails, so retry with another.
- The **vault** is ATA(fair draw PDA, mint). The PDA is off-curve, so in JS derive it with `getAssociatedTokenAddressSync(mint, fairDraw, true)`. USDC sent to the fair draw's address with a plain transfer (for example a Pollar `sendPayment`) lands in the vault and counts as funding.

Fields in on-chain order. The fixed-size fields come first, so each has a fixed offset for `memcmp` filters (counting the 8-byte discriminator).

| Field | Type | Offset | Meaning |
|---|---|---|---|
| organizer | Pubkey | 8 | the sponsor: may remove applicants before the deadline and close the draw |
| draw_id | u64 | 40 | |
| relayer | Pubkey | 48 | server key: **co-signs every entry**, and enters verified Google sign-ins on its own (set at creation, cannot change) |
| mint | Pubkey | 80 | USDC mint |
| vault | Pubkey | 112 | ATA(fair draw PDA, mint) |
| bump | u8 | 144 | |
| status | enum `FairStatus { Open, Committed, Revealed, Closed }` | 145 | one byte: 0, 1, 2, 3 |
| amount_per_winner | u64 | 146 | USDC base units per recipient; **0 = allocation only** (nothing is funded or paid) |
| winners_wanted | u8 | 154 | 1 to 20 at creation. **The lock lowers it** to the number of grants the vault can pay, if that is fewer (possibly 0), so after the lock it is the number of grants on offer. The draw picks `k = min(winners_wanted, applicants)` |
| closes_at | i64 | 155 | unix seconds: applications and removals while `now < closes_at`, lock at or after it |
| created_at, committed_at, revealed_at | i64 | 163, 171, 179 | 0 until it happens |
| list_hash | [u8; 32] | 187 | sha256 of the locked list (zero before the lock) |
| target_slot | u64 | 219 | set by `commit_fair_draw` and `rearm_fair_draw` |
| hash_slot_a, slot_hash_a | u64, [u8; 32] | 227, 235 | hash A: the first block at or after `target_slot` |
| hash_slot_b, slot_hash_b | u64, [u8; 32] | 267, 275 | hash B: the first block at or after `target_slot + 8` |
| random | [u8; 32] | 307 | `sha256(slot_hash_a ‖ slot_hash_b ‖ fair_draw ‖ list_hash)` |
| rearms | u16 | 339 | how many times `rearm_fair_draw` set a new target slot (0 normally; saturates at 65,535) |
| name | String (max 32) | 341 | trimmed, 1 to 32 bytes; display text, not unique or verified |
| criteria | String (max 200) | | eligibility criteria, published up front: trimmed, 0 to 200 bytes |
| entrants | `Vec<FairEntrant { wallet: Pubkey, via: u8 }>` (max 200) | | the applicants in entry order; locked by the commit |
| winners | `Vec<u16>` (max 20) | | the recipients: indexes into `entrants`, in pick order |
| paid | `Vec<bool>` (max 20) | | `paid[i]`: recipient `winners[i]` has been paid (always false for allocations) |
| removed | `Vec<Pubkey>` (max 50) | | the first 50 wallets the organizer removed; they cannot apply again |

Lifecycle: **Open** → `commit_fair_draw` → **Committed** → `reveal_fair_draw` → **Revealed** → `pay_fair_winner` for each recipient → `close_fair_draw` → **Closed**. A draw with nobody on the list at the deadline goes from Open to Closed. A Revealed draw can also be closed 30 days after the pick with recipients still unpaid.

To list draws, call `getProgramAccounts` with the FairDraw discriminator (the first 8 bytes of `sha256("account:FairDraw")`). Add a `memcmp` on `organizer` (8) for "draws I organize", `mint` (80) for the app's USDC only, and `status` (145) for open draws.

### Instructions

Accounts are listed in IDL order.

1. **`create_fair_draw(draw_id: u64, name: String, criteria: String, amount_per_winner: u64, winners_wanted: u8, closes_at: i64, relayer: Pubkey)`**
   - Accounts: `organizer` (signer, payer), `fair_draw` (PDA, created), `mint`, `vault` (ATA(fair_draw, mint), `init_if_needed`, so one created in advance is accepted), `token_program`, `associated_token_program`, `system_program`.
   - Permissionless; the signer becomes the organizer.
   - `name` is trimmed and must be 1 to 32 bytes (`InvalidFairName`); `criteria` is trimmed and at most 200 bytes, possibly empty (`InvalidCriteria`); `winners_wanted` is 1 to 20 (`InvalidWinnersWanted`).
   - `closes_at` must be in the future and at most 365 days ahead (`InvalidDeadline`); this also catches milliseconds sent by mistake.
   - `amount_per_winner × winners_wanted` must fit in a u64 (`MathOverflow`).
   - `relayer` must co-sign every entry. Draws the app serves name the app's server key. An organizer who wants no server names its own key and co-signs every entry itself; nobody can apply to a draw whose relayer never signs.
   - Emits `FairDrawCreated`.
2. **`fund_fair_draw(amount: u64)`**
   - Accounts: `funder` (signer), `fair_draw`, `mint`, `vault`, `funder_token_account` (ATA(funder, mint)), `token_program`. Anyone.
   - Requires status Open (`FairNotOpen`), `amount_per_winner > 0` (`NothingToPay`) and `amount > 0` (`AmountTooSmall`). Status Open still holds after the deadline until someone locks the list, but anyone can lock it at the deadline, so **fund before the deadline**.
   - Emits `FairDrawFunded { vault_balance }`. A plain SPL transfer to the vault counts too.
   - The vault does not record who paid. Leftovers at close, and the whole balance of a draw with nobody on the list at the deadline, go to the organizer, so a sponsor who is not the organizer trusts it (see Limitations).
3. **`enter_fair_draw(entrant: Pubkey)`**
   - Accounts: `signer` (signer), `relayer` (signer: the draw's `relayer`), `fair_draw`. The fee payer is the transaction's, so anyone may pay it: the applicant, or the relayer for a Google user.
   - **The draw's relayer co-signs every entry.** A wallet that applies for itself signs as `signer` and the relayer adds its signature as `relayer` after its rate limit or captcha (the app returns a transaction the server has partially signed). For a Google user the relayer signs alone and is passed in both positions. Without the relayer's signature the entry fails with Anchor's `AccountNotSigner` (3010); another key in the `relayer` position fails with `Unauthorized`.
   - The signer must be the entrant itself (`via = 0`) or the draw's relayer (`via = 1`, a verified Google sign-in); anyone else gets `Unauthorized`. The draw's own address can never apply (`Unauthorized`).
   - Then, in this order: status Open (`FairNotOpen`), `now < closes_at` (`FairClosedForEntries`), not on the list (`AlreadyEntered`), not removed by the organizer (`RemovedByOrganizer`), fewer than 200 applicants (`FairFull`).
   - Appends `{ wallet: entrant, via }` and emits `FairEntered`.
4. **`remove_entrant(entrant: Pubkey, reason_hash: [u8; 32])`**
   - Accounts: `organizer` (signer), `fair_draw`. Organizer only (`Unauthorized`).
   - Requires status Open (`FairNotOpen`) and **`now < closes_at`** (`FairClosedForEntries`). From the deadline on the list cannot change: if it is not empty, anyone can lock it and the vault must pay out. The entrant must be on the list (`NotEntrant`).
   - Removes the entrant and keeps the others in order. Removals before the deadline are never refused, so the organizer can always free places. The first 50 removed wallets go into `removed` and can never apply to this draw again; later removals are not remembered, so the relayer should also refuse those wallets.
   - Emits `EntrantRemoved { entrant, reason_hash }`, so every removal is public. Convention: `reason_hash = sha256(UTF-8 reason text)`. The organizer publishes the text, and the app shows it with a hash check.
5. **`commit_fair_draw()`**: locks the list
   - Accounts: `fair_draw`, `vault`. Permissionless: the server crank calls it at the deadline (and the page may too).
   - Requires status Open (`FairNotOpen`), `now >= closes_at` (`DeadlineNotReached`) and at least 1 applicant (`NoEntrants`). Nothing else: **a non-empty list can always be locked.**
   - Funding: for a paid draw it lowers `winners_wanted` to `floor(vault.amount / amount_per_winner)` if that is fewer, possibly to 0. Every recipient picked is then paid in full, nothing stays stuck in an underfunded draw, and an organizer cannot hold a list hostage by leaving it underfunded. An allocation (amount 0) keeps `winners_wanted`. (`Underfunded` remains only as an invariant check, which cannot fail after the lowering.)
   - Sets `list_hash = sha256(wallet_0 ‖ … ‖ wallet_{n-1})`, `target_slot = current_slot + DRAW_DELAY_SLOTS`, `committed_at` and status Committed.
   - Emits `FairDrawCommitted { entrants, list_hash, target_slot, winners_to_pick, rearms: 0 }`.
6. **`reveal_fair_draw()`**: picks the recipients
   - Accounts: `fair_draw`, `slot_hashes` (the SlotHashes sysvar, address-checked). Permissionless.
   - Requires status Committed (`FairNotCommitted`). The SlotHashes decision is exactly Save & Win's `draw`:
     - **A** is the first block at or after `target_slot`, and **B** the first block at or after `target_slot + 8`.
     - Too early (`current_slot <= target_slot + 8`, or B not produced yet) fails with `TargetSlotNotReached` (6005).
     - If A has left the 512-slot window, it fails with `RevealExpired`.
   - Computes `random` and the picks (see the verification algorithm below); with `k = 0` (nothing funded) nobody is picked. Stores the hashes, `random`, `winners`, `paid = [false; k]` and `revealed_at`, and sets status Revealed.
   - Emits `FairDrawRevealed { list_hash, hash_slot_a, slot_hash_a, hash_slot_b, slot_hash_b, random, winners, wallets }`.
7. **`rearm_fair_draw()`**
   - Accounts: `fair_draw`, `slot_hashes`. Permissionless.
   - Allowed **exactly when `reveal_fair_draw` would fail with `RevealExpired`**, using the same `draw_window` decision as `rearm_draw`; otherwise `FairRearmNotAllowed`.
   - Sets `target_slot = current_slot + 8`, adds 1 to `rearms` (saturating, so the counter can never block a re-arm) and emits `FairDrawCommitted` again with the new `rearms`. The locked list and its hash do not change.
8. **`pay_fair_winner(winner_index: u8)`**
   - Accounts: `payer` (signer, pays the fee and the rent of a missing token account), `fair_draw`, `mint`, `vault`, `winner` (the recipient's wallet), `winner_token_account` (ATA(winner, mint), `init_if_needed`), `token_program`, `associated_token_program`, `system_program`. Permissionless.
   - Requires status Revealed (`FairNotRevealed`) and `amount_per_winner > 0` (`NothingToPay`). `winner_index` must be below `winners.len()`, and `winner` must equal `entrants[winners[winner_index]].wallet` (`NotAWinner`). Each recipient can be paid only once (`AlreadyPaid`).
   - Transfers `amount_per_winner` from the vault (signed by the PDA) to the recipient's own ATA. Google-only wallets need no signature. Sets `paid[winner_index]` and emits `FairWinnerPaid`.
   - Possible until the organizer closes the draw. An ATA whose owner was changed fails with Anchor's `ConstraintTokenOwner` (2015), and a frozen one fails in the token program; such a recipient cannot be paid.
9. **`close_fair_draw()`**
   - Accounts: `organizer` (signer, pays for a missing token account), `fair_draw`, `mint`, `vault`, `organizer_token_account` (ATA(organizer, mint), `init_if_needed`), `token_program`, `associated_token_program`, `system_program`. Organizer only (`Unauthorized`).
   - Allowed in these cases; otherwise `CloseNotAllowed`:
     - **Revealed**, once every recipient is paid. An allocation-only draw (amount 0), or one that picked nobody, can close at once.
     - **Revealed**, `FAIR_PAYOUT_GRACE_SECS` (30 days) after `revealed_at`, even with recipients still unpaid. A recipient whose token account cannot receive must not lock the vault forever. Until the close, anyone can still pay them.
     - **Open with nobody on the list**, at or after `closes_at` (nobody applied, or the organizer removed everyone before the deadline). This is how an organizer cancels.
     - **Closed**: it sweeps anything sent to the vault since the last close.
   - Moves the **whole vault balance** (over-funding, unpaid grants after the grace period, leftovers) to the organizer's ATA, sets status Closed and emits `FairDrawClosed { reclaimed }`. The FairDraw account and the vault stay.

A crank (`/api/fair/crank`) moves draws along. It must run **on the server on a short interval (every 30 seconds or less)** for every draw that is Open past its deadline or Committed, not only when someone has the page open: a reveal nobody sends can be re-rolled (see Limitations). In this order:
1. `commit_fair_draw` once `now >= closes_at` and the list is not empty, whatever the vault holds.
2. Once the slot is past `target_slot + 8` (about 17 slots, roughly 7 seconds, after the commit), `reveal_fair_draw`. On `RevealExpired`, call `rearm_fair_draw`.
3. `pay_fair_winner(i)` for every `i` with `!paid[i]`. The winner is `entrants[winners[i]].wallet`.
4. The organizer then calls `close_fair_draw`.

### Errors (appended: codes 6020 to 6041, in this order)

`FairNotOpen` (6020), `FairClosedForEntries`, `FairFull`, `AlreadyEntered`, `NotEntrant`, `FairNotCommitted` (6025), `FairNotRevealed`, `Underfunded`, `AlreadyPaid`, `NothingToPay`, `InvalidWinnersWanted` (6030), `InvalidCriteria`, `InvalidFairName`, `InvalidDeadline`, `DeadlineNotReached`, `NoEntrants` (6035), `RevealExpired`, `FairRearmNotAllowed`, `NotAWinner`, `CloseNotAllowed`, `RemovedByOrganizer` (6040), `TooManyRemovals` (6041).

- `FairClosedForEntries` (6021) is also what a removal at or after the deadline returns.
- `Underfunded` (6027) is now only an invariant check in `commit_fair_draw` that cannot fail, and `TooManyRemovals` (6041) is reserved and no longer returned. Both keep their codes, so the codes after them do not shift.

The Fair Grants instructions also reuse `TargetSlotNotReached` (6005), `Unauthorized` (6010), `AmountTooSmall` (6012), `MathOverflow` (6013) and `InvalidSlotHashes` (6014), and Anchor's own `AccountNotSigner` (3010, the relayer did not co-sign an entry) and `ConstraintTokenOwner` (2015, a recipient's ATA has another owner). The app's `PROGRAM_ERRORS` list must append the 22 new names in this order, because `lib/program.test.ts` compares it with the IDL.

### Events

- `FairDrawCreated { fair_draw, organizer, draw_id, mint, relayer, amount_per_winner, winners_wanted, closes_at }`: `winners_wanted` as created, before any lowering by the lock
- `FairDrawFunded { fair_draw, funder, amount, vault_balance }`
- `FairEntered { fair_draw, entrant, via, entrants }`: `entrants` is the list size after the entry
- `EntrantRemoved { fair_draw, entrant, reason_hash, entrants }`
- `FairDrawCommitted { fair_draw, entrants, list_hash, target_slot, winners_to_pick, rearms }`: from the commit (`rearms` 0), and again from each rearm (`rearms` 1, 2, …)
- `FairDrawRevealed { fair_draw, list_hash, hash_slot_a, slot_hash_a, hash_slot_b, slot_hash_b, random, winners: Vec<u16>, wallets: Vec<Pubkey> }`
- `FairWinnerPaid { fair_draw, winner_index, wallet, amount }`
- `FairDrawClosed { fair_draw, organizer, reclaimed }`

### Verification algorithm (must match exactly in the app)

Given a revealed (or closed) FairDraw at address `fair_draw` with `n = entrants.len()`:

1. `list_hash = sha256(entrants[0].wallet ‖ … ‖ entrants[n-1].wallet)`: the 32-byte wallets in account order (`via` is not hashed). It must equal the stored `list_hash`. Tamper test: adding one key, removing one or reordering the list changes the hash, so the check turns red.
2. `random = sha256(slot_hash_a ‖ slot_hash_b ‖ fair_draw ‖ list_hash)`: a 128-byte preimage, hash A first. It must equal the stored `random`.
3. `k = min(winners_wanted, n)`, with `winners_wanted` **as stored on the account** (the lock may have lowered it; `FairDrawCreated` shows the original), and `perm = [0, 1, …, n-1]`. For `i` in `0..k`:
   - `r_i = u64_le(sha256(random ‖ u32_le(i))[0..8])`: a 36-byte preimage, so use BigInt in JS
   - `j = i + (r_i mod (n - i))`
   - swap `perm[i]` and `perm[j]`
   - recipient `i` is applicant `perm[i]`
   
   `winners` must equal `[perm[0], …, perm[k-1]]`. The picks are distinct by construction (a partial Fisher-Yates shuffle), and the modulo bias is below `n / 2^64`. Pick `i` never depends on `k`, so a lowered `k` only drops picks from the end.
4. Where the hashes came from: `hash_slot_a >= target_slot` and `hash_slot_b >= target_slot + 8`. These are the first blocks at or after those slots, which the program read from the SlotHashes sysvar itself. Block producers can be checked the same way as for Save & Win (`producerVerdict`).
5. Show `rearms`. A re-arm means nobody sent the reveal while the earlier blocks were in the window, and each one gave the same locked list a new random number. One re-arm can be bad luck; several deserve a question.

The order is what makes the draw fair. `list_hash` is fixed by the commit at slot `S`, and the randomness comes from blocks at or after `S + 8` and `S + 16`. So nobody (the organizer included) can change who is in the draw once its randomness exists, and the list's own hash is part of `random`.

The test suite writes a deterministic test vector to `docs/fair-draw-test-vector.json` (12 applicants, 3 grants of $50, fully funded, so `winners_wanted` stays 3). An independent Python implementation also checked it, including the PDA derivation:

```json
{
  "fair_draw": "<base58>",
  "organizer": "<base58>",
  "draw_id": "<u64 string>",
  "amount_per_winner": "<u64 string>",
  "winners_wanted": 3,
  "target_slot": "<u64 string>",
  "hash_slot_a": "<u64 string>",
  "slot_hash_a": "<hex>",
  "hash_slot_b": "<u64 string>",
  "slot_hash_b": "<hex>",
  "entrants": [{ "wallet": "<base58>", "via": 0 }],
  "list_hash": "<hex>",
  "random": "<hex>",
  "picks": [{ "i": 0, "r": "<u64 string>", "j": 6, "winner": 6 }],
  "winners": [6, 11, 7],
  "winner_wallets": ["<base58>"]
}
```

`picks` lists each step's `r_i` and `j`, for debugging. The app's verifier must reproduce `list_hash`, `random`, every pick and `winners`.

### Limitations

- **Sybil entries.** One entry per wallet does not prove one person, and neither does one entry per Google account. Two defenses:
  - **Every entry needs the relayer's co-signature**, so nobody can fill a draw with free self-signed throwaway wallets. The relayer applies its rate limit (or a captcha) before it signs, for wallet and Google entries alike. The program makes that check unavoidable; how strong it is depends on the server.
  - Before the deadline the organizer screens applicants against the published criteria and can always remove them, because removals never run out. Every removal is public on-chain (`EntrantRemoved` with a reason hash), relayed entries carry `via = 1`, and the first 50 removed wallets cannot apply again.
  - Someone who gets past the relayer's limits with many accounts can still take places, up to 200.
- **The relayer is trusted to enter only verified sign-ins and to co-sign fairly.** It can enter any wallet (flagged `via = 1`), and since every entry needs its signature, it can also refuse applicants. It cannot remove applicants, pay anyone, or move funds. The organizer picks the relayer at creation, so the app serves only draws whose `relayer` is its own key. An organizer who names its own key controls who can apply.
- **The organizer is trusted for screening, not for the pick.**
  - The organizer can remove any applicant before the deadline, eligible ones included. This is visible, not preventable. From the deadline on, the list cannot change.
  - The organizer cannot add applicants (only the relayer can co-sign; an organizer who names itself as relayer can, and entries it makes for others show `via = 1`). It also cannot choose the recipients, change the list after the deadline, re-roll a visible outcome, or take the vault money while recipients wait to be paid. There are two exceptions. A draw with nobody on the list at the deadline can be closed, which cancels it. And 30 days after the pick, unpaid grants go back to the organizer at close.
- **Sponsors who are not the organizer trust it.** Anyone can call `fund_fair_draw`, and a plain transfer to the vault counts, but the vault does not record who paid. Leftovers go to the organizer: over-funding, grants still unpaid after the grace period, and the whole balance of a draw with nobody on the list at the deadline (for example, one the organizer emptied before the deadline). The app must say so before a sponsor who is not the organizer funds a draw.
- **Randomness has the same limits as Save & Win** (see Known limitations above):
  - A reveal nobody sends can be re-rolled. Once block B exists, anyone can work out the outcome off-chain. If nobody calls `reveal_fair_draw` while hash A is in the 512-slot window (about 3.5 minutes), anyone can call `rearm_fair_draw`, and the new target slot gives a new outcome. An applicant who dislikes the outcome can wait for that and repeat. The defense is the server crank, which reveals every Committed draw within seconds on its own schedule, whether or not anyone has the page open. Reveal is permissionless, so anyone else can send it too. `rearms` counts the re-arms, and the verify panel shows the count.
  - The leader of B's window sees A and can skip or grind its block.
  - `commit_fair_draw` is permissionless, so its caller can time it so that a friendly validator produces B.
  - The draw is fair against applicants and organizers, not against a colluding validator. For high-stakes draws the upgrade is a VRF (Switchboard, ORAO or MagicBlock).
- **Funding.** Fund before the deadline: at the lock the draw offers only as many grants as the vault can pay, and with less than one grant nobody is picked. Funding stays possible until someone locks the list, but anyone can lock it at the deadline. Over-funding goes back to the organizer at close.
- **Payments.** A recipient is paid only into ATA(recipient, mint). If that account cannot receive, the payment fails: the mint's freeze authority may have frozen it (Circle can freeze USDC accounts), or its owner may have been changed with SetAuthority. That recipient's grant stays in the vault until 30 days after the pick, when the organizer can close the draw and take it back.
- **Size.** At most 200 applicants and 20 recipients per draw, stored in the account (8,857 bytes). A Merkle root over the list is the way to Addis Ababa-sized lists (146,892 eligible residents in the November 2022 redraw).
- **Allocations.** In a $0 draw the result is the list of recipients; delivering the seat or housing unit happens off-chain.
- **Rent.** The organizer pays about 0.0625 SOL for the account and about 0.002 SOL for the vault. Neither is returned, because the account must stay for verification.
- **Display text.** The name and criteria are not verified: identify a draw by its address and show its organizer. `closes_at` is compared with the cluster clock, which can drift from wall-clock time by a few seconds.
