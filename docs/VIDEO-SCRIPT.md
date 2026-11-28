# LuckySave demo video script

- **Length:** 1:58. Pollar's limit is 2:00 and the main track's is under 3:00, so one video covers both.
- **Voiceover:** 261 words, about 1:44 of speech at 150 words per minute. That leaves about 14 seconds of pauses, mostly for the end card.
- **Numbers are written as they should be spoken.** Every number shown on screen carries a source caption.
- **Placeholders:** `{{LIVE_URL}}`, `{{PROGRAM_ID}}`, `{{POOL_ADDRESS}}`, `{{VIDEO_URL}}` and `{{CHEAT_COMMAND}}` (see the checklist).

## Script

| Time | On screen | Voiceover (exact words) |
|---|---|---|
| 0:00–0:10 | **Hook.** Dark title card. A large number counts up to **$441.1 billion**. Caption: *Regulated lottery and sports betting sales, FY2024. Source: World Lottery Association, Annual Review 2025.* At about 0:07, cut to the LuckySave landing page. | Regulated lotteries and sports betting sold over four hundred forty-one billion dollars in fiscal twenty twenty-four. LuckySave turns that thrill into savings. |
| 0:10–0:22 | **Google sign-in.** Landing page with live pool stats. Click **Continue with Google**. The Google account chooser appears (demo account, email blurred). The dashboard opens with *Signed in as …*. Caption: *No seed phrase. No wallet to install.* | Meet LuckySave: prize-linked savings in digital dollars, on Solana. I sign in with Google, and Pollar creates my account. No seed phrase, no wallet to install. |
| 0:22–0:34 | **Deposit.** Dashboard, **Add money** tab. Tap **$5**, then **Save $5.00**. Pollar confirms, and a success notice appears with *View transaction on Solana Explorer*. Two-second cut to Explorer showing that the fee payer is Pollar's gas wallet, not the saver. Caption: *Fee sponsored by Pollar · devnet test dollars.* | I save five test dollars. Pollar sends them to the pool and sponsors the fee, so I pay no gas. The program only credits money that actually arrived. |
| 0:34–0:45 | **Your chance.** Balance card: *Your savings $5.00* and *Your chance this round* in large numbers, with the note saying when the new $5 starts counting. Caption: *Your chance = your share of the money held since the last draw.* | My chance is my share of the pool. New money counts from the next round, so nobody can buy a draw at the last minute. |
| 0:45–0:59 | **Prize Circle and Blink.** In the Phantom session (creating a circle is a wallet-signed instruction), **Create a Prize Circle** named *Study Group Savers* and approve. The circle page shows its own prize pot, saver count and countdown. **Share as Blink** copies the `/c/<id>` link. An X post unfurls it into the Blink card with **Save N USDC** buttons. In a second browser (the friend, with Phantom on devnet), press **Save 1 USDC** and approve. The circle now shows 2 savers. One-second cut: the same link in a WhatsApp chat. Caption: *In WhatsApp, the same link opens the circle page.* | Groups can run their own draw. I create a Prize Circle for my study group and share it as a Solana Blink. On X, friends with a wallet can join from the post. |
| 0:59–1:15 | **Live draw.** The **/live** page shows *Waiting for the winning block* and *Deposits are frozen at $…*, while *Blocks to go* counts down from 8 to 0. Then *Reading the winning block…*, the winner reveal with the prize, and **View the draw transaction on Solana Explorer**. Caption: *Devnet: the prize is simulated yield (fund_prize). On mainnet it would come from lending.* | The program freezes every saver's weight, then waits for a future block whose hash doesn't exist yet. The block lands, the program picks the winner, and the prize, simulated yield on devnet, goes into their savings. |
| 1:15–1:27 | **Verify this draw.** Past draws, then the draw that just finished. Press **Verify this draw**. The five steps appear one by one: *Collect the public inputs*, *Hash them together with SHA-256*, *Turn it into a ticket number*, *Find who holds that ticket* (one row marked *← holds the winning ticket*), and *Verified*. | Don't trust us: press Verify this draw. Your browser rebuilds the winner from the on-chain record and gets the same answer. Nobody at LuckySave can choose the winner. |
| 1:27–1:36 | **Cheat attempt.** An inset labelled *Recorded during the draw* shows a terminal running `{{CHEAT_COMMAND}}`, which sends a `deposit` while the pool is drawing. The output shows `Error Code: DrawInProgress` and the program's message *A prize draw is in progress…*. Optional: the failed transaction on Explorer. | During that draw, I tried to sneak in a deposit after the freeze. The program itself rejected it: draw in progress. |
| 1:36–1:44 | **Withdraw anytime.** Dashboard, **Withdraw** tab. Tap **Max**, then **Withdraw $5.00**. A success notice appears, *Withdrawals always go back to your own account.* is visible, and *In your account, not saved yet* shows the dollars back. | And I can withdraw anytime. My five dollars come back, only ever to my own account. |
| 1:44–1:58 | **Close.** End card: **LuckySave: turning betting into saving**. *Over 22 million people hold UK Premium Bonds (NS&I, 18 Aug 2026).* Tracks: **Pollar · Best DeFi App · Dev3pack Ethiopia · Best App Overall**. Links: {{LIVE_URL}} · github.com/gelftheshot/luckysave · Program {{PROGRAM_ID}} (devnet). Small print: *Devnet demo with test dollars. Not offered in Ethiopia; mainnet launch only where licensed.* Hold the card about 3 seconds after the voice ends. | Over twenty-two million people hold UK Premium Bonds. LuckySave brings prize savings to anyone with a Google account: turning betting into saving, built in Addis Ababa. |

### If you cannot catch the draw window for the cheat

The pool is in the Drawing state for only a few seconds, from `start_draw` until `draw`. If the deposit cannot be fired inside that window, show the early-draw attempt instead. Right after the draw, send `start_draw` and record the `DrawNotReady` error. Use this replacement line, which has the same timing (21 words):

> Then I tried to cheat by starting the next draw early. The program itself rejected it: the draw is not ready.

### If a take runs long

Cut these first. The captions already carry the same information.

1. 0:10: drop "No seed phrase, no wallet to install." (caption shows it)
2. 0:45: drop "for my study group"
3. 1:15: drop "Don't trust us:"

## Recording checklist

### Fix or confirm in the app first (these show on camera)

- [ ] **"Your chance this round" must follow the next-round rule.** `app/components/Dashboard.tsx` currently divides the saver's `balance` by `totalPrincipal`. The program draws on `balance - fresh` divided by the sum of all those weights. As it stands, the 0:34 shot would contradict the voiceover after round 1.
- [ ] **The minimum deposit is 1 USDC in the program, but the app still says and checks $0.10.** It appears in `app/lib/constants.ts`, `lib/actions.ts`, `components/MoneyPanel.tsx`, `app/api/credit/route.ts`, `lib/errors.ts` and the landing page's "as little as 10 cents". A Pollar payment between $0.10 and $0.99 would reach the vault and then fail to credit.
- [ ] **Add the three newest program errors to `lib/errors.ts`:** `InvalidDrawInterval`, `NextDrawTooFar` and `RemainderTooSmall` (codes 6015 to 6017). Without them, a partial withdrawal that leaves under $1 shows no friendly message.
- [ ] **Landing copy.** "Never lose a cent", "nobody loses" and "Everyone keeps every cent they put in" sound like guarantees; we say instead that prizes come only from yield and deposits can be withdrawn anytime. "Every dollar is a ticket" ignores the next-round rule. All of this is on screen at 0:10.
- [ ] **Cheat path.** The UI disables saving during a draw (*Paused during the draw*), so the rejection must come from a transaction sent straight to the program. Prepare `{{CHEAT_COMMAND}}`, for example a script that waits for the pool's status to become Drawing and then sends `deposit`. Check that it prints the program's error, not a client-side message.
- [ ] **Circles and the Blink work end to end on devnet**, including the circle page at `/c/<id>`, which the Blink link opens outside X. If a feature is not live, cut its shot and its line; never show a mock as working.
- [ ] **Creating a circle (`initialize_pool`) needs a wallet signature**, and a Google (Pollar) account cannot sign it. Record the 0:45 shot from the Phantom session. Or open a circle created earlier and change the line to "I open my study group's Prize Circle and share it as a Solana Blink."
- [ ] **Google sign-in only works in circles that use LuckySave's relayer.** If the circle shown in WhatsApp should accept Google savers, create it with LuckySave's relayer key.

### Devnet state before the take

- [ ] The program `{{PROGRAM_ID}}` is deployed and the pool `{{POOL_ADDRESS}}` is initialized. The app's environment points at them, so the demo-mode banner must not appear.
- [ ] The relayer and Pollar's gas wallet both have devnet SOL. In the Pollar dashboard, Solana is enabled, the devnet USDC mint is added with sponsored transfers on, and the site's origin is allowed.
- [ ] The prize pot is funded with `fund_prize`, so a prize is visible.
- [ ] Two or three other savers have held money through a previous draw. New money counts only from the next round, so without them the draw has no eligible weight and is postponed.
- [ ] At least one finished draw exists, so it can be verified.
- [ ] The demo Google account holds test USDC (use **Get test dollars**).
- [ ] The next draw is due during the take (`update_settings` with `next_draw_at`), and the crank is running: keep **/live** open or call `/api/crank`.
- [ ] A backup circle is created in advance. A second browser profile has Phantom on devnet for the friend's **Join**, and the Blink card renders in X with a Blink-enabled wallet extension. If X does not unfurl it, show the card in a Blink viewer such as dial.to and say nothing about X.
- [ ] Explorer tabs are open on devnet.

### Screen

- [ ] Record at 1920 x 1080 with browser zoom at 110-125%, in a clean profile (no bookmarks, no unrelated extensions), with notifications off.
- [ ] Never show `.env.local`, Pollar dashboard keys, the relayer key or a personal email. Blur the Google account chooser.
- [ ] Keep a small caption on screen throughout: *Solana devnet · test dollars*.
- [ ] Label any cut or speed-up of waiting time *(sped up)*. Never fake the draw or the verification.
- [ ] Put a source caption on every number: 0:00 (World Lottery Association, Annual Review 2025, FY2024) and 1:44 (NS&I, 18 Aug 2026). Recheck nsandi.com on the day of recording.

### Voice

- [ ] Read at about 150 words per minute in a quiet room, recorded separately from the screen, then sync.
- [ ] Say "LuckySave" as one word.
- [ ] Add burned-in subtitles; many judges watch muted.

### Words to avoid on camera

- "lottery", "betting" or "gambling" to describe LuckySave (describing the market is fine)
- "risk-free", "guaranteed", "never lose"
- "can't be rigged", "impossible to cheat"
- "free transactions" (say instead: savers pay no gas, because Pollar sponsors the fees)
- "available in Ethiopia", "legal everywhere", "the first"

### After recording

- [ ] Check the **exported file's** duration, not the editor timeline: 2:00 or less.
- [ ] Upload it (YouTube unlisted, or Loom), open the link while logged out, and paste it into `{{VIDEO_URL}}` in the README and the submission form.
