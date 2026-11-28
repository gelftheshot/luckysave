<!--
README DRAFT, written Saturday 28 Nov 2026. Before it replaces README.md at the repo root:
1. Fill every {{PLACEHOLDER}}. PROGRAM_ID should be 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ (from Anchor.toml
   and declare_id!); confirm it is deployed on devnet. Also POOL_ID, POOL_ADDRESS, LIVE_URL, VIDEO_URL, BLINK_URL,
   INIT_POOL_COMMAND, the Circles details and the team.
2. When this was written, Prize Circles (program side, docs/SPEC.md "Prize circles") and the join Blink
   (app/api/actions/join) were in the working tree but uncommitted, and the circle page (/c/<id>) and the
   create-circle UI did not exist yet. Make "Solana Blinks and Prize Circles" and the on-chain tables match the
   final code, and cut anything that did not ship.
3. Confirm which Pollar deposit route is live: straight to the pool address, or through the forwarding address.
4. Fix the app before claiming these in public: "your chance" must use balance minus fresh money
   (app/components/Dashboard.tsx), and the app's $0.10 minimum must become 1 USDC to match the program.
5. Re-run the tests and the commands in "Local setup and tests". Recheck the Premium Bonds figures on nsandi.com.
6. Fix the relative links when moving this file to the repo root (docs/... paths are written for the root).
Delete this comment when done.
-->

# LuckySave

**Turning betting into saving.** Prize-linked savings in digital dollars on Solana: sign in with Google, save USDC, withdraw anytime, and win a weekly prize paid from the pool's yield, in a draw anyone can re-check.

| | |
|---|---|
| **Live demo (devnet)** | {{LIVE_URL}} |
| **Demo video (1:58)** | {{VIDEO_URL}} |
| **Program (devnet)** | [`{{PROGRAM_ID}}`](https://explorer.solana.com/address/{{PROGRAM_ID}}?cluster=devnet) |
| **Savings pool** | [`{{POOL_ADDRESS}}`](https://explorer.solana.com/address/{{POOL_ADDRESS}}?cluster=devnet) |
| **Tracks** | Pollar · Best DeFi App · Dev3pack Ethiopia · Best App Overall |

> **Status:** a working devnet demo with test dollars. On devnet the prize is simulated with `fund_prize`; on mainnet it would come from lending yield. A mainnet launch depends on licensing in each market.

## The problem

Betting keeps growing, and a ticket's price is spent whether it wins or not.

- Regulated lotteries and sports betting sold at least **US$441.1 billion** in FY2024 ([World Lottery Association, Annual Review 2025](https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025)).
- US state lottery ticket sales nearly doubled, from $52.8 billion in FY2008 to **$104.7 billion** in FY2024 ([US Census Bureau](https://census.gov/library/stories/2026/04/state-lottery-ticket-sales-soar.html)).
- In a 2026 GeoPoll mobile survey of 2,866 people in six African countries, **54% to 64%** said they had bet on football in the past 12 months ([GeoPoll](https://www.geopoll.com/blog/betting-africa-2026/)).
- In Brazil, a preliminary central bank estimate found that in August 2024 alone, about **5 million people in Bolsa Família (low-income welfare) households** sent R$3 billion (roughly US$540 million) to betting companies ([Banco Central do Brasil, Estudo Especial 119/2024](https://www.bcb.gov.br/conteudo/relatorioinflacao/EstudosEspeciais/EE119_Analise_tecnica_sobre_o_mercado_de_apostas_online_no_Brasil_e_o_perfil_dos_apostadores.pdf)).
- The Lancet Public Health Commission on gambling estimates that 80 million adults have a gambling disorder or problem gambling, and that commercial gambling is spreading fastest in lower- and middle-income countries ([The Lancet, via EurekAlert](https://www.eurekalert.org/news-releases/1062543)).

Prize-linked savings has a track record of reaching people who play the lottery and people who don't save:

- More than **22 million** people hold UK Premium Bonds ([NS&I, 18 Aug 2026](https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products)), a government-backed prize savings product offered since 1956.
- In its first year (2009), Michigan's **Save to Win** opened 11,666 accounts that saved $8.56 million. Of surveyed account holders, **56%** said they had not saved regularly before, and **59%** had spent money on the lottery in the previous six months ([Save to Win 2009 final report](https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf); self-reported by 6,027 respondents).
- In South Africa, people who chose First National Bank's prize-linked account raised their savings by about **1% of annual income**. Financially constrained people, and people with no other deposit account, were especially likely to join ([Cole, Iverson & Tufano, Management Science 2022](https://scholarsarchive.byu.edu/facpub/8970)).

Studies suggest that prize-linked savings attracts non-savers and lottery players and can move some lottery money into savings. The full fact sheet, with caveats for each number, is in [docs/STORY.md](docs/STORY.md).

## The solution

LuckySave is prize-linked savings in digital dollars. Savers sign in with Google (no seed phrase) or connect Phantom, and save USDC on Solana. The pool's yield funds a weekly prize. Deposits are never used for prizes, and savers can withdraw anytime, but only to their own account. Your chance equals your share of the money held since the last draw. The saver list and weights are frozen on-chain before the random value exists. The program picks the winner, nobody at LuckySave can choose it, and anyone can re-check it in the browser. Groups can run their own Prize Circles and share them as Solana Blinks.

### What is new, and what is not

Others have built prize-linked savings on a blockchain before us. [PoolTogether](https://chain.link/case-studies/pooltogether) has run on Ethereum since 2019, and [Tramplin](https://solanamobile.com/blog/solana-mobile-monolith-hackathon-winners-announced) turns SOL staking rewards into verifiable random prizes on Solana. LuckySave's contribution is the combination:

1. **A model with a track record** (Premium Bonds, Save to Win), brought to people who save in stablecoins.
2. **USDC savings with a Google account and no gas for the saver** (Pollar), instead of a crypto wallet and a seed phrase.
3. **Weights frozen on-chain before the random value exists**, with the winner recomputable in any browser.
4. **The next-round rule:** money counts only once it has been held through a draw, so a whale cannot drop in just before a draw.
5. **Prize Circles for any group**, shared through Solana Blinks.

### Why Solana

- **The program holds the money and runs the draw.** Savings sit in a vault owned by the program, and the rules for who can withdraw and how the winner is picked are public code.
- **Randomness from the chain itself.** The SlotHashes sysvar lets the program read the hash of a block that did not exist when the list was frozen, so the devnet draw needs no outside service. A VRF is the mainnet upgrade (see [Security](#security)).
- **Fees low enough to sponsor.** Pollar pays Google savers' fees, which only makes sense when fees are small and deposits can be a few dollars a week.
- **Blinks.** A transaction can travel as a link, so a circle can spread through a post or a group chat.

## Features

- **Google sign-in, no gas.** Pollar creates a Solana account with no seed phrase, and its gas wallet pays the fees for Google savers.
- **Phantom.** Wallet users sign `deposit` and `withdraw` themselves and pay Solana's network fee. The server can never withdraw for them.
- **Save and withdraw.** Save from 1 USDC and withdraw anytime. A partial withdrawal must leave either nothing or at least 1 USDC.
- **Your chance.** The dashboard shows your share of the money held since the last draw. <!-- TEAM: Dashboard.tsx currently divides balance by totalPrincipal; switch to (balance - fresh) / sum of weights before submitting. -->
- **Weekly prize and countdown.** The prize pot, the total saved, the number of savers and the time to the next draw.
- **Live draw.** The list freezes, a countdown runs in blocks, the winner is revealed, and the draw transaction links to Solana Explorer.
- **Verify this draw.** Recomputes the winner in your browser from the on-chain record and shows each step.
- **Past draws and history.** Every draw with its record, plus your own deposits, withdrawals and wins.
- **Prize Circles.** Any group can create its own named circle, with its own vault, savers, prize pot and draws. See [Solana Blinks and Prize Circles](#solana-blinks-and-prize-circles).
- **Solana Blinks.** One link per circle. In a Blink client, wallet users can save straight from the post.
- **Test dollars.** A devnet faucet for test USDC, plus a little SOL for Phantom users.
- **Plain-language errors.** Program errors appear as plain sentences.
- **Demo mode.** Without program or pool settings, the app runs on clearly labelled sample data.

## How it works

### The draw in plain words

1. **Saving.** Each saver has a balance. Money deposited since the last completed draw is *fresh* and does not count in the next draw. When a draw completes, all money counts. Before the very first draw, every deposit counts.
2. **Freeze.** When the draw time arrives, anyone can call `start_draw`. The program adds up every saver's weight, which is balance minus fresh money.
   - If the total weight is zero, the draw is postponed by one interval and all current savings start counting.
   - Otherwise the pool switches to *Drawing*. Deposits, credits, withdrawals and sweeps are now blocked. The program commits to a target slot 8 slots ahead, a few seconds away, whose hash does not exist yet.
3. **Randomness.** Once the target slot has passed, anyone can call `draw`. The program reads, from Solana's SlotHashes sysvar, the hash of the first slot at or after the target. It then computes `random = SHA-256(slot hash ‖ pool address ‖ round)`.
4. **Ticket.** The first 8 bytes of `random`, read as a little-endian number, modulo the total weight, give the ticket number.
5. **Winner.** In list order, each saver holds a range of ticket numbers as wide as their weight. Whoever holds the ticket wins, so a saver with weight 0 cannot win.
6. **Award.** The prize is added to the winner's savings, where it can be withdrawn like any deposit. All money becomes eligible for the next draw, the next draw is scheduled, and a `DrawRecord` account stores every input and output.
7. **Missed draw.** The SlotHashes sysvar keeps only about 512 recent slots. If nobody calls `draw` before the target's hash leaves that window, anyone can call `rearm_draw` to choose a new target slot. Rearming is allowed only after the old hash is gone, so nobody can re-roll a result while `draw` can still use it.

```mermaid
stateDiagram-v2
    [*] --> Open: initialize_pool
    Open --> Drawing: start_draw (weights frozen, target slot = now + 8)
    Open --> Open: start_draw when no money was held through a draw (postponed)
    Drawing --> Open: draw (winner picked, prize added, DrawRecord saved)
    Drawing --> Drawing: rearm_draw (only after the target hash left the window)
```

### Verify a draw yourself

The **Verify this draw** button on every draw page runs these steps in your browser (`app/lib/verifyDraw.ts`). To check by hand:

1. **Find the record.** Fetch the `DrawRecord` for round N: the PDA with seeds `["draw", pool, u32_le(N)]` under program `{{PROGRAM_ID}}`. Each draw page links to it.
2. **Check the weights.** The weights in `savers` must add up to `snapshot_total`.
3. **Recompute the random value.** Build the 68-byte preimage: `slot_hash` (32 bytes) ‖ the pool address (32 bytes) ‖ `round` as a 4-byte little-endian integer. `SHA-256(preimage)` must equal the stored `random`.
4. **Recompute the ticket.** Let `r` be the first 8 bytes of `random`, read as an unsigned 64-bit little-endian integer. `r mod snapshot_total` must equal the stored `ticket`.
5. **Find the winner.** Walk `savers` in stored order, keeping a running sum of weights. The winner is the first index whose running sum is greater than `ticket`. It must equal `winner_index`, and that saver's `owner` must equal `winner`.

**What this proves.** The winner follows from the frozen weights and the recorded block hash under the published rule. The program read that hash from the SlotHashes sysvar itself: `draw` checks the account's address and rejects a fake one. The draw transaction is on Explorer. The check does not prove that the validator who produced the target block had no influence over its hash (see [Known limitations](#known-limitations)).

**Worked example.** This is the test vector that the program's test suite writes to [`docs/draw-test-vector.json`](docs/draw-test-vector.json). The app's verifier test reproduces it exactly.

| Saver | Weight (USDC base units) | Ticket range |
|---|---|---|
| 0 | 1,000,000 | 0 to 999,999 |
| 1 | 2,500,000 | 1,000,000 to 3,499,999 |
| 2 | 4,000,000 | 3,500,000 to 7,499,999 |

The inputs are `slot_hash = 77043b27…363fc3a4`, `pool = 9NB9vdRewd9AKQG2TRdesiSAQNFf9eytgepsdzZ1ggBP` and `round = 1`. From them, `random = eb24287b…b9163956`, `r = 6,949,978,972,212,438,251` and `ticket = r mod 7,500,000 = 4,938,251`, so **saver 2 wins**.

The same check in Python, with no dependencies:

```python
import hashlib

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

def b58decode(s):
    n = 0
    for ch in s:
        n = n * 58 + B58.index(ch)
    return n.to_bytes(32, "big")  # a Solana address is 32 bytes

def recompute(slot_hash_hex, pool, round_no, weights):
    preimage = bytes.fromhex(slot_hash_hex) + b58decode(pool) + round_no.to_bytes(4, "little")
    random = hashlib.sha256(preimage).digest()
    ticket = int.from_bytes(random[:8], "little") % sum(weights)
    running = 0
    for index, weight in enumerate(weights):
        running += weight
        if running > ticket:
            return random.hex(), ticket, index

print(recompute(
    "77043b27742df21a484337418d555f7f229872a2f7825acce7aa27a8363fc3a4",
    "9NB9vdRewd9AKQG2TRdesiSAQNFf9eytgepsdzZ1ggBP",
    1,
    [1_000_000, 2_500_000, 4_000_000],
))
# ('eb24287b0d497360939faf1d31982a5ace1c681e26221fc1766674ebb9163956', 4938251, 2)
```

## Architecture

```mermaid
flowchart LR
    subgraph browser["Saver's browser"]
        ui["LuckySave web app<br/>(Next.js)"]
        sdk["Pollar SDK<br/>@pollar/react 0.12.0"]
        phantom["Phantom wallet"]
    end

    subgraph api["Next.js API routes"]
        credit["POST /api/credit"]
        withdrawApi["POST /api/withdraw"]
        crank["GET or POST /api/crank"]
        joinAction["GET or POST /api/actions/join<br/>(Solana Action)"]
    end

    pollar["Pollar servers<br/>Google sign-in, token check,<br/>gas wallet pays fees"]
    blink["Blink on X or dial.to<br/>(visitor's wallet)"]

    subgraph devnet["Solana devnet"]
        program["LuckySave program<br/>(Anchor)"]
        vault[("Pool PDA and<br/>USDC vault")]
        records[("CreditReceipt and<br/>DrawRecord PDAs")]
        sysvar["SlotHashes sysvar"]
    end

    ui --> sdk
    sdk -->|"Google sign-in"| pollar
    sdk -->|"sendPayment: USDC to the pool address"| vault
    ui -->|"access token and payment signature"| credit
    ui -->|"access token and amount"| withdrawApi
    credit -->|"verify token"| pollar
    withdrawApi -->|"verify token"| pollar
    credit -->|"credit_deposit"| program
    withdrawApi -->|"withdraw, only to the saver's own account"| program
    crank -->|"start_draw, draw, rearm_draw"| program
    phantom -->|"deposit and withdraw, signed by the saver"| program
    blink -->|"asks for the circle card and a deposit transaction"| joinAction
    blink -->|"deposit, signed by the visitor"| program
    program --> vault
    program --> records
    program -->|"reads the target block's hash"| sysvar
    ui -->|"reads the DrawRecord and recomputes the winner"| records
```

| Part | Where | What it does |
|---|---|---|
| Solana program | `programs/luckysave` | Anchor 1.1.2, Rust. Holds the vault and every rule: deposits, credits, withdrawals, the draw. |
| Web app | `app/` | Next.js 16 (App Router, TypeScript, Tailwind 4). Pages: `/` (landing), `/app` (dashboard), `/live` (live draw), `/draws` and `/draws/[round]` (past draws and **Verify this draw**). |
| Pollar layer | `app/components/PollarLayer.tsx` | `PollarProvider`, Google login, the saver's Solana address, the access token and `sendPayment`. |
| Relayer API | `app/app/api/*` | `credit` (credits a Pollar deposit), `withdraw` (withdraws for a Pollar saver), `crank` (runs `start_draw`, `draw` or `rearm_draw` when due), `faucet` (devnet test dollars). These routes sign with the relayer key. They use `@solana/web3.js` 1.98 and the Anchor client `@anchor-lang/core` 1.1.2. |
| Blinks | `app/app/actions.json`, `app/app/api/actions/join`, `app/lib/actions/` | The join-a-circle Solana Action, built with `@solana/actions` 1.6.6. It returns unsigned transactions and holds no keys. |
| Draw verifier | `app/lib/verifyDraw.ts` | The verification algorithm above, tested against the program's test vector. |
| Spec | [`docs/SPEC.md`](docs/SPEC.md) | The contract between the program and the app. |

## On-chain design

Program `{{PROGRAM_ID}}` on devnet, written with Anchor 1.1.2. Amounts are USDC base units (6 decimals). The program does not hard-code the mint: each pool stores the mint it was created with. On devnet that is Circle's devnet USDC, `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`.

<!-- TEAM: re-sync these tables with docs/SPEC.md after the last program change. -->

### Accounts

| Account | Address | Holds |
|---|---|---|
| `Pool` (one prize circle) | PDA `["pool", pool_id as u64 LE]` | `authority`, `relayer`, `mint`, `vault`, `total_principal`, `prize_pot`, `draw_interval_secs`, `next_draw_at`, `status` (Open or Drawing), `target_slot`, `snapshot_total`, `round`, `last_winner`, `last_prize`, `creator`, `name` (1 to 32 bytes) and `savers` (up to 64). Fixed-size fields come first, so `creator` sits at byte offset 238 for `memcmp` filters. |
| `Saver` (inside `Pool`) | – | `owner`; `balance` (deposits plus prizes won, always 0 or at least 1 USDC); `total_won`; `fresh` (money added since the last draw, which does not count in the next one); `managed` (true if the relayer created this entry for a Google saver). |
| Vault | `ATA(pool PDA, mint)` | All of the pool's USDC. Invariant: `vault ≥ total_principal + prize_pot`. |
| `CreditReceipt` | PDA `["receipt", pool, payment_id]` | `pool`, `owner`, `amount`, `payment_id = sha256(payment signature)`, `credited_at`. Its existence means the payment was credited. |
| `DrawRecord` | PDA `["draw", pool, round as u32 LE]` | `target_slot`, `hash_slot`, `slot_hash`, `random`, `snapshot_total`, `ticket`, `winner_index`, `winner`, `prize`, `drawn_at`, and `savers`: each saver's owner and weight at freeze time, in order. |

### Instructions

| Instruction | Who can call it | What it does |
|---|---|---|
| `initialize_pool(pool_id, name, draw_interval_secs, relayer)` | anyone; the signer becomes the circle's `creator` and `authority` | Creates a prize circle: the pool and its USDC vault. The name is trimmed and must be 1 to 32 bytes. The first draw is due one interval later. |
| `deposit(amount)` | the saver's own wallet | Moves USDC from the saver's account into the vault (minimum 1 USDC). |
| `credit_deposit(owner, amount, payment_id)` | the pool's relayer only | Credits a Pollar payment that already reached the vault. It fails unless the vault holds at least `amount` of unallocated USDC, and the `CreditReceipt` blocks a second credit for the same payment. |
| `withdraw(amount)` | the saver, or the relayer for a `managed` saver | Pays out only to `ATA(saver, mint)`. Fresh money goes first, and the remaining balance must be 0 or at least 1 USDC. |
| `fund_prize(amount)` | anyone | Adds to the prize pot. On devnet this simulates yield. |
| `start_draw()` | anyone, at or after `next_draw_at` | Needs a prize and at least one saver. Freezes the weights and sets `target_slot = current slot + 8`, or postpones the draw if no money was held through the last one. |
| `draw()` | anyone, after `target_slot` | Reads SlotHashes, picks the winner, adds the prize to the winner's savings and writes the `DrawRecord`. |
| `rearm_draw()` | anyone, once the target's hash has left the SlotHashes window and 400+ slots have passed | Sets a new target slot. |
| `update_settings(draw_interval_secs?, relayer?, next_draw_at?)` | the authority | Sets the schedule (draw interval between 60 seconds and 30 days, next draw at most 30 days ahead) and rotates the relayer. |
| `sweep_unallocated(amount)` | the authority | Moves vault USDC that no saver can be credited for, such as a payment below the minimum, into the prize pot. No tokens leave the vault. |

### Constants, errors and events

- **Constants:**
  - `MAX_SAVERS = 64`
  - `MAX_NAME_LEN = 32` (bytes)
  - `MIN_DEPOSIT = 1 USDC`
  - draw interval from 60 seconds to 30 days
  - `DRAW_DELAY_SLOTS = 8`
  - `REARM_AFTER_SLOTS = 400`
- **Errors (6000 to 6018, each with a plain message):** `PoolFull`, `DrawInProgress`, `DrawNotReady`, `NoPrize`, `NoSavers`, `TargetSlotNotReached`, `DrawExpired`, `RearmNotAllowed`, `InsufficientBalance`, `SaverNotFound`, `Unauthorized`, `UnallocatedFundsMissing`, `AmountTooSmall`, `MathOverflow`, `InvalidSlotHashes`, `InvalidDrawInterval`, `NextDrawTooFar`, `RemainderTooSmall`, `InvalidName`.
- **Events:** `Deposited`, `Withdrawn`, `PrizeFunded`, `DrawStarted`, `DrawCompleted`, `DrawPostponed`, `UnallocatedSwept`.

## How Pollar is integrated

Pollar runs the whole money flow for savers who sign in with Google. We use `@pollar/react` and `@pollar/core` **0.12.0**, pinned because older SDK versions stop working on 30 Nov 2026. On devnet the app runs in Pollar's Test mode.

| What Pollar does | Where in our code |
|---|---|
| Google sign-in, which creates a Pollar-managed Solana account with no seed phrase | `app/components/PollarLayer.tsx`: `PollarProvider`, `usePollar().login({ provider: "google" })` and the user's Solana wallet address |
| Gasless USDC payments: `sendPayment({ chain: "SOLANA", destination, amount, mint })`, with Pollar's gas wallet paying the fee | `PollarLayer.tsx` (`sendUsdc`), called from `app/lib/actions.ts` |
| Access tokens, so our server knows who is asking | `PollarLayer.tsx` reads the session token and refreshes it before it expires |
| Server-side token check: `POST /v3/tokens/verify`, then `GET /v3/users` to find the user's Solana wallet | `app/lib/server/pollar.ts` |

**The constraint we designed around.** Pollar-managed wallets can send payments, but they cannot sign custom Solana program instructions. A Google saver therefore cannot call `deposit` or `withdraw` directly. Instead:

1. **Deposit.** The app calls `sendPayment` to send USDC to the pool's address, which lands in the vault, with the fee paid by Pollar. It then posts the Pollar access token and the payment signature to `/api/credit`. The server verifies the token with Pollar and fetches the payment transaction. It checks that the payment moved USDC from this saver's address into the vault, then calls `credit_deposit(owner, amount, sha256(signature))`.
2. **The program keeps the server honest.** `credit_deposit` fails unless the vault really holds that much unallocated USDC, and the `CreditReceipt` account means the same payment can never be credited twice.
3. **Withdraw.** The app posts the access token and amount to `/api/withdraw`. The server verifies the token and signs `withdraw` for that saver with the relayer key. The program pays out only to the saver's own token account, so even our server cannot send the money anywhere else. The relayer can act only for savers it credited (`managed`), never for Phantom savers.
4. **Circles.** The relayer is what credits and withdraws for Google savers. In Prize Circles, Google saving is therefore offered only in circles whose relayer is LuckySave's key.

If Pollar refuses an off-curve (PDA) destination, the app falls back to a forwarding address: the payment goes to the relayer's account, and the server moves it into the vault in the same transaction as the credit. <!-- TEAM: state which route the live deployment uses: {{POLLAR_DEPOSIT_ROUTE}} -->

```mermaid
sequenceDiagram
    actor Saver
    participant App as LuckySave app
    participant Pollar
    participant Vault as Pool vault (USDC)
    participant API as POST /api/credit
    participant Program as LuckySave program
    Saver->>App: Continue with Google
    App->>Pollar: login with Google
    Pollar-->>App: session and managed Solana address
    Saver->>App: Save $5
    App->>Pollar: sendPayment (5 USDC to the pool address)
    Pollar->>Vault: USDC transfer, fee paid by Pollar's gas wallet
    App->>API: access token and payment signature
    API->>Pollar: POST /v3/tokens/verify
    Pollar-->>API: user and Solana address
    API->>API: fetch the payment and check it moved USDC from this saver to the vault
    API->>Program: credit_deposit(owner, amount, sha256(signature))
    Program->>Program: check unallocated USDC in the vault and create the CreditReceipt
    Program-->>API: Deposited event
    API-->>App: credited, with the transaction signature
```

**Pollar dashboard setup (Test mode, devnet):**

1. Enable Solana under Wallets > Settings.
2. Add the devnet USDC mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` under Wallets > Tokens, with sponsored transfers on.
3. Add the site's origins under Developers > Websites.
4. Fund the gas wallet with devnet SOL.
5. Put the publishable key in `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` and the secret key in `POLLAR_SECRET_KEY`.

## Solana Blinks and Prize Circles

<!-- TEAM: written from docs/SPEC.md ("Prize circles") and the uncommitted join Action. Confirm that the circle page
(/c/<id>) and the create-circle UI shipped, fill the placeholders, and cut what did not ship. -->

### Prize Circles

Every pool is a prize circle, and any group can create one: a family, friends, a class or a company. Each circle has:

- its own address, vault and savers (up to 64)
- its own prize pot, draws and `DrawRecord`s

Circles run under the same rules, and their draws can be verified the same way. A circle's authority has no power over any other circle.

- **Create.** `initialize_pool(pool_id, name, draw_interval_secs, relayer)` is permissionless. The signer becomes the circle's `creator` and `authority`, and chooses its draw interval and relayer.
  - New circles use a random 64-bit `pool_id`.
  - The name must be 1 to 32 bytes after trimming; otherwise the program returns `InvalidName`.
  - Creating a circle is a wallet-signed instruction, so it needs a wallet such as Phantom. Pollar-managed wallets cannot sign program instructions.
  - {{CIRCLE_CREATE_FLOW}}
- **Find.** The app lists circles with `getProgramAccounts` on the Pool account type. To show the circles a wallet created, it adds a `memcmp` filter on `creator` at byte offset 238.
- **Names are labels, not identities.** Names are neither unique nor verified, so the app identifies a circle by its address and shows its creator.
- **Prize.** The prize comes from the yield on the circle's own savings, which is simulated on devnet. `fund_prize` is open to anyone, so a sponsor such as an employer can add to a circle's prize.
- **Who can save where.** Wallet savers are safe in any circle: only they can withdraw, and only to their own account. Google savers rely on the circle's relayer, so LuckySave offers Google saving only in circles whose relayer is its own key (see [Known limitations](#known-limitations)). <!-- TEAM: confirm the app enforces this. -->

### Solana Blinks

Each circle has one link, `{{LIVE_URL}}/c/<pool_id>`. The site's `actions.json` maps that link to the circle's Solana Action, `/api/actions/join?pool=<pool_id>`.

- **`GET`** returns the circle's card: its name, live stats, preset **Save N USDC** buttons and a field for any other amount.
- **`POST`** with the visitor's account returns an unsigned `deposit` transaction for their wallet to sign. The visitor is the fee payer.

A Blink saver is therefore an ordinary wallet saver: only they can withdraw, and only to their own token account. That is why one Action can serve every circle. It holds no keys.

Where the link shows up:

- **On X:** a Blink-enabled wallet extension unfurls it into the card, and wallet users save straight from the post.
- **Anywhere else, including WhatsApp:** it opens the circle's page, where Google savers can sign in and save in circles that use LuckySave's relayer. Any Action can also be opened in a Blink viewer such as dial.to.

The Action sends the headers the Actions spec requires: CORS, `X-Action-Version` (2.2) and `X-Blockchain-Ids` (devnet). The code is in `app/app/actions.json/route.ts`, `app/app/api/actions/join/route.ts` and `app/lib/actions/`.

## Security

### What the program guarantees

| Guarantee | How | Test (`programs/luckysave/tests/test_luckysave.rs`) |
|---|---|---|
| Withdrawals go only to the saver's own token account. | `withdraw` accepts only `ATA(saver_owner, mint)` as the destination. | `relayer_withdraws_only_to_the_owners_ata` |
| Nobody else can withdraw a saver's money. | The signer must be the owner, or the relayer for a `managed` saver. | `third_party_cannot_withdraw` |
| The server cannot touch Phantom savers. | `managed` is set only on entries created by `credit_deposit`, and a deposit signed by the owner clears it. | `relayer_cannot_withdraw_wallet_savers_even_when_the_authority_is_the_relayer`, `only_savers_created_by_a_credit_are_managed` |
| The server cannot invent balances. | `credit_deposit` requires `vault ≥ total_principal + prize_pot + amount`. | `credit_deposit_without_unallocated_funds_fails` |
| A payment is credited at most once, and only by the relayer. | The `CreditReceipt` PDA is keyed by `sha256(payment signature)` and created with `init`. The pool checks `has_one = relayer`. | `credit_deposit_replayed_payment_id_is_rejected`, `credit_deposit_requires_the_relayer` |
| Principal and the prize pot cannot leave the vault except through a saver's own withdrawal. | `withdraw` is the only outgoing transfer, and it is capped by the saver's balance. `sweep_unallocated` moves no tokens; it only reclassifies money above `total_principal + prize_pot`. | `sweep_unallocated_moves_stuck_payments_into_the_prize_pot` |
| The saver list cannot change during a draw. | While the pool is Drawing, deposits, credits, withdrawals and sweeps fail with `DrawInProgress`. | `drawing_blocks_deposits_withdrawals_and_credits` |
| Last-minute money does not count. | Weight = balance − fresh. Fresh money resets only when a draw completes, and withdrawals take fresh money first. | `a_deposit_made_since_the_last_draw_does_not_count_in_the_next_one`, `credits_are_fresh_and_withdrawals_take_fresh_money_first` |
| The draw cannot be fed a fake block hash. | The SlotHashes account is checked by address. | `draw_rejects_a_fake_slot_hashes_account` |
| A visible result cannot be re-rolled while it can still be drawn. | `rearm_draw` works only after the target's hash has left the window. | `draw_uses_the_slot_hash_window_and_rearm_recovers_an_expired_draw` |
| Draws cannot be chained or stuck. | The interval is at least 60 seconds, so a finished draw cannot restart in the same transaction. A draw with no eligible money postpones instead of failing. | `a_finished_draw_cannot_be_restarted_in_the_same_transaction`, `a_draw_with_no_held_money_is_postponed_instead_of_blocked`, `a_draw_completes_with_the_longest_interval` |
| No dust squatting. | Deposits start at 1 USDC, and a partial withdrawal must leave 0 or at least 1 USDC. | `deposit_below_minimum_fails`, `withdrawals_cannot_leave_dust_behind` |
| A full pool still draws. | A draw over 64 savers fits Solana's compute budget. | `pool_full_at_64_savers_and_a_full_draw_fits_the_compute_budget` |
| Circles are independent. | Each circle is its own PDA with its own vault, and every instruction checks the pool's seeds and its `has_one` links to vault, mint, relayer or authority. | `anyone_can_create_a_named_circle_and_circles_are_independent` |
| Admin powers are narrow and bounded. | Only the authority can call `update_settings` and `sweep_unallocated`, and the schedule stays between 60 seconds and 30 days. | `update_settings_is_authority_only`, `update_settings_rejects_out_of_range_schedules`, `initialize_pool_rejects_out_of_range_draw_intervals` |
| The draw is computed exactly as published. | The randomness, ticket and winner walk live in `src/randomness.rs` and are tested against an independent SHA-256. A fixed draw writes the test vector that the app must reproduce. | `deterministic_draw_picks_expected_winner_and_writes_test_vector` |

All arithmetic is checked, and the release build keeps overflow checks on.

### Known limitations

- **Devnet yield is simulated.** On devnet the prize pot is filled with `fund_prize`. On mainnet, the vault's USDC would be supplied to a lending protocol and the interest routed to the prize pot. That integration is not built yet, and it adds lending-protocol risk.
- **Slot-hash randomness can be influenced by validators.** The leader of the target slot can skip it or influence its hash. Whoever calls `start_draw` can also pick a moment when the target slot belongs to a friendly validator. No saver and nobody at LuckySave can choose the winner, but a colluding validator could bias it. The upgrade path is a VRF oracle (for example MagicBlock VRF) on mainnet.
- **Withheld draws can be re-rolled.** Once the target block exists, anyone can compute the winner off-chain. If nobody calls `draw` within the SlotHashes window (about 512 slots, roughly 3.5 minutes), `rearm_draw` picks a new target. Mitigation: `draw` is permissionless, the live page calls it automatically, and `/api/crank` can run on a schedule.
- **The first draw has no holding requirement.** Before draw 1, every deposit counts, so a last-moment deposit can still win round 1.
- **The relayer is trusted for Google savers.** It can withdraw a managed saver at any time while the pool is open, for example just before a draw, though the money still goes only to that saver's account. The authority can rotate the relayer. Phantom savers are not affected.
- **The authority's powers.** It can change the schedule within the bounds above, rotate the relayer and sweep unallocated funds into the prize pot, so pending payments should be credited before a sweep. It can never move principal or the prize pot out of the vault.
- **Anyone can create a circle with any unused `pool_id`.** Someone can take an id first, so that creating it fails; new circles therefore use random ids. The app's default circle comes from `NEXT_PUBLIC_POOL_ID`. Initialize it right after deploying, and confirm its authority, relayer and mint before enabling deposits.
- **Look-alike names.** A creator can pick any name, including another circle's name or "LuckySave". A name is display text, never proof of who runs a circle.
- **In someone else's circle, Google savers trust its creator.** The creator chooses the relayer, can rotate it and can sweep unallocated money. A Google payment sits unallocated in the vault until `/api/credit` credits it. So LuckySave offers Google saving only in circles whose relayer is its own key, and credits payments immediately. Wallet savers are not affected.
- **Capacity.** At most 64 savers per pool.
- **Not audited.** Smart-contract risk and USDC issuer or depeg risk remain, and on mainnet so would lending-protocol risk. Prizes come only from yield, and deposits are never used for prizes, but no savings product is risk-free.
- **Licensing.** In most places a prize draw that requires a deposit is regulated as a lottery unless a law exempts it. A mainnet launch depends on licensing in each market. In Ethiopia, the National Bank of Ethiopia's July 2026 notice restricts virtual-asset transactions, stablecoins included, unless the NBE authorizes them ([summary](https://www.afriwise.com/blog/ethiopias-virtual-asset-ban-explained-what-the-nbes-july-2026-notice-actually-covers)), so a launch there would wait for regulatory approval. This devnet demo uses test tokens with no real value.

## Local setup and tests

**Tested with:**

- Rust 1.89.0 (pinned in `rust-toolchain.toml`)
- Solana CLI 4.4.1
- Anchor CLI 1.1.2
- Node 24

```bash
git clone https://github.com/gelftheshot/luckysave
cd luckysave

# Program: build, then run the LiteSVM tests (they also rewrite docs/draw-test-vector.json)
anchor build
cargo test

# Web app
cd app
npm install
cp .env.example .env.local   # leave NEXT_PUBLIC_PROGRAM_ID and NEXT_PUBLIC_POOL_ID empty for demo mode
npm run dev                  # http://localhost:3000
npm test                     # verifier and program-client tests (the verifier must reproduce the test vector)
npm run lint && npm run build
```

**Run it against devnet:**

1. Deploy the program with `solana config set --url devnet`, then `anchor deploy --provider.cluster devnet`.
2. Create the app's default circle with `initialize_pool(pool_id, name, draw_interval_secs, relayer)`. Use a random `pool_id`, and set `relayer` to the public key of `RELAYER_SECRET_KEY`: {{INIT_POOL_COMMAND}}
3. In `app/.env.local`, set:
   - `NEXT_PUBLIC_PROGRAM_ID`, `NEXT_PUBLIC_POOL_ID` and `NEXT_PUBLIC_RPC_URL`
   - `NEXT_PUBLIC_USDC_MINT`
   - `NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY` and `POLLAR_SECRET_KEY`
   - `RELAYER_SECRET_KEY`, and optionally `FAUCET_SECRET_KEY`

   Secrets stay in `.env.local`, which git ignores.
4. Fund the relayer with devnet SOL; it pays for credits, withdrawals, draws and record rent. Fund the faucet wallet with devnet USDC from faucet.circle.com.
5. Set up Pollar as described in [How Pollar is integrated](#how-pollar-is-integrated).
6. Optionally, call `GET /api/crank` on a schedule so that draws start and finish without anyone watching.

After changing the program, run `anchor build` in the repo root, then `npm run sync-idl && npm run check-idl` in `app/`.

## Built during the hackathon

Everything in this repository was written during the Dev3pack Global Hackathon, starting on **27 Nov 2026**. The commit history is at https://github.com/gelftheshot/luckysave/commits.

- **27 Nov:** idea chosen (evening) and toolchain set up.
- **27 to 28 Nov:**
  - The Anchor program and its LiteSVM tests.
  - The Next.js app, with Pollar sign-in, Phantom, the dashboard, the live draw, **Verify this draw** and the relayer routes.
- **28 Nov:** a security review of the money flows, then fixes for the five issues it found:
  - **Dust savers filling the pool:** a 1 USDC minimum, with no dust left behind.
  - **A whale depositing just before a draw:** the next-round rule.
  - **The server removing wallet savers from a draw:** the `managed` flag.
  - **Unbounded draw timing:** a schedule between 60 seconds and 30 days.
  - **Stuck Pollar payments:** `sweep_unallocated` moves them into the prize pot.
- **28 Nov:**
  - Devnet deployment {{DEPLOY_TIME}}.
  - Prize Circles in the program (named, independent circles), the join-a-circle Blink, and {{CIRCLES_UI_STATUS}}.
  - First savers on devnet: {{N_SAVERS}} people saved {{TEST_DOLLARS}} test dollars.
- **29 Nov:** submitted.

We used AI coding assistants, which the hackathon rules allow.

## Team

Built in Addis Ababa, at the Dev3pack Addis station.

| Name | Role | Links |
|---|---|---|
| {{NAME}} | {{ROLE}} | {{GITHUB_OR_X}} |

{{WHY_US: one or two sentences, in your own words, on why this team is building prize-linked savings.}}

## License

{{LICENSE}}. Add a `LICENSE` file at the repo root; the hackathon requires open source.
