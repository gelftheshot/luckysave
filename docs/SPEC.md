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
  - `/`: hero ("Save in dollars. Never lose a cent. Win every week."), live pool stats (prize pot, total saved, number of savers, countdown to the next draw), sign-in buttons (Google via Pollar, or Phantom).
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
- **Capacity.** At most 64 savers. Because every balance is at least `MIN_DEPOSIT`, filling the pool locks at least 64 USDC. On devnet that is still free test money, so watch for squatting and use a new `pool_id` if needed.
