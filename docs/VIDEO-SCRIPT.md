# LuckySave demo video script

- **Length:** 1:59. Pollar's limit is 2:00 and the main track's is under 3:00, so one video covers both.
- **The first 15 seconds answer the judges' question, "Isn't this PoolTogether?"**, with LuckySave's four differences, on screen and in the voiceover.
- **Voiceover:** 257 words, about 1:43 of speech at 150 words per minute. That leaves about 16 seconds of pauses, mostly for the end card.
- **Numbers are written as they should be spoken.** Every number shown on screen carries a source caption.
- **Values:** live site https://luckysave-lovat.vercel.app, program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`, featured circle `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd` (id 14404972323098870850). Still a placeholder: `{{VIDEO_URL}}`.

## Script

| Time | On screen | Voiceover (exact words) |
|---|---|---|
| 0:00–0:15 | **Isn't this PoolTogether?** Title card over the LuckySave landing page: *Isn't this PoolTogether?* Four lines appear one by one as they are spoken: **Dollars (USDC), not SOL or volatile tokens** · **Google sign-in: no wallet, no seed phrase, no gas (Pollar)** · **Prize Circles any group can run, shared as Solana Blinks** · **Every draw verifiable in your browser; new money counts from the next round**. Small caption: *PoolTogether: no-loss prize savings on Ethereum since 2019. Source: Chainlink case study; Decrypt.* | Isn't this PoolTogether? Same idea, new audience: dollars only; Google sign-in, no wallet, seed phrase or gas; prize circles shared as Blinks; and draws you verify in-browser, where new money counts from the next round. |
| 0:15–0:25 | **Hook.** Dark title card. A large number counts up to **$441.1 billion**. Caption: *Regulated lottery and sports betting sales, FY2024. Source: World Lottery Association, Annual Review 2025.* At about 0:23, cut to the LuckySave landing page. | Regulated lotteries and sports betting sold over four hundred forty-one billion dollars in fiscal twenty twenty-four. LuckySave turns that thrill into savings. |
| 0:25–0:33 | **Google sign-in.** Landing page with live pool stats. Click **Continue with Google**. The Google account chooser appears (demo account, email blurred). The dashboard opens with *Signed in as …*. Caption: *No seed phrase. No wallet to install.* | Meet LuckySave: prize-linked savings on Solana. I sign in with Google, and Pollar creates my account. |
| 0:33–0:45 | **Deposit into my own deposit box.** Dashboard, **Add money** tab. Tap **$5**, then **Save $5.00**. Under the button the steps show: *Opening your deposit box (first time only)…*, *Sending $5.00 to your deposit box (the fee is on Pollar)…*, *Adding it to your savings…*. A success notice appears. Two-second cut to Explorer showing the payment, whose fee payer is Pollar's gas wallet, not the saver (see the checklist: the notice links the sweep, which the relayer pays). Caption: *Fee sponsored by Pollar · devnet test dollars · only the program can move a deposit box, into its owner's savings.* | I save five test dollars. Pollar pays the fee and sends them to my own deposit box; the program can only add it to my savings. |
| 0:45–0:54 | **Your chance.** Balance card: *Your savings $5.00* and *Your chance*: before the first draw a percentage (all money counts); after a draw, new money shows *Counts from draw #N* with *About X% then, if nothing changes (an estimate)*. Caption: *Your chance = your share of the money held since the last draw (before the first draw, all money counts).* | My chance is my share of the money held since the last draw, so a last-minute deposit can't buy a draw. |
| 0:54–1:06 | **Prize Circle and Blink.** In the Phantom session (creating a circle is a wallet-signed instruction), **Create a Prize Circle** named *Study Group Savers* and approve. The circle page shows its own prize pot, saver count and countdown. **Copy link** copies the `/c/<id>` link. In a second browser (the friend, with Phantom on devnet), open the link: the **Preview the blink** card renders the circle's Solana Action (title, live stats, **Save 1 USDC** / **Save 5 USDC**). Press **Save 1 USDC** and approve in Phantom; the card says *You're saving in Study Group Savers*. The circle now shows 2 savers. One-second cut: the same link in a WhatsApp chat. Caption: *A Solana Action (Blink) that any spec client can render. In WhatsApp, the link opens the circle page.* Speed up the waits and label them *(sped up)*. | Groups can run their own draw. I create a Prize Circle and share it as a Solana Blink. Friends with a wallet save from it in one click. |
| 1:06–1:20 | **Live draw.** The **/live** page shows *Waiting for the winning blocks* and *Savings are frozen: $… held since the last draw is in this one*, with the two block numbers, while *Blocks to go* counts down from 17 to 0 (about 7 seconds). Then *Reading the two winning blocks…*, the winner reveal with the prize, and **View transaction on Solana Explorer**. Caption: *Devnet: the prize is simulated yield (fund_prize). On mainnet it would come from lending.* | The program freezes every saver's weight, then waits for two future blocks, normally from different producers. It picks the winner, and the prize, simulated yield on devnet, goes into their savings. |
| 1:20–1:31 | **Verify this draw.** Past draws, then the draw that just finished. Press **Verify this draw**. The five steps appear one by one: *Collect the public inputs* (block A and block B, each with its slot, hash and producer, and *Two different block producers contributed randomness to this draw*), *Hash them together with SHA-256*, *Turn it into a ticket number*, *Find who holds that ticket* (one row marked *← holds the winning ticket*), and *Verified*. | Press Verify this draw: your browser rebuilds the winner from the on-chain record and gets the same answer. Nobody at LuckySave can choose the winner. |
| 1:31–1:40 | **Cheat attempt.** An inset labelled *Recorded during the draw* shows a terminal running `node scripts/cheat-deposit.mjs --keypair demo-wallet.json --land` (in `app/`), which waits for the draw to start and then sends a `deposit` while the pool is drawing. The output shows `Error Code: DrawInProgress` and the program's message *A prize draw is in progress…*. Optional: the failed transaction on Explorer. | During that draw, I tried to sneak in a deposit after the freeze. The program rejected it: draw in progress. |
| 1:40–1:46 | **Withdraw anytime.** Dashboard, **Withdraw** tab. Tap **All**, then **Withdraw $5.00**. A success notice appears, *Withdrawals always go back to your own account.* is visible, and *In your account, not saved yet* shows the dollars back. | And I can withdraw anytime, only ever to my own account. |
| 1:46–1:59 | **Close.** End card: **LuckySave: turning betting into saving**. *Over 22 million people hold UK Premium Bonds (NS&I, 18 Aug 2026).* Tracks: **Pollar · Best DeFi App · Dev3pack Ethiopia · Best App Overall**. Links: luckysave-lovat.vercel.app · github.com/gelftheshot/luckysave · Program 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ (devnet). Small print: *Devnet demo with test dollars. Not offered in Ethiopia; mainnet launch only where licensed.* Hold the card about 3 seconds after the voice ends. | Over twenty-two million people hold UK Premium Bonds. LuckySave brings prize savings to anyone with a Google account. Built in Addis Ababa. |

### If you cannot catch the draw window for the cheat

The pool is in the Drawing state for only about 7 to 15 seconds, from `start_draw` until `draw` (the draw waits for both blocks, 17 slots). If the deposit cannot be fired inside that window, show the early-draw attempt instead. Right after the draw, send `start_draw` and record the `DrawNotReady` error. Use this replacement line, which has the same timing (20 words):

> Then I tried to cheat by starting the next draw early. The program rejected it: the draw is not ready.

### If a take runs long

Cut these first. The captions already carry the same information.

Never cut the 0:00 answer: the first 15 seconds must still answer "Isn't this PoolTogether?" with all four differences (the title card carries them in full).

1. 0:25: drop "prize-linked savings on Solana" ("Meet LuckySave. I sign in with Google…")
2. 1:20: drop "Nobody at LuckySave can choose the winner." (the Verified step on screen says it)
3. 0:54: drop "in one click"

## Recording checklist

### Fix or confirm in the app first (these show on camera)

- [x] **"Your chance" follows the next-round rule.** Done on 28 Nov: the dashboard divides the saver's draw weight (`balance - fresh`) by the sum of all weights, as the program does.
- [x] **The minimum deposit is 1 USDC everywhere.** Done on 28 Nov in the app, the routes and the error messages.
- [x] **Every program error has a friendly message**, up to `DepositBoxEmpty` (6019).
- [x] **Deploy the hardened program before recording.** Done on 28 Nov: devnet runs the current build and the featured circle exists. The live site still needs the push, the Vercel variables and a redeploy (docs/OPERATIONS.md section 0).
- [ ] **Confirm the Google deposit route on devnet.** The 0:33 shot assumes the deposit box: the steps *Opening your deposit box…* and *Adding it to your savings…* appear. Whether Pollar accepts a program-owned (off-curve) address has not been tested. If it refuses, the app falls back to LuckySave's forwarding address (featured circle only): then say instead "Pollar pays the fee and sends them to LuckySave's deposit address; the program credits only money that actually arrived."
- [ ] **For the 0:33 Explorer cut, show the payment, not the sweep.** The success notice links the sweep transaction, which the relayer pays. Open the saver's address (Show on-chain details > Your Solana address) and pick the USDC transfer to the deposit box: its fee payer is Pollar's gas wallet.
- [ ] **The verified draw shows "Two different block producers contributed randomness".** The draw page reads the leader schedule. If it says both blocks came from the same producer, verify another draw on camera; never claim two producers for that draw.
- [x] **Landing copy.** Done on 28 Nov: the hero reads "Save in dollars. Withdraw anytime. Win prizes." with "Prizes come only from interest (on this devnet demo a sponsor funds them). Your deposit is never used for prizes." The guarantee phrases ("never lose a cent", "nobody loses", "keeps every cent", "provably fair", "never at risk") are gone from the pages, the footer, the winner reveal ("Everyone else's savings are untouched."), the share texts, the link previews and the blink image. docs/SPEC.md still quotes the old hero line; its owner should update it.
- [x] **Cheat path.** The UI disables saving during a draw (*Paused during the draw*), so the rejection must come from a transaction sent straight to the program: `app/scripts/cheat-deposit.mjs` polls the circle every 200 ms, sends `deposit` the moment it is Drawing, and prints the program's `DrawInProgress` lines from the logs (`--land` records the failed transaction on chain for the optional Explorer cut). Rehearse it once: the wallet needs a little SOL and a token account for the circle's USDC, and the live page must be open so the draw starts.
- [ ] **Circles and the Blink work end to end on devnet**, including the circle page at `/c/<id>` and its **Preview the blink** card, which runs the Action with Phantom. If a feature is not live, cut its shot and its line; never show a mock as working.
- [ ] **Creating a circle (`initialize_pool`) needs a wallet signature**, and a Google (Pollar) account cannot sign it. Record the 0:54 shot from the Phantom session. Or open a circle created earlier and change the line to "I open my study group's Prize Circle and share it as a Solana Blink."
- [ ] **Google sign-in only works in circles that use LuckySave's relayer.** If the circle shown in WhatsApp should accept Google savers, create it with LuckySave's relayer key.

### Devnet state before the take

- [ ] The program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` is deployed and the pool `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd` is initialized (both done on 28 Nov). The live site's environment points at them, so the demo-mode banner must not appear (docs/OPERATIONS.md section 0).
- [ ] The relayer and Pollar's gas wallet both have devnet SOL. In the Pollar dashboard, Solana is enabled, the devnet USDC mint is added with sponsored transfers on, and the site's origin is allowed.
- [ ] The prize pot is funded, so a prize is visible. On the featured circle the server adds a $1 sponsor prize after each draw when someone is saving (`SPONSOR_PRIZE_USD`; raise it for the take, or add more with "Add to the prize pot").
- [ ] Two or three other savers have held money through a previous draw. New money counts only from the next round, so without them the draw has no eligible weight and is postponed.
- [ ] At least one finished draw exists, so it can be verified.
- [ ] The demo Google account holds test USDC (use **Get test dollars**).
- [ ] The next draw is due during the take (`update_settings` with `next_draw_at`), and the crank is running: keep **/live** open or call `/api/crank`.
- [ ] A backup circle is created in advance. A second browser profile has Phantom on devnet (Settings → Developer Settings → Testnet Mode on, network Solana Devnet) for the friend's **Save 1 USDC** on the circle page's **Preview the blink** card. Do not show or claim unfurling on X: Phantom dropped Blinks and Dialect's registry and dial.to are paused (docs/BLINKS.md).
- [ ] Explorer tabs are open on devnet.

### Screen

- [ ] Record at 1920 x 1080 with browser zoom at 110-125%, in a clean profile (no bookmarks, no unrelated extensions), with notifications off.
- [ ] Never show `.env.local`, Pollar dashboard keys, the relayer key or a personal email. Blur the Google account chooser.
- [ ] Keep a small caption on screen throughout: *Solana devnet · test dollars*.
- [ ] Label any cut or speed-up of waiting time *(sped up)*. Never fake the draw or the verification.
- [ ] Put a source caption on every number: 0:00 (PoolTogether since 2019: Chainlink case study and Decrypt, linked in docs/STORY.md), 0:15 (World Lottery Association, Annual Review 2025, FY2024) and 1:46 (NS&I, 18 Aug 2026). Recheck nsandi.com on the day of recording.

### Voice

- [ ] Read at about 150 words per minute in a quiet room, recorded separately from the screen, then sync.
- [ ] Say "LuckySave" as one word.
- [ ] Add burned-in subtitles; many judges watch muted.

### Words to avoid on camera

- "lottery", "betting" or "gambling" to describe LuckySave (describing the market is fine)
- "risk-free", "guaranteed", "never lose"
- "can't be rigged", "impossible to cheat"
- "both validators would have to collude" or "it takes two leaders to cheat": one validator, the producer of block B, can still bias a draw (README "Randomness & Economics")
- "free transactions" (say instead: savers pay no gas, because Pollar sponsors the fees)
- "available in Ethiopia", "legal everywhere", "the first"

### After recording

- [ ] Check the **exported file's** duration, not the editor timeline: 2:00 or less.
- [ ] Upload it (YouTube unlisted, or Loom), open the link while logged out, and paste it into `{{VIDEO_URL}}` in the README and the submission form.
