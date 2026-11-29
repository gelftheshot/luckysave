# LuckySave demo video script

> **The final narration is in [`docs/VIDEO-TRANSCRIPT.md`](VIDEO-TRANSCRIPT.md)**, exactly as spoken in the video (rewritten on 29 Nov so the spoken words name the real on-chain pieces). This file is the original shot plan and checklist.


- **Length:** 1:59 at most, measured on the exported file. Pollar's limit is 2:00 and the main track's is under 3:00, so one video covers both.
- **Voiceover:** 261 words, about 1:44 of speech at 150 words per minute. Every shot keeps at least 0.8 seconds spare for the draw reveal, the holds and the end card.
- **Export with burned-in subtitles** (open captions in the video file itself, not only an .srt): many judges watch muted.
- **The first 11 seconds answer "Isn't this PoolTogether?"** with three differences in the voiceover and all five on screen.
- **Pacing:** use prepared state (a circle and a grant draw set up before recording), one idea per shot, and hold on results, not on raw hashes.
- **Numbers are written as they should be spoken.** Every number shown on screen carries a source caption.
- **Values:** live site https://luckysave-lovat.vercel.app, program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`, featured circle "LuckySave Global" `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd` (id 14404972323098870850, a draw due every 10 minutes), relayer `8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68`, devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. Still a placeholder: `{{VIDEO_URL}}`.

## Shot list

| Time | Shot (on screen) | Voiceover (exact words) |
|---|---|---|
| 0:00–0:11 | **Isn't this PoolTogether?** Title card over the landing page. Five lines appear one by one: **Google sign-in: no wallet app, seed phrase or gas (Pollar)** · **Prize Circles shared as Blinks** · **Verify every draw in your browser** · **New money counts from the next round** · **Per-saver deposit boxes**. Caption: *PoolTogether pioneered no-loss prize savings on Ethereum in 2019 and supports USDC too. Sources: Decrypt, June 2019; PoolTogether docs.* | Isn't this PoolTogether? They pioneered it. We add Google sign-in with no wallet or gas, circles shared as Blinks, and draws anyone can verify. |
| 0:11–0:19 | **Why.** Dark card; a number counts up to **$441.1 billion**. Caption: *Regulated lottery and sports betting sales, FY2024. Source: World Lottery Association, Annual Review 2025.* Cut to the landing page at about 0:17. | Lotteries and betting sold over four hundred forty billion dollars in twenty twenty-four. Could that thrill build savings? |
| 0:19–0:33 | **Google sign-in, test dollars, save.** **Continue with Google**, the account chooser (email blurred), the dashboard. **Get test dollars** ($2 arrive), then **$2** and **Save**: *Opening your deposit box (first time only)…*, *Sending to your deposit box (the fee is on Pollar)…*, *Adding it to your savings…*, then **$2.00**. Label the waits *(sped up)*. Caption: *No wallet app · no seed phrase · savers pay no gas (Pollar sponsors it).* | I sign in with Google, get two test dollars and save them. Pollar pays the fee. The money lands in my own deposit box, which the program can only move into my savings. |
| 0:33–0:40 | **Your chance.** The balance card: *Your chance* reads **Counts from draw #N** for the new money. Caption: *Your chance = your share of the money held since the last draw.* | New money counts from the next round, so a last-minute deposit can't buy the prize. |
| 0:40–0:50 | **A prepared circle, its Blink and its sponsors.** Open *Dev3pack Builders* (caption: *prepared before recording*): its own prize pot, savers and countdown. Scroll past its in-app Blink card preview and the join **QR code**, then the prize card's sponsor list, which names **LuckySave devnet sponsor** (the server's $1 devnet prize, named on chain by a memo). Captions: *A Blink is a Solana Action: any wallet that supports Actions can render it. In WhatsApp the link opens the circle page.* and *Devnet: sponsor-funded test dollars. Mainnet plan: interest from lending.* | Groups run their own Prize Circle and invite friends with a Blink. Sponsors fund the prizes: your deposit is never used for prizes. |
| 0:50–1:01 | **Live draw.** `/live`: *Savings are frozen*, the two block numbers, *Blocks to go* counting down from 17 (about 7 seconds), *Reading the two winning blocks…*, then the winner and the prize, and **View transaction on Solana Explorer**. Caption: *Saving and withdrawals pause during a draw.* | At draw time the program freezes everyone's weight, then mixes the hashes of two future blocks, from different leader windows, to pick the winner. |
| 1:01–1:13 | **Verify this draw.** From `/winners`, open the finished draw and press **Verify this draw**. Hold at least 3 seconds on the verdict and its checks (*Weights add up · Ticket matches · Winner matches*). Scroll past the hashes; do not stop on them. Caption: *This checks the calculation. It does not prove the block producer could not influence the randomness.* | Verify this draw: my browser recomputes the winner from the on-chain record. It matches. The last block's producer could still bias it; a VRF is our upgrade. |
| 1:13–1:24 | **Try to cheat.** `/try-to-cheat`, signed out, no wallet. Press three buttons; each card turns red with the program's own error: **Dust deposit → `AmountTooSmall`**, **Redirect a Google saver's withdrawal → refused (`ConstraintTokenOwner`)**, **Start the draw early → `DrawNotReady`**. Caption: *Real attack transactions, simulated against the live devnet program. Nothing is signed or sent.* | Anyone can try to cheat: each button simulates a real attack on the live program. Dust deposits, redirected withdrawals, early draws: all refused. |
| 1:24–1:47 | **Pillar 2: Fair Grants (23 s).** Title card: **Fair Grants: grants handed out by a draw anyone can check.** Then two prepared draws (caption: *prepared before recording, devnet*): on the open **"Builder grants"** (`/grants/38LfxdUCbhLCgPrG8DzsiyvVhX478AeGo4BUwmLwGsLn`), **Apply with Google** (one tap, you appear in the public list); then cut to the finished **"Study grants (demo)"** (`/grants/5z4SZu4mNRyBBkAu5zYLfh9zmSKs2F6Yi45zir7biXea`): **3 grants** funded · 10 applicants · **List locked** with its hash · the two block hashes · three recipients marked **Paid** with Explorer links · **Verify** turns green · **Tamper test** (one name added after the lock) turns red. Caption: *No ticket and no entry fee: sponsors pay. Devnet test dollars.* | Our second pillar is Fair Grants. A sponsor posts three grants and funds them, and people apply with Google. At the deadline the list locks with its hash, two future blocks pick the recipients, and the program pays them. Verify turns green. Add one name after the lock, and it turns red. |
| 1:47–1:53 | **Withdraw.** Dashboard, **Withdraw**, **All**, then **Withdraw**: the success notice and *back in your account*. Caption: *Google withdrawals are submitted by LuckySave's server and can only go to your own account.* | The circle's open again, so I withdraw, only ever to my own account. |
| 1:53–1:59 | **Close.** End card: **LuckySave: chance, used for good.** Save & Win · Fair Grants. Links: luckysave-lovat.vercel.app · github.com/gelftheshot/luckysave · Program 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ (devnet). Small print: *Devnet demo with test dollars. Not offered in Ethiopia; a real-money launch needs licensing in each market.* Hold the card about 2 seconds after the voice ends. | LuckySave: chance, used for good. Built in Addis Ababa. |

### If a shot cannot be captured honestly

- **No live draw during the take:** use a real devnet draw recorded earlier, labelled *recorded earlier (devnet)*. Never fake the draw or the verification.
- **The verified draw says both blocks came from the same producer:** verify another draw on camera, and never claim two producers for that one.
- **Try to cheat is not live, or a button shows a different error:** show the error the page really shows, and change the on-screen labels to match. If the page is missing, cut the shot and hold the verify result 11 seconds longer.
- **Fair Grants is not live on devnet:** cut the 1:24 shot and its line, and never show a mock as working. Do not mention Fair Grants in the end card either.
- **Google sign-in fails:** show an honestly labelled preview and say the Google step is unverified. Do not use a Phantom session as proof of Google onboarding.
- **The Google deposit used the forwarding fallback** (the success notice links a `credit_deposit`, not a `sweep_deposit`): change the 0:19 line to "Pollar pays the fee and sends them to LuckySave's deposit address; the program credits only money that really arrived."

### If a take runs long

Cut these first; the captions carry the same information. Never cut the 0:00 answer, "your deposit is never used for prizes", or the sentence about the last block's producer.

1. 0:50: "from different leader windows"
2. 1:13: "Dust deposits, redirected withdrawals, early draws: all refused." (the cards on screen show it)
3. 1:53: "Built in Addis Ababa." (the end card can carry it)

## Recording checklist

### Confirm in the app first (these show on camera)

- [ ] **`/try-to-cheat` works signed out**, and each card shows the program's error named in the 1:13 shot.
- [x] **Fair Grants is live on devnet:** the program upgrade is deployed (545,496 bytes, byte-identical to the tested build) and a full draw ran on 28 Nov: lock, pick, pay, then **Verify** green and **Tamper test** red (docs/PROOF.md).
- [ ] **The sponsor list names "LuckySave devnet sponsor"** on the circle page: the crank's $1 prize carries a memo since this round. Older gifts show as "LuckySave's devnet sponsor" (recognised by key).
- [ ] **The circle page shows the in-app Blink card and the join QR code.** Never show or say that X renders the card in its feed: Phantom dropped Blinks support, and Dialect's registry was unreachable on 28 Nov (docs/BLINKS.md).
- [ ] **Confirm the Google deposit route on devnet.** Make one $1 Google deposit and open the transaction in the success notice: `sweep_deposit` means the deposit box worked; `credit_deposit` means the fallback ran (see the alternative 0:19 line).
- [ ] **For any Explorer cut of the deposit, show the payment, not the sweep.** The success notice links the sweep, which the relayer pays. The USDC transfer to the deposit box has Pollar's gas wallet as fee payer.
- [ ] **Landing copy follows the wording rules** in docs/STORY.md ("What we do not claim").

### Devnet state before the take

- [ ] **The featured circle is past its first draw**, so a new deposit shows *Counts from draw #N*.
- [ ] **Two or three other savers have held money through a previous draw**, so the draw has eligible weight and is not postponed.
- [ ] **At least one finished draw exists**, so it can be verified.
- [ ] **A draw is due during the take.** Keep `/live` open; the scheduled crank (`.github/workflows/crank.yml`, every 15 minutes) and any open page run due draws. To force one, run the workflow by hand (Actions > Scheduled crank > Run workflow).
- [ ] **The prepared circle "Dev3pack Builders"** exists, uses LuckySave's relayer (so Google savers can join), and has a prize.
- [ ] **The two prepared grant draws load:** "Study grants (demo)" (finished: 10 applicants, 3 paid; Verify green, Tamper test red) and "Builder grants" (open until Sunday 29 Nov, 14:03 UTC). Apply to "Builder grants" with the demo Google account on camera.
- [ ] **The faucet wallet holds more than $25 of test USDC** (below ten $2 grants plus the $1 prize, the sponsor prize pauses) and the relayer more than 0.5 SOL (its reserve is 0.3 SOL). At a draw every 10 minutes the sponsor prize uses up to $6 an hour.
- [ ] **The demo Google account has no test dollars yet** for the 0:19 shot. The faucet gives one grant per address every 10 minutes, so plan retakes or use a second account.
- [ ] **The relayer and Pollar's gas wallet both have devnet SOL.** In the Pollar dashboard, Solana is enabled, the devnet USDC mint is added with sponsored transfers on, and the site's origin is allowed.
- [ ] Explorer tabs are open on devnet.

### Screen

- [ ] Record at 1920 x 1080 with browser zoom at 110-125%, in a clean profile (no bookmarks, no unrelated extensions), with notifications off.
- [ ] Never show `.env.local`, Pollar dashboard keys, the relayer key or a personal email. Blur the Google account chooser.
- [ ] Keep a small caption on screen throughout: *Solana devnet · test dollars*.
- [ ] Label any cut or speed-up of waiting time *(sped up)*, and any earlier recording *recorded earlier (devnet)*.
- [ ] Put a source caption on every number: 0:00 (PoolTogether since 2019: Decrypt, June 2019; PoolTogether docs) and 0:11 (World Lottery Association, Annual Review 2025, FY2024). All are linked in docs/STORY.md.

### Voice

- [ ] Read at about 150 words per minute in a quiet room, recorded separately from the screen, then sync. Time a real read-through; the word count is only an estimate.
- [ ] Say "LuckySave" as one word.

### Words to avoid on camera

- "lottery", "betting" or "gambling" to describe LuckySave (describing the market, or other funders' grant lotteries, is fine); "raffle" or "prize" for Fair Grants
- "risk-free", "guaranteed", "never lose", "no-loss" (for LuckySave), "free" (about money or entry)
- "unriggable", "can't be rigged", "provably fair", "nobody at LuckySave can choose the winner". If randomness comes up: much harder to rig than a single block hash, not impossible; a VRF is the upgrade path
- "both validators would have to collude" or "it takes two leaders to cheat": one validator, the producer of block B, can still bias a draw
- "withdraw anytime" (say: when the circle is open, I can withdraw to my own account)
- "X shows the Blink card in your feed", "works in any wallet"
- "dollars, not volatile tokens" as a difference from PoolTogether: it supports USDC too
- "available in Ethiopia", "legal everywhere", "the first"

### After recording

- [ ] **Export with burned-in subtitles** (checked against the exact voiceover above).
- [ ] Check the **exported file's** duration, not the editor timeline: 1:59 or less.
- [ ] Upload it (YouTube unlisted, or Loom), open the link while logged out, and paste it into `{{VIDEO_URL}}` in README.md and the submission form.
