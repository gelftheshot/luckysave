# LuckySave demo video script

- **Length:** 1:58. Pollar's limit is 2:00 and the main track's is under 3:00, so one video covers both.
- **The first 14 seconds answer "Isn't this PoolTogether?"** with the real differences: three in the voiceover, all five on screen.
- **Voiceover:** 243 words, about 1:37 of speech at 150 words per minute. That leaves about 21 seconds for the draw reveal, a 3-second hold on the verify result and the end card. Every shot keeps at least 0.8 seconds spare.
- **Pacing (Astra's review):** use a prepared circle instead of creating one on camera; hold on the verify result, not the raw hashes; one idea per shot.
- **Numbers are written as they should be spoken.** Every number shown on screen carries a source caption.
- **Values:** live site https://luckysave-lovat.vercel.app, program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`, featured circle "LuckySave Global" `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd` (id 14404972323098870850, a draw every 10 minutes), relayer `8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68`, devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. Still a placeholder: `{{VIDEO_URL}}`.

## Script

| Time | On screen | Voiceover (exact words) |
|---|---|---|
| 0:00–0:14 | **Isn't this PoolTogether?** Title card over the landing page. Five lines appear one by one: **Google sign-in: no wallet app, seed phrase or gas (Pollar)** · **Prize Circles shared as Blinks** · **Verify every draw in your browser** · **New money counts from the next round** · **Per-saver deposit boxes**. Small caption: *PoolTogether pioneered no-loss prize savings on Ethereum in 2019 and supports USDC too. Sources: Chainlink case study; PoolTogether docs.* | Isn't this PoolTogether? They pioneered it. We add Google sign-in with no wallet, seed phrase or gas; prize circles shared as Blinks; and draws you verify in your browser. |
| 0:14–0:23 | **Why.** Dark card; a number counts up to **$441.1 billion**. Caption: *Regulated lottery and sports betting sales, FY2024. Source: World Lottery Association, Annual Review 2025.* At about 0:21, cut to the landing page. | Lotteries and betting sold over four hundred forty billion dollars in twenty twenty-four. Could that thrill build savings instead? |
| 0:23–0:41 | **Google sign-in, test dollars, save.** Click **Continue with Google**; the account chooser appears with the email blurred; the dashboard opens. Tap **Get test dollars** ($2 arrive), then **$2** and **Save**. The steps show *Opening your deposit box (first time only)…*, *Sending to your deposit box (the fee is on Pollar)…*, *Adding it to your savings…*, then the balance reads **$2.00**. Label the waits *(sped up)*. Caption: *No wallet app · no seed phrase · savers pay no gas (Pollar sponsors it).* | I sign in with Google, get two test dollars and save them. Pollar pays the fee, and the money goes to my own deposit box: only the program can move it, and only into my savings. |
| 0:41–0:48 | **Your chance.** Balance card: *Your chance* reads **Counts from draw #N** for the new money (the featured circle is past its first draw; see the checklist). Caption: *Your chance = your share of the money held since the last draw.* | New money counts from the next round, so a last-minute deposit can't buy the prize. |
| 0:48–0:58 | **A prepared Prize Circle and its Blink.** Open *Study Group Savers*, created before recording (caption: *prepared before recording*). Its page shows its own prize pot, savers and countdown. **Copy link**, then the **Preview the blink** card. In a second browser profile (the friend, Phantom on devnet), press **Save 1 USDC** and approve: *You're saving in Study Group Savers* (sped up). Caption: *A Solana Action that any spec client can render. In WhatsApp, the link opens the circle page.* | Groups get their own Prize Circle, with its own pot and draws. The invite is a Solana Blink: wallets save from the card. |
| 0:58–1:08 | **Sponsored prize.** The prize card with *Sponsor-funded on devnet; on mainnet, interest on the savings*, then a circle page's **Add to the prize pot** card and its list of named sponsors (a sponsor can add a public name, stored on-chain as a memo). One-second cut to Explorer: a `fund_prize` transaction from the sponsor wallet. Captions: *Devnet: sponsor-funded test money. Mainnet plan: interest from lending.* and *Precedent: Save to Win's prizes cost about 2¢ per dollar saved (2009 report).* | Prizes come from sponsors: anyone, like an employer, can fund the pot; on devnet, we do. Your deposit is never used for prizes. |
| 1:08–1:21 | **Live draw.** `/live` shows *Waiting for the winning blocks* and *Savings are frozen*, with the two block numbers, while *Blocks to go* counts down from 17 (about 7 seconds). Then *Reading the two winning blocks…*, the winner reveal with the prize, and **View transaction on Solana Explorer**. Caption: *Saving and withdrawals pause during a draw.* Optional inset, only if captured during this draw: the terminal running `node scripts/cheat-deposit.mjs … --land`, ending in `DrawInProgress`, captioned *A deposit sent during the freeze is rejected by the program.* | At draw time the program freezes everyone's weight, then mixes the hashes of two future blocks, from different leader windows, to pick the winner. |
| 1:21–1:36 | **Verify this draw: hold on the result.** Open the finished draw and press **Verify this draw**. Hold at least 3 seconds on the result: the verdict with *Weights add up · Ticket matches · Winner matches* (or step 5, *Verified*, if this build has no summary). Scroll past the hashes; do not stop on them. Caption: *This checks the calculation. It does not prove the block producer could not influence the randomness.* | Verify this draw: my browser recomputes the ticket and winner from the on-chain record. They match. The last block's producer could still bias it; a VRF is our upgrade. |
| 1:36–1:44 | **Winners wall and sharing the win.** **Winners** in the header opens `/winners`: recent wins across every circle, newest first. Open the winner's card, press **Share your win** (**Share this win** when the demo account is not the winner) and show the proof card with its WhatsApp, X and copy-link options; the link opens that draw's verify page. Caption: *Every completed draw is a public record.* | Each winner joins the Winners wall, with a link to verify the draw, and can share the win. |
| 1:44–1:50 | **Withdraw.** Dashboard, **Withdraw** tab, **All**, then **Withdraw**. The success notice and *back in your account* appear. Caption: *Google withdrawals are submitted by LuckySave's server and can only go to your own account.* | The circle's open again, so I withdraw, only ever to my own account. |
| 1:50–1:58 | **Close.** End card: **LuckySave: prize-linked savings with draws anyone can verify.** Links: luckysave-lovat.vercel.app · github.com/gelftheshot/luckysave · Program 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ (devnet). Tracks: **Pollar · Best DeFi App · Dev3pack Ethiopia · Best App Overall**. Small print: *Devnet demo with test dollars. Not offered in Ethiopia; a real-money launch needs licensing in each market.* Hold the card about 3 seconds after the voice ends. | Next: lending yield, a VRF and a licensed pilot. LuckySave, built in Addis Ababa. |

### If a shot cannot be captured honestly

- **No live draw during the take:** use a real devnet draw recorded earlier, labelled *recorded earlier (devnet)*. Never fake the draw or the verification.
- **The verified draw says both blocks came from the same producer:** verify another draw on camera, and never claim two producers for that one.
- **The cheat inset was not captured:** leave it out. No voiceover line depends on it.
- **Google sign-in fails:** show an honestly labelled preview and say the Google step is unverified. Do not use a Phantom session as proof of Google onboarding.
- **The Google deposit used the forwarding fallback** (the success notice links a `credit_deposit`, not a `sweep_deposit`): change the 0:23 line to "Pollar pays the fee and sends them to LuckySave's deposit address; the program credits only money that really arrived."
- **The Winners wall or its share button did not ship:** cut the 1:36 shot and its line, and hold the verify result 8 seconds longer.

### If a take runs long

Cut these first; the captions carry the same information. Never cut the 0:00 answer, "Your deposit is never used for prizes", or the sentence about the last block's producer.

1. 0:48: "wallets save from the card" (say "The invite is a Solana Blink.")
2. 1:08: "from different leader windows"
3. 1:50: "Next: lending yield, a VRF and a licensed pilot." (the end card can carry it)

## Recording checklist

### Fix or confirm in the app first (these show on camera)

- [x] **"Your chance" follows the next-round rule** (draw weight `balance - fresh` over the sum of all weights). Done on 28 Nov.
- [x] **The minimum deposit is 1 USDC everywhere.** Done on 28 Nov.
- [x] **Every program error has a friendly message**, up to `DepositBoxEmpty` (6019).
- [x] **The hardened program is deployed and the live site serves it.** `/api/config` answers `"mock":false` with the featured circle and the relayer above.
- [x] **The featured circle's sponsor prize.** `/api/crank` adds $1 (`SPONSOR_PRIZE_USD`) with `fund_prize` whenever the pot is empty and someone is saving, before `start_draw` when the draw is due, and right after each draw. It pauses while the faucet wallet holds less than ten faucet grants ($20) plus the prize, so testers can still get test dollars.
- [ ] **Confirm the Google deposit route on devnet.** Make one $1 Google deposit and open the transaction in the success notice: `sweep_deposit` means the deposit box worked; `credit_deposit` means the fallback ran (see the alternative 0:23 line).
- [ ] **For any Explorer cut of the deposit, show the payment, not the sweep.** The success notice links the sweep, which the relayer pays. The USDC transfer to the deposit box has Pollar's gas wallet as fee payer.
- [ ] **The verify result reads well at a glance:** a verdict and the three checks near the button, with the hashes under a detail view. If this build has only the five steps, hold on step 5.
- [ ] **The prize card says the prize is sponsor-funded test money**, and "Add to the prize pot" is visible on a circle page.
- [ ] **The Winners wall and its share button are live.** If not, use the cut above.
- [ ] **Circles and the Blink work end to end on devnet**, including `/c/<id>` and its **Preview the blink** card with Phantom. Never show a mock as working.
- [ ] **Landing copy follows the wording rules** in docs/STORY.md ("What we do not claim").

### Devnet state before the take

- [ ] **The featured circle is past its first draw** (round 1 or more), so a new deposit shows *Counts from draw #N*. On 28 Nov at 16:50 it was still at round 0 with a $5 prize and no savers.
- [ ] **Two or three other savers have held money through a previous draw**, so the draw has eligible weight and is not postponed.
- [ ] **At least one finished draw exists**, so it can be verified.
- [ ] **The next draw is due during the take** (10-minute draws, or `update_settings` with `next_draw_at`), and the crank is running: keep `/live` open, or ping `/api/crank` every minute from cron-job.org.
- [ ] **The faucet wallet holds more than $25 of test USDC** (below ten grants plus the prize, the sponsor prize pauses) and the relayer more than 0.5 SOL (its reserve is 0.3 SOL). At a draw every 10 minutes the sponsor prize uses about $6 an hour, so top up before the take and before judging, or lengthen the interval overnight.
- [ ] **The demo Google account has no test dollars yet** for the 0:23 shot. The faucet gives one grant per address every 10 minutes, so plan retakes or use a second account.
- [ ] **The prepared circle "Study Group Savers"** exists, uses LuckySave's relayer (so Google savers can join), and has a prize.
- [ ] **A second browser profile has Phantom on devnet** (Settings > Developer Settings > Testnet Mode, then Solana Devnet) with test USDC, for the friend's **Save 1 USDC**. Do not show or claim unfurling on X: Phantom dropped Blinks support, and Dialect's registry and dial.to are paused (docs/BLINKS.md).
- [ ] **The relayer and Pollar's gas wallet both have devnet SOL.** In the Pollar dashboard, Solana is enabled, the devnet USDC mint is added with sponsored transfers on, and the site's origin is allowed.
- [ ] Explorer tabs are open on devnet.

### Screen

- [ ] Record at 1920 x 1080 with browser zoom at 110-125%, in a clean profile (no bookmarks, no unrelated extensions), with notifications off.
- [ ] Never show `.env.local`, Pollar dashboard keys, the relayer key or a personal email. Blur the Google account chooser.
- [ ] Keep a small caption on screen throughout: *Solana devnet · test dollars*.
- [ ] Label any cut or speed-up of waiting time *(sped up)*, and any earlier recording *recorded earlier (devnet)*.
- [ ] Put a source caption on every number: 0:00 (PoolTogether since 2019: Chainlink case study; PoolTogether docs), 0:14 (World Lottery Association, Annual Review 2025, FY2024) and 0:58 (Save to Win 2009 report). All are linked in docs/STORY.md.

### Voice

- [ ] Read at about 150 words per minute in a quiet room, recorded separately from the screen, then sync. Time a real read-through; the word count is only an estimate.
- [ ] Say "LuckySave" as one word.
- [ ] Add burned-in subtitles; many judges watch muted.

### Words to avoid on camera

- "lottery", "betting" or "gambling" to describe LuckySave (describing the market is fine)
- "risk-free", "guaranteed", "never lose", "no-loss" (for LuckySave), "free"
- "unriggable", "can't be rigged", "provably fair", "nobody at LuckySave can choose the winner"
- "both validators would have to collude" or "it takes two leaders to cheat": one validator, the producer of block B, can still bias a draw
- "withdraw anytime" (say: when the circle is open, I can withdraw to my own account)
- "dollars, not volatile tokens" as a difference from PoolTogether: it supports USDC too
- "available in Ethiopia", "legal everywhere", "the first"

### After recording

- [ ] Check the **exported file's** duration, not the editor timeline: 2:00 or less.
- [ ] Upload it (YouTube unlisted, or Loom), open the link while logged out, and paste it into `{{VIDEO_URL}}` in README.md and the submission form.
