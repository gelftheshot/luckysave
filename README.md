# LuckySave

**LuckySave is prize-linked savings on Solana: sign in with Google, save digital dollars, and one saver wins each draw's prize, in draws anyone can verify; your deposit is never used for prizes.** It is for people who spend on chance but don't save regularly, starting from a Google account, and, through [Fair Grants](#pillar-2-fair-grants), for sponsors who hand out grants by a draw anyone can check. It is live on Solana devnet: an Anchor (Rust) program used by a Next.js app, with test dollars, built for the Dev3pack Global Hackathon.

## Try it

| | |
|---|---|
| **Live app (devnet)** | **https://luckysave-lovat.vercel.app** |
| **Demo video (2 min)** | {{VIDEO_URL}} ([transcript](docs/VIDEO-TRANSCRIPT.md)) |
| **Program** | [`2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet) |
| **Featured circle** | "LuckySave Global", id `14404972323098870850`, [`8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd`](https://explorer.solana.com/address/8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd?cluster=devnet), a draw due every 10 minutes |
| **Relayer (server key)** | [`8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68`](https://explorer.solana.com/address/8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68?cluster=devnet) |
| **Token** | Circle's devnet USDC, `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |

1. **Continue with Google.** Pollar creates your account: no wallet app, no seed phrase.
2. **Get test dollars.** The faucet sends $2 of devnet USDC. It is test money with no real value.
3. **Save $1 or $2.** "Your chance" shows when the money counts: from the draw after next (before the first draw, at once).
4. **Watch a draw** on `/live`, browse recent wins on `/winners`, and press **Verify this draw** on any of them.

**Using Phantom instead?** Switch it to devnet first: Settings > Developer Settings > Testnet Mode, then choose Solana Devnet. For a Phantom wallet with almost no SOL, the faucet also adds 0.05 devnet SOL for fees while it can spare it.

**No wallet and no sign-in needed for these:**

- **[Try to cheat](https://luckysave-lovat.vercel.app/try-to-cheat):** six real attacks against the live program, each refused with the program's own error ([below](#try-to-cheat)).
- **Live numbers:** savers, circles, draws, dollars saved and prizes paid, read from the chain, and a public feed of recent deposits, draws and prizes on `/live`. Each transaction shows a green **Confirmed** badge that opens it on Solana Explorer.
- **Draws:** `/live` for the next one, `/winners` for recent wins, and **Verify this draw** on any of them. If a draw is due when you open `/live`, the page runs it while you watch; the site's server pays the network fees.
- **[Fair Grants](#pillar-2-fair-grants):** `/grants` lists the grant draws on devnet. ["Study grants (demo)"](https://luckysave-lovat.vercel.app/grants/5z4SZu4mNRyBBkAu5zYLfh9zmSKs2F6Yi45zir7biXea) is finished (10 applicants, 3 recipients paid), with **Verify** and a **Tamper test**. ["Builder grants"](https://luckysave-lovat.vercel.app/grants/38LfxdUCbhLCgPrG8DzsiyvVhX478AeGo4BUwmLwGsLn) is open until Sunday 29 Nov, 14:03 UTC: apply with Google, no wallet needed.

## For judges: Dev3pack requirements and where to check them

| Requirement | Where to check it (strongest evidence first) |
|---|---|
| **Deployed program** (Anchor or native Rust) | [`2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` on Solana Explorer (devnet)](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet). Anchor 1.1.2 (Rust): [`programs/luckysave/src/`](programs/luckysave/src/). |
| **Used in the core flow** | Saving, withdrawing, draws and grants all go through the program: [`deposit`](https://explorer.solana.com/tx/t4AzZeq4BjhAVBLrB6MbnmPAWV7tPyPGovHRQr6CHrbjS7HcjHs23ZqYSpmBvN5rW3sWJNvz79LGFv7gNtfQdiL?cluster=devnet), [`sweep_deposit`](https://explorer.solana.com/tx/9HLWbBAi5sCq9YgYKKLnxFoJ6v8hGL8hdiFjwx5irLHqgkZW9aMNZAXM29GDd5rH1SmAuYTUWCobiFN9pYFVn2Z?cluster=devnet) (a deposit box, the route Google deposits take; here a demo wallet paid the box), [`withdraw`](https://explorer.solana.com/tx/3NnJ53RCwscPB8q6zu8GDXNzhesAbco1jszT4qSxESFd9Yy2Zoa9A5iRYCds619Nro9rHgJT1pVNXthTZtMKkAav?cluster=devnet), [`start_draw`](https://explorer.solana.com/tx/4JHcfiBzFpyWr9nCSkDPfQF4tzo2havkduorw33wtsNzHJoufL6VqDvmDgAmUBaUebTSCUvVP2qvFaXzXGjvDpw1?cluster=devnet) and [`draw`](https://explorer.solana.com/tx/2YfC8QXLoDncsJxphwtpAr9XMwAV71ausS3bFeJa6Jpf7sdwxAX1vrwVE4u8z4pS98jinxqWarNbuwLn66zhMvob?cluster=devnet) ([verified in the browser](https://luckysave-lovat.vercel.app/c/6853354726502551537/draws/1)), and Fair Grants' list [lock](https://explorer.solana.com/tx/3YadfBCKD8HmNvoJpNzuDCh8me4CsFL1tGAszNn86J8PgE7amU3UxsmXopb18dYMVMPfTLUrZVZguMVZbMdv5DDt?cluster=devnet), [pick](https://explorer.solana.com/tx/2N6zn7FCM8QyEUE8LGjqFDsvs5sYuq9PVaJf1HqzSjP2JGt2PVFPux7jmWQU3KSUxuG4MnC6RjZmxot8qoDvJy6K?cluster=devnet) and [payments](https://explorer.solana.com/tx/EuNuWY85Dats2sMbBwr4zeTNEKHR5RYxGQiqYhGeHcRiJ8B3HWXiGjXbhcborx8YngLyTzSVvx7tXXCPV5xvW8f?cluster=devnet) ([verified](https://luckysave-lovat.vercel.app/grants/5z4SZu4mNRyBBkAu5zYLfh9zmSKs2F6Yi45zir7biXea)). All are in [`docs/PROOF.md`](docs/PROOF.md). The builders ran them (scripts in `app/scripts/`, demo wallets and the live site's own routes), so none came from outside users; the live app is open to anyone. |
| **Wallet support** | Phantom via `@solana/wallet-adapter` (`PhantomWalletAdapter` in [`app/components/Providers.tsx`](app/components/Providers.tsx)) and Google sign-in via Pollar, which creates the saver's Solana wallet ([`app/components/PollarLayer.tsx`](app/components/PollarLayer.tsx)). [`app/lib/session.tsx`](app/lib/session.tsx) makes either one the session; [`app/components/SignInButtons.tsx`](app/components/SignInButtons.tsx) offers both. |
| **Token management** | SPL USDC, Circle's devnet mint [`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`](https://explorer.solana.com/address/4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU?cluster=devnet). The program creates each circle's vault (`initialize_pool`), each grant vault (`create_fair_draw`) and a payee's missing USDC account (`withdraw`, `pay_fair_winner`, `close_fair_draw`); the server opens deposit boxes' and testers' USDC accounts (`/api/deposit-box`, `/api/faucet`). USDC moves with `transfer_checked` in `deposit`, `sweep_deposit`, `withdraw`, `fund_prize`, `fund_fair_draw`, `pay_fair_winner` and `close_fair_draw`; a Save & Win prize is added to the winner's savings inside the vault. The dashboard shows the saver's USDC balance and savings. LuckySave mints no token of its own, because savers save dollars: the faucet ([`app/app/api/faucet/route.ts`](app/app/api/faucet/route.ts)) can mint only a mock mint whose authority it holds, and on devnet it sends Circle's USDC from its own account. |
| **Transaction details in the app** | [`app/components/ConfirmedTx.tsx`](app/components/ConfirmedTx.tsx): a transaction's short signature and a green **Confirmed** badge linking to Solana Explorer, on every row of "Your history" on `/app` ([`History.tsx`](app/components/History.tsx)) and of the public feed on `/live` ([`ActivityFeed.tsx`](app/components/ActivityFeed.tsx)), both read from the chain. Each save, withdrawal, faucet request, draw or grant action also links its new signature (`TxLink` in [`app/components/ui.tsx`](app/components/ui.tsx)). Google savers can open Pollar's wallet history too ([`PollarAccountBar.tsx`](app/components/PollarAccountBar.tsx)). |
| **End-to-end video with real on-chain transactions** | {{VIDEO_URL}}; narration in [`docs/VIDEO-TRANSCRIPT.md`](docs/VIDEO-TRANSCRIPT.md). |
| **README with setup, demo video and program ID** | [Local setup and tests](#local-setup-and-tests); the video and the program ID are in [Try it](#try-it). |
| **Open source** | [MIT license](LICENSE). |
| **Pollar core to the flow** (Pollar track) | [How Pollar is integrated](#how-pollar-is-integrated): Google sign-in creates the wallet, gasless `sendPayment` pays into the saver's deposit box, and the server checks Pollar access tokens ([`app/lib/server/pollar.ts`](app/lib/server/pollar.ts)) before it acts for a saver. |

**Judging signals:** product clarity in [Try it](#try-it) and [How the draw works](#how-the-draw-works); real-world impact in [Why it matters](#why-it-matters) and [Fair Grants](#pillar-2-fair-grants); demo quality in the video and [Try to cheat](#try-to-cheat); deployment above and in [`docs/PROOF.md`](docs/PROOF.md); repo quality in [Local setup and tests](#local-setup-and-tests) (89 Rust tests, `cargo test`; 380 app tests, `npx vitest run`) and [the tested guarantees](#what-the-program-guarantees-and-the-tests-that-check-it); Solana and SDK depth in [On-chain design](#on-chain-design), [How Pollar is integrated](#how-pollar-is-integrated) and [Prize Circles and Blinks](#prize-circles-and-blinks); eligibility here and in [Built during the hackathon](#built-during-the-hackathon).

## Why it matters

- **People spend heavily on chance.** Regulated lotteries and sports betting sold at least **US$441.1 billion** in FY2024 ([World Lottery Association](https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025)). In a 2026 GeoPoll survey of 2,866 people in six African countries, **54% to 64%** said they had bet on football in the past year ([GeoPoll](https://www.geopoll.com/blog/betting-africa-2026/)).
- **Prize-linked savings reaches people who don't save.** Over **22 million** people hold UK Premium Bonds ([NS&I](https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products)). In Michigan's Save to Win pilot (2009), **56%** of surveyed savers said they had not saved regularly before, and **59%** had spent money on the lottery in the previous six months ([2009 report](https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf); self-reported).
- **It can move money into savings.** In South Africa, people who chose a bank's prize-linked account raised their savings by about **1% of annual income**, and financially constrained people were especially likely to join ([Cole, Iverson & Tufano, Management Science 2022](https://scholarsarchive.byu.edu/facpub/8970)).

LuckySave tests whether that habit can start with a Google account and a phone. We have not yet measured its effect on saving or betting. Every number, with its caveats, is in [docs/STORY.md](docs/STORY.md).

## What's different from PoolTogether

[PoolTogether](https://decrypt.co/7599/new-crypto-lottery-impossible-lose) pioneered no-loss prize savings on Ethereum in 2019 and supports USDC too, so saving in stablecoins is not the difference. What LuckySave adds:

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
5. **Anyone can run a due draw.** Both steps are permissionless. A page open on `/live` or on a circle runs a due draw through the site's crank (`/api/crank`): `start_draw`, then `draw` a few seconds later, once both blocks exist. The site's relayer pays the fees. A scheduled GitHub Actions job ([`crank.yml`](.github/workflows/crank.yml), no keys) calls the same crank every 15 minutes, though GitHub can delay or skip it. If nobody calls `draw` before hash A leaves the SlotHashes window (about 3.5 minutes), anyone can re-arm it with a new target.

### What "Verify this draw" proves

- **It proves** that the recorded winner follows from the frozen weights and the two recorded block hashes under the published rule: the weights add up, the hash, ticket and winner match, and the blocks sit where the rule says. The program read both hashes from the SlotHashes sysvar itself (checked by address), so whoever called `draw` could not supply them.
- **It does not prove** that the randomness was unbiased. The validator that produces block B sees hash A first, so it can skip its slots or rework its block to change the result (see the FAQ). A VRF (MagicBlock or ORAO) is the upgrade path.

## Try to cheat

[`/try-to-cheat`](https://luckysave-lovat.vercel.app/try-to-cheat) needs no wallet and no SOL. Each button builds a real attack transaction and simulates it against the live devnet program (`simulateTransaction`: nothing is signed or sent), then shows the program's own answer and logs.

| Attack | The program's answer |
|---|---|
| Deposit dust ($0.01) | `AmountTooSmall`: the minimum deposit is $1 |
| Our own server sends a Google saver's withdrawal to another token account | Refused (`ConstraintTokenOwner`): money can only go to the saver's own token account |
| Withdraw more than you saved | `InsufficientBalance` (`SaverNotFound` when nobody is saving at that moment) |
| Start a draw before it is due | `DrawNotReady` |
| Give `draw` a fake randomness (SlotHashes) account | Refused (`ConstraintAddress`): the program only reads the real SlotHashes sysvar |
| Credit savings for money that never arrived | `UnallocatedFundsMissing`: the vault must already hold it |

To run all six from a terminal instead, from `app/`: `node scripts/check-cheats.mjs` (simulations only, no keys; add `--links` for an Explorer link per attack). The program's tests check the same rules ([below](#what-the-program-guarantees-and-the-tests-that-check-it)).

## Pillar 2: Fair Grants

**Grants handed out by a draw anyone can check.** A sponsor (an NGO, a school, an alumni group or a company) posts "N grants of $X" with its criteria and a deadline, and funds the grant vault. People apply with Google sign-in or a wallet, with no ticket and no entry fee. After the deadline the program locks the applicant list before any random number exists, picks the recipients from the hashes of two later blocks, and pays each one USDC from the vault. Anyone can re-check it in the browser. With $0 grants, the same flow hands out places, such as school seats or turn order. Nobody saves and nobody buys a ticket: sponsors give, people apply, and the chain shows who got it.

**Why.** Serious funders already pick by lottery, with tools nobody outside can check, and unverifiable draws fail in public:

- The US State Department voided its **DV-2012** visa lottery after a coding error picked **98%** of selectees from the first two days of registration ([IEEE Spectrum](https://spectrum.ieee.org/us-state-department-diversity-lottery-fiasco-root-causes-explained)).
- New Zealand's Health Research Council has funded Explorer Grants by lottery among eligible applications **since 2013**, with random numbers from Excel's `Rand()` ([Liu et al. 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC6996170)).
- The Swiss National Science Foundation has allowed drawing lots as a tie-breaker in all its funding schemes **since 2021** ([SNSF](https://snf.ch/en/JyifP2I9SUo8CPxI/news/news-210331-drawing-lots-as-a-tie-breaker)).
- Addis Ababa annulled a lottery for over 25,000 condominium homes after close to 100,000 people illegally entered its digital lottery system ([Addis Fortune](https://addisfortune.news/city-admin-annuls-condominium-lottery-draw)).

**How a grant draw works** (`programs/luckysave/src/fair.rs`):

1. **Post and fund.** `create_fair_draw` (anyone; the signer becomes the organizer) sets the name, criteria, grant size, number of grants (1 to 20), deadline and relayer (LuckySave's server key). Anyone can fund the vault before the deadline (`fund_fair_draw`, or a plain USDC transfer to the draw's address).
2. **Apply.** `enter_fair_draw`, before the deadline, up to 200 applicants: signed by the applicant's wallet, or by LuckySave's relayer for a verified Google sign-in (flagged on chain). Either way the draw's relayer must co-sign, after the server's rate limits: a wallet gets a transaction the server built and partially signed, so nobody can fill a draw with throwaway wallets that sign their own entries. Until the deadline, the organizer can remove an ineligible applicant (`remove_entrant`); each removal is public, with a hash of the reason.
3. **Lock.** At or after the deadline, anyone calls `commit_fair_draw`, and LuckySave's server crank does on its own. A list with applicants can always be locked: if the vault cannot pay every grant, the lock offers only the grants it can pay (possibly none), so nothing stays stuck. It locks `list_hash = SHA-256(wallet_0 ‖ … ‖ wallet_n-1)`, the applicants in list order, and commits to a target slot 8 slots ahead.
4. **Pick.** Anyone calls `reveal_fair_draw`. The program reads hash A and hash B from the SlotHashes sysvar exactly as Save & Win does, then `random = SHA-256(hash A ‖ hash B ‖ draw address ‖ list_hash)`. It picks `k = min(grants on offer, applicants)` different recipients by a partial Fisher-Yates shuffle: for `i` in `0..k`, `r_i = u64_le(SHA-256(random ‖ u32_le(i))[0..8])`, `j = i + r_i mod (n − i)`, swap positions `i` and `j`; recipient `i` is the applicant now at position `i`. Every applicant has the same chance (the modulo bias is below n / 2^64). A missed reveal window re-arms (`rearm_fair_draw`) with the same locked list; the account counts re-arms, and the verify panel shows "re-armed N times".
5. **Pay.** Anyone calls `pay_fair_winner` for each recipient: the grant moves from the vault to that recipient's own USDC account, once. The organizer can close the draw (`close_fair_draw`), which returns whatever is left in the vault, once every recipient is paid, or 30 days after the pick even if some are still unpaid (a recipient whose account can't receive must not lock the vault forever; anyone can pay them until then), or after the deadline if nobody is on the list. The record stays on chain.
6. **Verify.** The browser recomputes the list hash and every pick from the on-chain record, and the check turns green. **Tamper test** adds one name after the lock: the hash no longer matches, and it turns red.

| | In-house lottery (HRC: Excel `Rand()`) | Paid-ticket crypto raffle | Fair Grants |
|---|---|---|---|
| Entry | An application | A paid ticket, from a crypto wallet | No ticket and no entry fee: Google sign-in or a wallet |
| List fixed before the random number | Only the funder can tell | Ticket sales close first | Yes: its hash is locked on chain |
| Who picks | The funder's spreadsheet | The contract, often with a VRF | The program, from two block hashes |
| Payout | Outside the draw, later | Ticket money | Sponsor money, paid by the program to each recipient's own account |
| Who can re-check | Nobody outside | Anyone who reads the chain | Anyone, in the browser, with a tamper test |

**Honest limits.** The randomness is much harder to rig than a single block hash, not impossible: block B's producer sees hash A and could skip its slots or rework its block; a VRF is the upgrade path. A pick nobody sends in time can be re-rolled (`rearm_fair_draw`), so an open grant page sends it within seconds, the scheduled crank and an external pinger can too (anyone can), and the verify panel shows the re-arm count. One Google account or wallet is not one person: the server's co-signature (after its rate limits) makes fake applicants cost effort, the organizer screens applicants publicly before the deadline, and for Google applicants (entered by LuckySave's server key, flagged on chain) the program relies on the server's sign-in check. What the organizer can and cannot do, and what outside sponsors trust it with, is in the [trust model](#trust-model). One draw holds at most 200 applicants and 20 grants. Devnet test dollars, not audited.

## Trust model

| Part | What you trust | Limits enforced by the program |
|---|---|---|
| **Phantom (wallet) savers** | Nobody but the program | They sign their own `deposit` and `withdraw`. The server can never withdraw for them. |
| **Google deposits, through the deposit box** | Nobody (trustless) | The box is the address `["deposit", pool, owner]`. Only `sweep_deposit` can empty it, only into that owner's savings, and anyone may call it. |
| **Google withdrawals** | LuckySave's relayer, to act | Pollar wallets cannot sign program instructions, so the relayer signs `withdraw` for Google savers. Funds can only go to the owner's own token account. If the relayer is down, Google savers wait. |
| **Fallback credit path** (`credit_deposit`) | The relayer and the circle's creator, until the credit | Used only if Pollar refuses the deposit-box address, and only in the featured circle. The program credits only money that is really in the vault, once per payment. |
| **A circle's creator** (its authority) | Limited admin powers | Can change the draw schedule (60 seconds to 30 days), rotate the relayer, and move unallocated vault money into the prize pot. Can never move savings or the prize pot out of the vault. The app offers Google saving only in circles whose relayer is LuckySave's key. |
| **Draw randomness** | The producer of block B | Weights are frozen before the hashes exist, and the program reads the hashes itself. Block B's producer can still bias the result (FAQ). |
| **A grant draw's organizer** (Fair Grants) | Fair screening before the deadline; outside sponsors also trust it with leftovers | Can remove applicants (publicly, with a reason hash) only before the deadline. Cannot add applicants, choose recipients, change the list after the deadline, or take money from the vault while recipients wait to be paid (30 days after the pick). Leftovers, grants still unpaid after those 30 days, and the whole balance of a draw with nobody on the list at the deadline go back to the organizer at close. |
| **A grant draw's relayer** (LuckySave's server key) | To co-sign applications fairly | Must co-sign every entry, so it can refuse applicants. It applies rate limits before it signs, and enters Google applicants only for the verified sign-in's own wallet (flagged on chain). Cannot remove anyone, pick recipients or move funds. |
| **Program upgrades** (devnet) | The team's upgrade key, `HBbWM3Dh…QgC2` | The devnet program is upgradeable. A real-money version would need a multisig and a timelock, or a frozen program. |

Not independently audited. Google savers' keys are managed by Pollar in its Test mode, which this demo uses.

## Proven this weekend vs planned

**Proven on devnet this weekend:** the deployed program and the transactions [listed for judges](#for-judges-dev3pack-requirements-and-where-to-check-them), all of them in [`docs/PROOF.md`](docs/PROOF.md); six attacks refused by the live program on [`/try-to-cheat`](https://luckysave-lovat.vercel.app/try-to-cheat); and passing tests: 89 in Rust (`cargo test`) and 380 in the app (`npx vitest run`).

**Planned, not built:** lending yield (for example Kamino Lend) routed into the prize pot; a VRF (MagicBlock or ORAO) instead of slot hashes; an independent audit, and an upgrade key behind a multisig; legal review and licensing before any real-money pilot; a way to return deposit-box money from a circle that stays full; rate limits shared across server instances; a Merkle-root applicant list, for city-size grant draws.

## FAQ

**Where does the prize come from?**
From sponsors. On devnet the prize is sponsor-funded test money, and no yield is generated: whenever the featured circle's prize pot is empty, the server adds a $1 sponsor prize with the program's `fund_prize` (at most once per round, and only while the faucet keeps enough test dollars for testers), and anyone, such as an employer or a community group, can add more from a circle's page. Sponsor-funded prizes have a track record: Save to Win's 2009 prizes were paid by the participating credit unions, with the grand prize topped up by a foundation-backed grant, and the report puts the cost at about **2 cents of prizes per dollar saved** ([2009 report](https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf)). On mainnet, the plan (not built) is to supply the vault's USDC to an established Solana lending market and route only the interest to the prize pot, which adds lending-protocol risk. Either way, your deposit is never used for prizes.

**Can a validator bias the draw?**
Yes, one can, in a narrow way. Savers, LuckySave's server and circle creators cannot pick the winner: the weights are frozen before the hashes exist, and the program reads both hashes itself. But the validator that produces the later block (B) sees hash A first, so it can skip its slots (up to 4 tries) or rework its block until the winner suits it, and whoever calls `start_draw` could time the draw so a friendly validator produces B. Small prizes keep the incentive small. A VRF (MagicBlock or ORAO) removes this; the randomness code is isolated in one module for that swap.

**What if the server is down or compromised?**
Down: savings and records stay on-chain, and draws are permissionless, so any wallet can run them. Phantom savers can deposit and withdraw by themselves. Google savers' money stays theirs, but their withdrawals wait for the relayer. Compromised: the relayer key could withdraw a Google saver's money only to that saver's own account (for example to remove them from a draw), and could misattribute a payment on the fallback credit path. It cannot touch Phantom savers, redirect deposit-box money, invent balances, or move savings anywhere else.

**Is this gambling? Is it legal?**
It is prize-linked savings: your deposit stays your savings and is never used for prizes, which come from sponsors or interest. Still, in most places a prize draw that requires a deposit is regulated as a lottery unless a law exempts it. The US American Savings Promotion Act (2014) covers only financial institutions, and state law still applies. This is a devnet prototype with test tokens. A real-money launch would need legal review and a licence in each market, and LuckySave is not offered in Ethiopia.

**Is Fair Grants a raffle?**
No. Nobody buys a ticket or pays an entry fee: sponsors fund the grants, and applicants who use their own wallet pay only the small network fee (for Google applicants, LuckySave's server pays it). The draw only decides who among the eligible applicants receives a grant, as research funders already do by lottery.

**I deposited just before a draw. Do I have a chance?**
Not in that draw (except before the very first draw). Money added since the last completed draw is "fresh": it has no weight in the next draw and counts from the one after. The dashboard shows "Counts from draw #N".

**What happens in round 0, or when nobody is eligible?**
In round 0, before the first draw, every deposit counts, even a last-minute one. When nobody has eligible money (everyone's money is fresh), `start_draw` postpones the draw by one interval, makes all current savings count, and keeps the prize in the pot. The draw does not get stuck.

## Randomness & Economics

### Who could influence a draw

| Who | What they could try | What stops it |
|---|---|---|
| A saver | Deposit just before a draw | The next-round rule: new money has no weight until it has been held through a draw (except before the first draw). |
| Anyone | Hold back `draw` until hash A leaves the SlotHashes window, so that `rearm_draw` picks a new target | `draw` is permissionless: an open `/live` or circle page calls it within seconds, and the scheduled crank about 20 seconds after `start_draw`, well inside the window. `rearm_draw` works only when `draw` would fail with `DrawExpired`. |
| LuckySave's server or a circle's creator | Choose the winner | Not directly: the program reads both hashes from the SlotHashes sysvar after the weights are frozen. The relayer can withdraw a Google saver before a draw (only to their own account), and the creator can move the next draw time within bounds: timing only, which matters only together with block B's producer (below). |
| The producer of block A | Steer the result | Hash A is mixed with hash B, which does not exist yet when block A is made. |
| The producer of block B | Skip its slots (up to 4 tries) or rework its block, after seeing hash A | Nothing in the program. Skips cost it block fees and show in the record (`hash_slot_b` later than `target_slot + 8`). The fix is a VRF. |
| An applicant in a grant draw | Work out the pick from the two hashes, hold it back until hash A leaves the window (about 3.5 minutes), and re-arm (`rearm_fair_draw`) for a new outcome | `reveal_fair_draw` is permissionless: an open grant page sends it within seconds, and with nobody watching the scheduled crank or an external pinger can call the server crank (`GET /api/fair/crank`, every due draw); GitHub can delay scheduled runs. The account counts re-arms, and the verify panel shows "re-armed N times". |

**The upgrade: a VRF.** `start_draw` would request randomness from MagicBlock VRF or ORAO VRF, and `draw` would consume it. The randomness lives in one module, `programs/luckysave/src/randomness.rs` (`draw_window`, `compute_random`, `compute_ticket`, `pick_winner`), so only the source of the 32-byte seed changes: the frozen weights, the ticket and the winner walk stay as they are. Fair Grants reads its two hashes through the same `draw_window`, so the swap covers both pillars. Planned, not built.

### Prize math

On mainnet the prize would be the interest on everyone's savings, paid to one saver per draw. Weekly prize = savings × ((1 + APY)^(1/52) − 1):

| Savings in the pool | Weekly prize at 4% APY | Weekly prize at 6% APY |
|---|---|---|
| $10,000 | $7.55 | $11.21 |
| $100,000 | $75.45 | $112.12 |
| $1,000,000 | $754.53 | $1,121.18 |

These are illustrations, not promises: lending rates change, and the program takes no fee. Small circles earn small prizes, which is why sponsors matter early on ([where the prize comes from](#faq)).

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
    cron["GitHub Actions<br/>scheduled crank, no keys"]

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
    cron -->|"GET every 15 minutes"| crank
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
| Solana program | `programs/luckysave` | Anchor 1.1.2, Rust. Holds the vault and every rule: deposits, deposit boxes, credits, withdrawals, prizes and the draw. Fair Grants (`fair.rs`) adds grant draws: applicant lists, picks and grant vaults. |
| Web app | `app/` | Next.js 16 (App Router, TypeScript, Tailwind 4). Pages: `/` (landing), `/app` (dashboard), `/live` (live draw), `/draws` and `/draws/[round]` (past draws and **Verify this draw**), `/winners` (Winners wall), `/circles`, `/circles/new` and `/c/<id>` (Prize Circles), `/grants` and `/grants/<address>` (Fair Grants: post, apply, the live pick, **Verify** and the tamper test), `/try-to-cheat`. |
| Pollar layer | `app/components/PollarLayer.tsx` | `PollarProvider`, Google login, the saver's Solana address, the access token and `sendPayment`. |
| Server routes | `app/app/api/*` | `deposit-box` (opens a Google saver's deposit box), `sweep` (`sweep_deposit` for any box: no token needed), `credit` (the fallback), `withdraw` (for Google savers), `crank` (runs due draws and the sponsor prize), `faucet` (test dollars), `fair/enter` (Google grant applications), `fair/crank` (locks, picks and pays due grant draws). They pay fees with the relayer key, with per-IP and hourly limits and SOL reserves. `stats`, `activity` and `fair/list` only read the chain, behind a short cache. |
| Blinks | `app/app/actions.json`, `app/app/api/actions/join`, `app/app/api/actions/apply`, `app/lib/actions/` | Two Solana Actions (`@solana/actions` 1.6.6). Join a circle returns an unsigned transaction. Apply for a grant returns a transaction the relayer has already co-signed (every grant entry needs it); the applicant signs it and pays the small network fee. |
| Draw verifiers | `app/lib/verifyDraw.ts`, `app/lib/verifyFair.ts` | The verification algorithms for both pillars, each tested against the program's test vector. |
| Scheduled crank | [`.github/workflows/crank.yml`](.github/workflows/crank.yml) | Calls `GET /api/crank` and `GET /api/fair/crank` (every due grant draw) three times, 20 seconds apart, every 15 minutes. No keys and no token. |
| Spec | [`docs/SPEC.md`](docs/SPEC.md) | The contract between the program and the app: every account, instruction, rule and error, including Fair Grants. |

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

Fair Grants adds the `FairDraw` account (PDA `["fair", organizer, draw_id as u64 LE]`, vault `ATA(fair draw, mint)`) and nine instructions: `create_fair_draw`, `fund_fair_draw`, `enter_fair_draw`, `remove_entrant`, `commit_fair_draw`, `reveal_fair_draw`, `rearm_fair_draw`, `pay_fair_winner` and `close_fair_draw` ([how they fit together](#pillar-2-fair-grants)). Its error codes are appended after the savings ones, so no existing code shifts.

### What the program guarantees, and the tests that check it

| Guarantee | Test in `programs/luckysave/tests/` (`test_luckysave.rs` unless noted) |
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
| Fair Grants: every entry needs the relayer's co-signature, the list cannot be locked early, the lock offers only the grants the vault can pay, and recipients are distinct and match an independent recomputation. | `test_fair.rs`: `every_entry_needs_the_relayers_co_signature`, `commit_before_the_deadline_is_rejected`, `the_lock_offers_only_the_grants_the_vault_can_pay`, `winners_are_distinct_and_match_an_independent_recomputation` |
| Fair Grants: removals work only before the deadline, so the organizer cannot empty a funded draw after it. | `test_fair.rs`: `remove_entrant_is_organizer_only_and_only_before_the_deadline`, `removals_before_the_deadline_always_work_and_the_first_50_are_remembered`, `after_the_deadline_the_organizer_cannot_empty_a_funded_draw` |
| Fair Grants: each recipient is paid once, only to their own account, and leftovers return only when allowed; a recipient who can't be paid blocks the close only for 30 days. | `test_fair.rs`: `double_payment_and_wrong_recipients_are_rejected`, `close_reclaims_leftover_funds_only_when_allowed`, `an_unpayable_recipient_blocks_close_only_until_the_payout_grace_ends` |

All arithmetic is checked, and the release build keeps overflow checks on.

## How Pollar is integrated

Pollar runs the money flow for savers who sign in with Google, through `@pollar/react` and `@pollar/core` **0.12.0** (pinned: older SDK versions stop working on 30 Nov 2026). The devnet demo uses Pollar's Test mode.

| What Pollar does | Where in our code |
|---|---|
| Google sign-in, which creates a Pollar-managed Solana account with no seed phrase | `app/components/PollarLayer.tsx`: `PollarProvider`, `usePollar().login({ provider: "google" })` |
| Payments with no gas for the saver: `sendPayment({ chain: "SOLANA", destination, amount, mint })`, with Pollar's gas wallet paying the fee. The destination is the saver's own deposit box. | `PollarLayer.tsx` (`sendUsdc`), called from `app/lib/actions.ts` |
| Access tokens, so our server knows who is asking | `PollarLayer.tsx` reads the session token and refreshes it before it expires |
| Server-side token check: `POST /v3/tokens/verify`, then `GET /v3/users` for the user's Solana wallet | `app/lib/server/pollar.ts` |
| An account bar for Google savers that opens Pollar's own modals: wallet balance, receive by QR code, transaction history and sessions | `usePollar()`: `openWalletBalanceModal`, `openReceiveModal`, `openTxHistoryModal`, `openSessionsModal` |

**The constraint we designed around.** Pollar-managed wallets can send payments but cannot sign custom program instructions, so a Google saver cannot call `deposit` or `withdraw` directly:

1. **Deposit into the saver's own box.** On the first deposit in a circle, `/api/deposit-box` (with the Pollar access token) creates the box's USDC account, paid by the relayer. The app then calls `sendPayment` to the box; Pollar pays the fee.
2. **Sweep it into savings.** `/api/sweep` calls `sweep_deposit(owner)`. No token is needed: the box's address decides who is credited. A payment that cannot be added yet (during a draw, under $1, or in a full circle) waits in the box, and the dashboard offers to finish it.
3. **Withdraw.** `/api/withdraw` verifies the token and signs `withdraw` with the relayer key. The program pays out only to the saver's own token account, and the relayer can act only for `managed` savers.
4. **Circles.** Because withdrawals need the relayer, Google saving is offered only in circles whose relayer is LuckySave's key.
5. **Fair Grants.** A Google user applies the same way: the server verifies the token, and the relayer enters that user's own wallet (`enter_fair_draw`, flagged on chain), signing once as both the signer and the draw's co-signer. A grant arrives as plain USDC in the Pollar wallet, which needs no signature.

**What the relayer can and cannot do.** It pays fees, opens deposit boxes, sweeps them (anyone may), withdraws for Google savers only to their own token account, credits only money that already reached the vault, enters verified Google applicants, and co-signs every grant application after its rate limits. It cannot touch Phantom savers, move savings or prizes anywhere else, or choose a winner.

**Fallback.** If Pollar refuses a program-owned address such as a deposit box, the app pays the relayer's forwarding address instead. `/api/credit` verifies the token, checks on-chain that the payment came from this saver, forwards it into the vault and calls `credit_deposit` in one transaction. This path serves the featured circle only.

## Prize Circles and Blinks

**Prize Circles.** Every pool is a prize circle, and any group can create one: a family, friends, a savings club or a company team. Each circle has its own address, vault, savers (up to 64), prize pot, draws and `DrawRecord`s, and a circle's authority has no power over any other circle.

- **Create** at `/circles/new`. `initialize_pool` is permissionless; the signer becomes the creator. Creating needs a wallet such as Phantom, because Pollar wallets cannot sign program instructions. Google savers can join circles that use LuckySave's relayer.
- **Find** at `/circles`. Names are chosen by creators and are neither unique nor verified, so the app always shows a circle's number and creator next to its name.

**Blinks.** Each circle has one link, `https://luckysave-lovat.vercel.app/c/<id>`. The site's `actions.json` maps it to the circle's Solana Action, `/api/actions/join?pool=<id>`: `GET` returns the circle card (name, live stats, **Save 1 USDC**, **Save 5 USDC**, any amount), and `POST` returns an unsigned `deposit` transaction that the visitor's own wallet signs. A Blink saver is an ordinary wallet saver, so one Action serves every circle and holds no keys.

- Every circle page previews its Blink card in the app, built from our own Action (its raw JSON one click away) and runnable with Phantom, and shows a **QR code** of the join link for phones.
- In WhatsApp or anywhere else, the link opens the circle page.
- We do not claim that X shows the card in its feed: Phantom has discontinued Blinks support, and we could not reach Dialect's registry on 28 Nov 2026. Details in [docs/BLINKS.md](docs/BLINKS.md).

## Winners wall, sponsors and live activity

- **Winners wall** (`/winners`). Recent winners across every prize circle, read straight from the on-chain `DrawRecord`s. Each win opens its draw page, where anyone can re-run the verification, and the winner can share a proof card (WhatsApp, X or a copied link) whose link shows exactly how the winner was picked.
- **Sponsor-funded prizes.** Anyone, such as an employer, a community group or a brand, can add to a circle's prize with "Add to the prize pot" (the program's permissionless `fund_prize`). A sponsor can sign the gift with a public name, stored on-chain as a memo in the same transaction and shown on the circle page as plain, unverified text next to the paying wallet. The server's $1 devnet sponsor prize for the featured circle ([FAQ](#faq)) is signed "LuckySave devnet sponsor" the same way.
- **Live stats and activity**, read from the chain, on `/` and `/circles`, with the public feed on `/live` ([Try it](#try-it) has the details). Anyone can create a circle or a grant draw with a token they mint themselves, so the numbers, the feed's amounts, the circle list and the winners wall count only LuckySave's test dollars (the app's mint).

## Known limitations

- **Devnet only, with test tokens.** There is no lending yield yet; prizes are sponsor-funded test money.
- **Block B's producer can bias a draw** (see the FAQ). VRF is the upgrade path.
- **The first draw has no holding requirement**, so a last-moment deposit can still win round 1.
- **Google savers depend on the relayer** for withdrawals, and on Pollar for their keys and payments.
- **Draws need a caller.** With no page open, only the scheduled crank (every 15 minutes at best: GitHub can delay or skip scheduled jobs) or an external pinger runs them, so a due draw can wait that long or longer.
- **Money in a deposit box waits until a sweep succeeds.** Under $1 it needs a top-up; while the circle is full or drawing, it stays in the box. It can only ever become its owner's savings, but there is no instruction yet to send it back to the owner's wallet.
- **At most 64 savers per circle**, and anyone can create a circle with any name or any token. The live numbers, the feed, the circle list and the winners wall count only circles in LuckySave's test dollars, and a circle in another token says so on its own page.
- **Server limits are per instance** (in memory): a shared store would make them global.
- **Not audited**, and the devnet program is upgradeable by the team's key.

## Local setup and tests

Tested with Rust 1.89.0 (pinned in `rust-toolchain.toml`), Solana CLI 3.1.10, Anchor CLI 1.1.2 and Node 24.

```bash
git clone https://github.com/gelftheshot/luckysave
cd luckysave

# Program: build, then run the 89 tests (28 unit, 39 Save & Win and 22 Fair Grants on LiteSVM; they also rewrite docs/draw-test-vector.json and docs/fair-draw-test-vector.json)
anchor build
cargo test

# Web app
cd app
npm install
cp .env.example .env.local   # leave NEXT_PUBLIC_PROGRAM_ID and NEXT_PUBLIC_POOL_ID empty for demo mode
npm run dev                  # http://localhost:3000
npx vitest run               # 380 tests: verifiers, program client, server routes, Blinks, winners, sponsors, attacks
npm run lint && npx tsc --noEmit && npm run build
```

Without `NEXT_PUBLIC_PROGRAM_ID` and `NEXT_PUBLIC_POOL_ID`, the app runs on clearly labelled sample data. To run it against devnet (deploy, create the featured circle with `app/scripts/init-pool.mjs`, set the environment, fund the relayer and the faucet, set up Pollar and keep the crank running), follow [docs/OPERATIONS.md](docs/OPERATIONS.md). Secrets (`POLLAR_SECRET_KEY`, `RELAYER_SECRET_KEY`, optional `FAUCET_SECRET_KEY`) stay in `.env.local`, which git ignores.

After changing the program, run `anchor build` in the repo root, then `npm run sync-idl && npm run check-idl` in `app/`.

## Team

A solo builder at the Dev3pack Addis Ababa station, building with AI coding assistants, which the hackathon rules allow. Why this problem: people already spend hundreds of billions of dollars a year on lotteries and betting, and prize-linked savings has drawn lottery players and non-savers into saving for decades, but it has needed a savings account or a crypto wallet; LuckySave needs only a Google account.

## Built during the hackathon

Everything in this repository was written during the Dev3pack Global Hackathon, in Addis Ababa at the Dev3pack Addis station. The public repository's first commit ([`bce98ca`](https://github.com/gelftheshot/luckysave/commit/bce98cabe2fcda36b1cf0fc183e25cfe2848aadc), 28 Nov) holds the work done locally from the 27 Nov kickoff, and the [later commits](https://github.com/gelftheshot/luckysave/commits) show the rest.

- **27 Nov (evening):** idea chosen, toolchain set up.
- **28 Nov:**
  - The Anchor program with its LiteSVM tests, and the Next.js app with Pollar sign-in, Phantom, the dashboard, the live draw, **Verify this draw** and the server routes.
  - An internal security review of the money flows, then fixes: a 1 USDC minimum with no dust left behind, the next-round rule, the `managed` flag (the server cannot touch Phantom savers), bounded draw schedules, and `sweep_unallocated` for stuck payments.
  - Hardening, part two: two-leader-window randomness and per-saver deposit boxes.
  - Prize Circles, the join-a-circle Blink, the devnet deployment and the live site, with the featured circle's sponsor prize.
  - Round two: Fair Grants (pillar 2, add-only program code with its own tests), Try to cheat, live stats and activity, the Pollar account bar and the scheduled crank.
- **29 Nov:** submitted.

The full specification is [docs/SPEC.md](docs/SPEC.md); the sourced story is [docs/STORY.md](docs/STORY.md).
