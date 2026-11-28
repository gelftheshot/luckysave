<!-- Team: fill {{VIDEO_URL}}, {{DEPOSIT_TX}}, {{DRAW_TX}}, {{WITHDRAW_TX}} and {{TESTERS}} with real values (or delete the line), then delete this comment. -->

# LuckySave

**Prize-linked savings on Solana: sign in with Google, save digital dollars, and one saver wins each draw's prize, in draws anyone can verify. Your deposit is never used for prizes.**

Built for the Dev3pack Global Hackathon, live on Solana devnet with test dollars.

## Try it

| | |
|---|---|
| **Live app (devnet)** | **https://luckysave-lovat.vercel.app** |
| **Demo video (2 min)** | {{VIDEO_URL}} |
| **Program** | [`2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet) |
| **Featured circle** | "LuckySave Global", id `14404972323098870850`, [`8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd`](https://explorer.solana.com/address/8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd?cluster=devnet), a draw every 10 minutes |
| **Relayer (server key)** | [`8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68`](https://explorer.solana.com/address/8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68?cluster=devnet) |
| **Token** | Circle's devnet USDC, `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |

1. **Continue with Google.** Pollar creates your account: no wallet app, no seed phrase.
2. **Get test dollars.** The faucet sends $2 of devnet USDC. It is test money with no real value.
3. **Save $1 or $2.** "Your chance" shows when the money counts: from the draw after next (before the first draw, at once).
4. **Watch a draw** on `/live`, browse recent wins on `/winners`, and press **Verify this draw** on any of them.

**Using Phantom instead?** Switch it to devnet first: Settings > Developer Settings > Testnet Mode, then choose Solana Devnet. For a Phantom wallet with almost no SOL, the faucet also adds 0.05 devnet SOL for fees while it can spare it.

## Why it matters

- **People spend heavily on chance.** Regulated lotteries and sports betting sold at least **US$441.1 billion** in FY2024 ([World Lottery Association](https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025)). In a 2026 GeoPoll survey of 2,866 people in six African countries, **54% to 64%** said they had bet on football in the past year ([GeoPoll](https://www.geopoll.com/blog/betting-africa-2026/)).
- **Prize-linked savings reaches people who don't save.** Over **22 million** people hold UK Premium Bonds ([NS&I](https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products)). In Michigan's Save to Win pilot (2009), **56%** of surveyed savers said they had not saved regularly before, and **59%** had spent money on the lottery in the previous six months ([2009 report](https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf); self-reported).
- **It can move money into savings.** In South Africa, people who chose a bank's prize-linked account raised their savings by about **1% of annual income**, and financially constrained people were especially likely to join ([Cole, Iverson & Tufano, Management Science 2022](https://scholarsarchive.byu.edu/facpub/8970)).

LuckySave tests whether that habit can start with a Google account and a phone. We have not yet measured its effect on saving or betting. Every number, with its caveats, is in [docs/STORY.md](docs/STORY.md).

## What's different from PoolTogether

[PoolTogether](https://chain.link/case-studies/pooltogether) pioneered no-loss prize savings on Ethereum in 2019 and supports USDC too, so saving in stablecoins is not the difference. What LuckySave adds:

1. **Google sign-in with no wallet app, seed phrase or gas.** Pollar creates the saver's Solana account, and savers pay no gas (Pollar sponsors it).
2. **Prize Circles shared as Blinks.** Any group creates its own circle with its own vault, prize pot and draws, and shares one link that is also a Solana Action.
3. **In-browser draw verification.** "Verify this draw" recomputes the winner in your browser from the on-chain record, step by step.
4. **Fresh money counts from the next round.** A deposit has no weight until it has been held through a draw, so a last-minute deposit cannot buy the prize.
5. **Per-saver deposit boxes.** A Google saver pays into an address that only the program controls, and the program can only add that money to that saver's savings.

## How the draw works

1. **Weights.** Each saver's weight is the money held since the last draw (balance minus fresh deposits). Before the first draw, every deposit counts.
2. **Freeze.** When the draw is due, anyone calls `start_draw`. The program freezes the weights and commits to a target slot 8 slots ahead, whose block does not exist yet. Saving and withdrawals pause until the draw finishes.
3. **Randomness from two leader windows.** About 7 seconds later, anyone calls `draw`. The program reads two block hashes from Solana's SlotHashes sysvar: **A**, the first block at or after the target slot, and **B**, the first block at or after the target slot plus 8. Each leader produces 4 slots in a row, so A and B normally come from different validators. `random = SHA-256(hash A ‖ hash B ‖ pool ‖ round)`.
4. **Winner.** `ticket = first 8 bytes of random (little-endian) mod total weight`. Walking the savers in order, the one whose range holds the ticket wins, and the prize is added to their savings. A `DrawRecord` account stores every input and output.
5. **Missed draws.** If nobody calls `draw` before hash A leaves the SlotHashes window (about 3.5 minutes), anyone can re-arm it with a new target. An open page calls `draw` within seconds, and the server's crank runs every minute.

### What "Verify this draw" proves

- **It proves** that the recorded winner follows from the frozen weights and the two recorded block hashes under the published rule: the weights add up, the hash, ticket and winner match, and the blocks sit where the rule says. The program read both hashes from the SlotHashes sysvar itself (checked by address), so whoever called `draw` could not supply them.
- **It does not prove** that the randomness was unbiased. The validator that produces block B sees hash A first, so it can skip its slots or rework its block to change the result (see the FAQ). A VRF (MagicBlock or ORAO) is the upgrade path.

## Trust model

| Part | What you trust | Limits enforced by the program |
|---|---|---|
| **Phantom (wallet) savers** | Nobody but the program | They sign their own `deposit` and `withdraw`. The server can never withdraw for them. |
| **Google deposits, through the deposit box** | Nobody (trustless) | The box is the address `["deposit", pool, owner]`. Only `sweep_deposit` can empty it, only into that owner's savings, and anyone may call it. |
| **Google withdrawals** | LuckySave's relayer, to act | Pollar wallets cannot sign program instructions, so the relayer signs `withdraw` for Google savers. Funds can only go to the owner's own token account. If the relayer is down, Google savers wait. |
| **Fallback credit path** (`credit_deposit`) | The relayer and the circle's creator, until the credit | Used only if Pollar refuses the deposit-box address, and only in the featured circle. The program credits only money that is really in the vault, once per payment. |
| **A circle's creator** (its authority) | Limited admin powers | Can change the draw schedule (60 seconds to 30 days), rotate the relayer, and move unallocated vault money into the prize pot. Can never move savings or the prize pot out of the vault. The app offers Google saving only in circles whose relayer is LuckySave's key. |
| **Draw randomness** | The producer of block B | Weights are frozen before the hashes exist, and the program reads the hashes itself. Block B's producer can still bias the result (FAQ). |
| **Program upgrades** (devnet) | The team's upgrade key, `HBbWM3Dh…QgC2` | The devnet program is upgradeable. A real-money version would need a multisig and a timelock, or a frozen program. |

Not independently audited. Google savers' keys are managed by Pollar in its Test mode, which this demo uses.

## Proven this weekend vs planned

| Proven on devnet this weekend | Planned, not built |
|---|---|
| The program is deployed, and the featured circle is live with a draw due every 10 minutes | Lending yield (for example Kamino Lend) routed into the prize pot |
| 60 program tests (Rust unit tests and LiteSVM) and 170+ app tests (Vitest) pass | A VRF (MagicBlock or ORAO) instead of slot hashes |
| A Google deposit: {{DEPOSIT_TX}} | An independent audit, and an upgrade key behind a multisig |
| A draw with a sponsor prize, verified in the browser: {{DRAW_TX}} | Legal review and licensing before any real-money pilot |
| A withdrawal to the saver's own account: {{WITHDRAW_TX}} | A way to return deposit-box money from a circle that stays full |
| {{TESTERS}} people tried it at the Addis Ababa build station | Rate limits shared across server instances |

## FAQ

**Isn't this PoolTogether?**
Same model, and PoolTogether pioneered it (Ethereum, 2019, with USDC support). LuckySave's differences: Google sign-in with no wallet app, seed phrase or gas; Prize Circles shared as Blinks; in-browser draw verification; fresh money counts from the next round; and per-saver deposit boxes.

**Where does the prize come from?**
From sponsors. On devnet the prize is sponsor-funded test money: whenever the featured circle's prize pot is empty, the server adds a $1 sponsor prize with the program's `fund_prize`, and anyone can add more from a circle's page. Sponsor-funded prizes have a track record: Save to Win's 2009 prizes were paid by the participating credit unions, with the grand prize topped up by a foundation-backed grant, and the report puts the cost at about **2 cents of prizes per dollar saved** ([2009 report](https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf)). On mainnet, the plan is the interest from lending the vault's USDC. Either way, your deposit is never used for prizes.

**Can a validator bias the draw?**
Yes, one can, in a narrow way. Savers, LuckySave's server and circle creators cannot pick the winner, because the weights are frozen before the hashes exist and the program reads both hashes itself. But the hashes come from two leader windows, and the validator that produces the later block (B) sees hash A first. It can skip its slots (up to 4 tries) or rework its block until the winner suits it, and whoever calls `start_draw` could time the draw so a friendly validator produces B. Small prizes keep the incentive small. A VRF (MagicBlock or ORAO) removes this; the randomness code is isolated in one module for that swap.

**What if the server is down or compromised?**
Down: savings and records stay on-chain, and draws are permissionless, so any wallet can run them. Phantom savers can deposit and withdraw by themselves. Google savers' money stays theirs, but their withdrawals wait for the relayer. Compromised: the relayer key could withdraw a Google saver's money only to that saver's own account (for example to remove them from a draw), and could misattribute a payment on the fallback credit path. It cannot touch Phantom savers, redirect deposit-box money, invent balances, or move savings anywhere else.

**Is this gambling? Is it legal?**
It is prize-linked savings: your deposit stays your savings and is never used for prizes, which come from sponsors or interest. Still, in most places a prize draw that requires a deposit is regulated as a lottery unless a law exempts it. The US American Savings Promotion Act (2014) covers only financial institutions, and state law still applies. This is a devnet prototype with test tokens. A real-money launch would need legal review and a licence in each market, and LuckySave is not offered in Ethiopia.

**I deposited just before a draw. Do I have a chance?**
Not in that draw (except before the very first draw). Money added since the last completed draw is "fresh": it has no weight in the next draw and counts from the one after. The dashboard shows "Counts from draw #N".

**What happens in round 0, or when nobody is eligible?**
In round 0, before the first draw, every deposit counts, even a last-minute one. When nobody has eligible money (everyone's money is fresh), `start_draw` postpones the draw by one interval, makes all current savings count, and keeps the prize in the pot. The draw does not get stuck.

## Randomness & Economics

### Who could influence a draw

| Who | What they could try | What stops it |
|---|---|---|
| A saver | Deposit just before a draw | The next-round rule: new money has no weight until it has been held through a draw (except before the first draw). |
| Anyone | Hold back `draw` until hash A leaves the SlotHashes window, so that `rearm_draw` picks a new target | `draw` is permissionless: any open page calls it within seconds, and the crank every minute, well inside the window. `rearm_draw` works only when `draw` would fail with `DrawExpired`. |
| LuckySave's server or a circle's creator | Choose the winner | Not directly: the program reads both hashes from the SlotHashes sysvar after the weights are frozen. The relayer can withdraw a Google saver before a draw (only to their own account), and the creator can move the next draw time within bounds: timing only, which matters only together with block B's producer (below). |
| The producer of block A | Steer the result | Hash A is mixed with hash B, which does not exist yet when block A is made. |
| The producer of block B | Skip its slots (up to 4 tries) or rework its block, after seeing hash A | Nothing in the program. Skips cost it block fees and show in the record (`hash_slot_b` later than `target_slot + 8`). The fix is a VRF. |

**The upgrade: a VRF.** `start_draw` would request randomness from MagicBlock VRF or ORAO VRF, and `draw` would consume it. The randomness lives in one module, `programs/luckysave/src/randomness.rs` (`draw_window`, `compute_random`, `compute_ticket`, `pick_winner`), so only the source of the 32-byte seed changes: the frozen weights, the ticket and the winner walk stay as they are. Planned, not built.

### Prize math

On mainnet the prize would be the interest on everyone's savings, paid to one saver per draw. Weekly prize = savings × ((1 + APY)^(1/52) − 1):

| Savings in the pool | Weekly prize at 4% APY | Weekly prize at 6% APY |
|---|---|---|
| $10,000 | $7.55 | $11.21 |
| $100,000 | $75.45 | $112.12 |
| $1,000,000 | $754.53 | $1,121.18 |

These are illustrations, not promises: lending rates change, and the program takes no fee. Small circles earn small prizes, which is why sponsors matter early on.

### Where the prize comes from

- **Devnet (now):** sponsor-funded test money. The featured circle gets a $1 sponsor prize from the app's faucet wallet whenever its pot is empty (at most once per round, and only while the faucet keeps enough test dollars for testers). No yield is generated.
- **Bootstrap (plan):** sponsor-funded prizes. Employers, cooperatives or community groups fund a circle's prize with `fund_prize`, which anyone can call.
- **Mainnet (plan, not built):** supply the vault's USDC to an established Solana lending market and route only the interest to the prize pot. That adds lending-protocol risk.

## Architecture

```mermaid
flowchart LR
    subgraph browser["Saver's browser"]
        ui["LuckySave web app<br/>(Next.js)"]
        sdk["Pollar SDK<br/>@pollar/react 0.12.0"]
        phantom["Phantom wallet"]
    end

    subgraph api["Next.js API routes"]
        boxApi["POST /api/deposit-box"]
        sweepApi["POST /api/sweep"]
        credit["POST /api/credit<br/>(fallback)"]
        withdrawApi["POST /api/withdraw"]
        crank["GET or POST /api/crank"]
        faucetApi["POST /api/faucet"]
        joinAction["GET or POST /api/actions/join<br/>(Solana Action)"]
    end

    pollar["Pollar servers<br/>Google sign-in, token check,<br/>gas wallet pays fees"]
    blink["Blink client<br/>(visitor's wallet)"]

    subgraph devnet["Solana devnet"]
        program["LuckySave program<br/>(Anchor)"]
        box[("Saver's deposit box<br/>PDA and its USDC account")]
        vault[("Pool PDA and<br/>USDC vault")]
        records[("CreditReceipt and<br/>DrawRecord PDAs")]
        sysvar["SlotHashes sysvar"]
    end

    ui --> sdk
    sdk -->|"Google sign-in"| pollar
    sdk -->|"sendPayment: USDC to the saver's deposit box"| box
    ui -->|"access token (first deposit in a circle)"| boxApi
    boxApi -->|"creates the box's USDC account"| box
    ui -->|"circle and saver address"| sweepApi
    sweepApi -->|"sweep_deposit (anyone may call it)"| program
    ui -->|"fallback: access token and payment signature"| credit
    ui -->|"access token and amount"| withdrawApi
    ui -->|"test dollars"| faucetApi
    boxApi -->|"verify token"| pollar
    credit -->|"verify token"| pollar
    withdrawApi -->|"verify token"| pollar
    credit -->|"credit_deposit"| program
    withdrawApi -->|"withdraw, only to the saver's own account"| program
    crank -->|"start_draw, draw, rearm_draw,<br/>fund_prize (sponsor prize)"| program
    phantom -->|"deposit and withdraw, signed by the saver"| program
    blink -->|"asks for the circle card and a deposit transaction"| joinAction
    blink -->|"deposit, signed by the visitor"| program
    program -->|"moves the box into the vault"| box
    program --> vault
    program --> records
    program -->|"reads the hashes of blocks A and B"| sysvar
    ui -->|"reads the DrawRecord and recomputes the winner"| records
```

| Part | Where | What it does |
|---|---|---|
| Solana program | `programs/luckysave` | Anchor 1.1.2, Rust. Holds the vault and every rule: deposits, deposit boxes, credits, withdrawals, prizes and the draw. |
| Web app | `app/` | Next.js 16 (App Router, TypeScript, Tailwind 4). Pages: `/` (landing), `/app` (dashboard), `/live` (live draw), `/draws` and `/draws/[round]` (past draws and **Verify this draw**), `/winners` (Winners wall), `/circles`, `/circles/new` and `/c/<id>` (Prize Circles). |
| Pollar layer | `app/components/PollarLayer.tsx` | `PollarProvider`, Google login, the saver's Solana address, the access token and `sendPayment`. |
| Server routes | `app/app/api/*` | `deposit-box` (opens a Google saver's deposit box), `sweep` (`sweep_deposit` for any box: no token needed), `credit` (the fallback), `withdraw` (for Google savers), `crank` (runs due draws and the sponsor prize), `faucet` (test dollars). They pay fees with the relayer key, with per-IP and hourly limits and SOL reserves. |
| Blinks | `app/app/actions.json`, `app/app/api/actions/join`, `app/lib/actions/` | The join-a-circle Solana Action (`@solana/actions` 1.6.6). It returns unsigned transactions and holds no keys. |
| Draw verifier | `app/lib/verifyDraw.ts` | The verification algorithm, tested against the program's test vector. |
| Spec | [`docs/SPEC.md`](docs/SPEC.md) | The contract between the program and the app. |

## On-chain design

Program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` on devnet, Anchor 1.1.2. Amounts are USDC base units (6 decimals). Each pool stores the mint it was created with; the program does not hard-code it.

### Accounts

| Account | Address | Holds |
|---|---|---|
| `Pool` (one prize circle) | PDA `["pool", pool_id as u64 LE]` | `authority`, `relayer`, `mint`, `vault`, `total_principal`, `prize_pot`, `draw_interval_secs`, `next_draw_at`, `status` (Open or Drawing), `target_slot`, `snapshot_total`, `round`, `last_winner`, `last_prize`, `creator`, `name` (1 to 32 bytes) and `savers` (up to 64). |
| `Saver` (inside `Pool`) | – | `owner`, `balance` (deposits plus prizes, 0 or at least 1 USDC), `total_won`, `fresh` (added since the last draw), `managed` (created by a sweep or credit for a Google saver). |
| Deposit box | PDA `["deposit", pool, owner]`, no data | Owns one USDC account, `ATA(deposit box, mint)`. Money waits there until `sweep_deposit` moves it into the vault, credited to `owner`. |
| Vault | `ATA(pool PDA, mint)` | All of the pool's USDC. Invariant: `vault ≥ total_principal + prize_pot`. |
| `CreditReceipt` | PDA `["receipt", pool, payment_id]` | One per credited fallback payment (`payment_id = sha256(payment signature)`), so it can never be credited twice. |
| `DrawRecord` | PDA `["draw", pool, round as u32 LE]` | `target_slot`, the slots and hashes of blocks A and B, `random`, `snapshot_total`, `ticket`, `winner_index`, `winner`, `prize`, `drawn_at`, and every saver's owner and weight at freeze time. |

### Instructions

| Instruction | Who can call it | What it does |
|---|---|---|
| `initialize_pool(pool_id, name, draw_interval_secs, relayer)` | anyone; the signer becomes `creator` and `authority` | Creates a prize circle: the pool and its vault. |
| `deposit(amount)` | the saver's wallet | Moves USDC into the vault (minimum 1 USDC). |
| `sweep_deposit(owner)` | anyone | Moves everything in `owner`'s deposit box into the vault, credited to `owner`. |
| `credit_deposit(owner, amount, payment_id)` | the pool's relayer | The fallback: credits a payment that already reached the vault, only if the vault holds that much unallocated USDC. |
| `withdraw(amount)` | the saver, or the relayer for a `managed` saver | Pays out only to `ATA(saver, mint)`. Fresh money goes first; the rest must be 0 or at least 1 USDC. |
| `fund_prize(amount)` | anyone | Adds to the prize pot (the sponsor prize uses it). |
| `start_draw()` | anyone, at or after `next_draw_at` | Freezes the weights and sets `target_slot = slot + 8`, or postpones when nobody is eligible. |
| `draw()` | anyone, once the slot is past `target_slot + 8` | Reads hashes A and B, picks the winner, adds the prize to their savings, writes the `DrawRecord`. |
| `rearm_draw()` | anyone, exactly when `draw` would fail with `DrawExpired` | Sets a new target slot. |
| `update_settings(...)` | the authority | Changes the schedule (60 seconds to 30 days) and rotates the relayer. |
| `sweep_unallocated(amount)` | the authority | Moves vault USDC that no saver can be credited for into the prize pot. No tokens leave the vault. |

### What the program guarantees, and the tests that check it

| Guarantee | Test in `programs/luckysave/tests/test_luckysave.rs` |
|---|---|
| Withdrawals go only to the saver's own token account. | `relayer_withdraws_only_to_the_owners_ata` |
| Nobody else can withdraw a saver's money; the server can never withdraw for Phantom savers. | `third_party_cannot_withdraw`, `relayer_cannot_withdraw_wallet_savers_even_when_the_authority_is_the_relayer` |
| Deposit-box money can only be credited to the box's owner, and anyone can sweep it. | `a_sweep_can_only_credit_the_owner_of_the_box`, `sweep_deposit_credits_the_box_owner_and_anyone_can_call_it` |
| The server cannot invent balances or credit a payment twice. | `credit_deposit_without_unallocated_funds_fails`, `credit_deposit_replayed_payment_id_is_rejected` |
| The saver list cannot change during a draw. | `drawing_blocks_deposits_withdrawals_and_credits` |
| Last-minute money does not count. | `a_deposit_made_since_the_last_draw_does_not_count_in_the_next_one` |
| The draw cannot be fed a fake block hash, and both blocks feed it. | `draw_rejects_a_fake_slot_hashes_account`, `both_slot_hashes_feed_the_random_number` |
| A visible result cannot be re-rolled while it can still be drawn. | `rearm_is_allowed_exactly_when_draw_fails_with_draw_expired` |
| A draw with no eligible money postpones instead of getting stuck. | `a_draw_with_no_held_money_is_postponed_instead_of_blocked` |
| A full pool (64 savers) still draws within the compute budget. | `pool_full_at_64_savers_and_a_full_draw_fits_the_compute_budget` |
| The draw is computed exactly as published. | `deterministic_draw_picks_expected_winner_and_writes_test_vector` (the app's verifier reproduces [`docs/draw-test-vector.json`](docs/draw-test-vector.json)) |

All arithmetic is checked, and the release build keeps overflow checks on.

## How Pollar is integrated

Pollar runs the money flow for savers who sign in with Google, through `@pollar/react` and `@pollar/core` **0.12.0** (pinned: older SDK versions stop working on 30 Nov 2026). The devnet demo uses Pollar's Test mode.

| What Pollar does | Where in our code |
|---|---|
| Google sign-in, which creates a Pollar-managed Solana account with no seed phrase | `app/components/PollarLayer.tsx`: `PollarProvider`, `usePollar().login({ provider: "google" })` |
| Payments with no gas for the saver: `sendPayment({ chain: "SOLANA", destination, amount, mint })`, with Pollar's gas wallet paying the fee. The destination is the saver's own deposit box. | `PollarLayer.tsx` (`sendUsdc`), called from `app/lib/actions.ts` |
| Access tokens, so our server knows who is asking | `PollarLayer.tsx` reads the session token and refreshes it before it expires |
| Server-side token check: `POST /v3/tokens/verify`, then `GET /v3/users` for the user's Solana wallet | `app/lib/server/pollar.ts` |

**The constraint we designed around.** Pollar-managed wallets can send payments but cannot sign custom program instructions, so a Google saver cannot call `deposit` or `withdraw` directly:

1. **Deposit into the saver's own box.** On the first deposit in a circle, `/api/deposit-box` (with the Pollar access token) creates the box's USDC account, paid by the relayer. The app then calls `sendPayment` to the box; Pollar pays the fee.
2. **Sweep it into savings.** `/api/sweep` calls `sweep_deposit(owner)`. No token is needed: the box's address decides who is credited. A payment that cannot be added yet (during a draw, under $1, or in a full circle) waits in the box, and the dashboard offers to finish it.
3. **Withdraw.** `/api/withdraw` verifies the token and signs `withdraw` with the relayer key. The program pays out only to the saver's own token account, and the relayer can act only for `managed` savers.
4. **Circles.** Because withdrawals need the relayer, Google saving is offered only in circles whose relayer is LuckySave's key.

**Fallback.** If Pollar refuses a program-owned address such as a deposit box, the app pays the relayer's forwarding address instead. `/api/credit` verifies the token, checks on-chain that the payment came from this saver, forwards it into the vault and calls `credit_deposit` in one transaction. This path serves the featured circle only.

```mermaid
sequenceDiagram
    actor Saver
    participant App as LuckySave app
    participant Pollar
    participant Box as Saver's deposit box (USDC)
    participant API as POST /api/sweep
    participant Program as LuckySave program
    Saver->>App: Continue with Google
    App->>Pollar: login with Google
    Pollar-->>App: session and managed Solana address
    Saver->>App: Save $2
    Note over App,Box: first deposit in this circle only: /api/deposit-box creates the box's USDC account
    App->>Pollar: sendPayment (2 USDC to the saver's deposit box)
    Pollar->>Box: USDC transfer, fee paid by Pollar's gas wallet
    App->>API: circle and saver address (no token needed)
    API->>Program: sweep_deposit(owner), fee paid by the relayer
    Program->>Program: move the whole box into the vault, credited to the box's owner
    Program-->>API: Deposited event (via 2)
    API-->>App: added, with the transaction signature
```

## Prize Circles and Blinks

**Prize Circles.** Every pool is a prize circle, and any group can create one: a family, friends, a savings club or a company team. Each circle has its own address, vault, savers (up to 64), prize pot, draws and `DrawRecord`s, and a circle's authority has no power over any other circle.

- **Create** at `/circles/new`. `initialize_pool` is permissionless; the signer becomes the creator. Creating needs a wallet such as Phantom, because Pollar wallets cannot sign program instructions. Google savers can join circles that use LuckySave's relayer.
- **Find** at `/circles`. Names are chosen by creators and are neither unique nor verified, so the app always shows a circle's number and creator next to its name.

**Blinks.** Each circle has one link, `https://luckysave-lovat.vercel.app/c/<id>`. The site's `actions.json` maps it to the circle's Solana Action, `/api/actions/join?pool=<id>`: `GET` returns the circle card (name, live stats, **Save 1 USDC**, **Save 5 USDC**, any amount), and `POST` returns an unsigned `deposit` transaction that the visitor's own wallet signs. A Blink saver is an ordinary wallet saver, so one Action serves every circle and holds no keys.

- Every circle page has a **Preview the blink** card, a minimal Actions client that runs the Action with Phantom.
- In WhatsApp or anywhere else, the link opens the circle page.
- We do not claim unfurling on X: Phantom has discontinued Blinks support, and Dialect's registry and dial.to appeared offline when we checked on 28 Nov 2026. Details in [docs/BLINKS.md](docs/BLINKS.md).

## Winners wall and sponsor-funded prizes

- **Winners wall** (`/winners`). Recent winners across every prize circle, read straight from the on-chain `DrawRecord`s. Each win opens its draw page, where anyone can re-run the verification, and the winner can share a proof card (WhatsApp, X or a copied link) whose link shows exactly how the winner was picked.
- **Sponsor-funded prizes.** Anyone, such as an employer, a community group or a brand, can add to a circle's prize with "Add to the prize pot" (the program's permissionless `fund_prize`). A sponsor can sign the gift with a public name, stored on-chain as a memo in the same transaction and shown on the circle page as plain, unverified text next to the paying wallet. On devnet the featured circle also gets a $1 sponsor prize from the server whenever its pot is empty, so every due draw has a prize. Savers' deposits are never used for prizes.

## Known limitations

- **Devnet only, with test tokens.** There is no lending yield yet; prizes are sponsor-funded test money.
- **Block B's producer can bias a draw** (see the FAQ). VRF is the upgrade path.
- **The first draw has no holding requirement**, so a last-moment deposit can still win round 1.
- **Google savers depend on the relayer** for withdrawals, and on Pollar for their keys and payments.
- **Money in a deposit box waits until a sweep succeeds.** Under $1 it needs a top-up; while the circle is full or drawing, it stays in the box. It can only ever become its owner's savings, but there is no instruction yet to send it back to the owner's wallet.
- **At most 64 savers per circle**, and anyone can create a circle with any name.
- **Server limits are per instance** (in memory): a shared store would make them global.
- **Not audited**, and the devnet program is upgradeable by the team's key.

## Local setup and tests

Tested with Rust 1.89.0 (pinned in `rust-toolchain.toml`), Solana CLI 3.1.10, Anchor CLI 1.1.2 and Node 24.

```bash
git clone https://github.com/gelftheshot/luckysave
cd luckysave

# Program: build, then run the tests (21 unit tests and 39 LiteSVM tests; they also rewrite docs/draw-test-vector.json)
anchor build
cargo test

# Web app
cd app
npm install
cp .env.example .env.local   # leave NEXT_PUBLIC_PROGRAM_ID and NEXT_PUBLIC_POOL_ID empty for demo mode
npm run dev                  # http://localhost:3000
npx vitest run               # 170+ tests: verifier, program client, server routes, Blinks, winners, sponsors
npm run lint && npx tsc --noEmit && npm run build
```

Without `NEXT_PUBLIC_PROGRAM_ID` and `NEXT_PUBLIC_POOL_ID`, the app runs on clearly labelled sample data. To run it against devnet (deploy, create the featured circle with `app/scripts/init-pool.mjs`, set the environment, fund the relayer and the faucet, set up Pollar and keep the crank running), follow [docs/OPERATIONS.md](docs/OPERATIONS.md). Secrets (`POLLAR_SECRET_KEY`, `RELAYER_SECRET_KEY`, optional `FAUCET_SECRET_KEY`) stay in `.env.local`, which git ignores.

After changing the program, run `anchor build` in the repo root, then `npm run sync-idl && npm run check-idl` in `app/`.

## Built during the hackathon

Everything in this repository was written during the Dev3pack Global Hackathon, in Addis Ababa at the Dev3pack Addis station. The commit history is at https://github.com/gelftheshot/luckysave/commits.

- **27 Nov (evening):** idea chosen, toolchain set up.
- **28 Nov:**
  - The Anchor program with its LiteSVM tests, and the Next.js app with Pollar sign-in, Phantom, the dashboard, the live draw, **Verify this draw** and the server routes.
  - An internal security review of the money flows, then fixes: a 1 USDC minimum with no dust left behind, the next-round rule, the `managed` flag (the server cannot touch Phantom savers), bounded draw schedules, and `sweep_unallocated` for stuck payments.
  - Hardening, part two: two-leader-window randomness and per-saver deposit boxes.
  - Prize Circles, the join-a-circle Blink, the devnet deployment and the live site, with the featured circle's sponsor prize.
- **29 Nov:** submitted.

We used AI coding assistants, which the hackathon rules allow. The full specification is [docs/SPEC.md](docs/SPEC.md); the sourced story is [docs/STORY.md](docs/STORY.md).
