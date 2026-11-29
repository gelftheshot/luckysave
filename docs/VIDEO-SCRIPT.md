# LuckySave demo video script

> **The final narration is in [`docs/VIDEO-TRANSCRIPT.md`](VIDEO-TRANSCRIPT.md)**, exactly as spoken in the video. This file is the shot plan and recording checklist.

- **Story order:** the problem first, then why blockchain, then the solution and the live proof on devnet.
- **Length:** 1:59 at most, measured on the exported file. Pollar requires 2:00 or less and the main track under 3:00, so one video covers both.
- **Voiceover:** 264 words, written as they should be spoken. Start speaking within the first second; no music.
- **Export with burned-in subtitles** (open captions in the video file itself, not only an .srt) that match the narration exactly: many judges watch muted.
- **Pacing:** use prepared state (a circle and a grant draw set up before recording), one idea per shot, and hold each piece of evidence (balances, signatures, verdicts, Explorer pages) for 2-3 seconds, not on raw hashes.
- **Every number shown on screen carries a source caption.**
- **Values:** live site https://luckysave-lovat.vercel.app, program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`, featured circle "LuckySave Global" `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd` (id 14404972323098870850, a draw due every 10 minutes), relayer `8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68`, devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. Still a placeholder: `https://youtu.be/s8BqLLFfzzI`.

## Shot list

A small badge stays on screen throughout: *Solana devnet · test dollars*.

| # | Shot (on screen) | Voiceover (exact words) |
|---|---|---|
| 1 | **The problem.** Dark card; a number counts up to '$441.1 billion'; under it 'spent on lotteries and sports betting in one year'. Source caption: 'Regulated lottery and sports betting sales, FY2024. Source: World Lottery Association, Annual Review 2025.' Ends on the question 'Could that thrill build savings?' | Lotteries and betting sold over four hundred forty billion dollars in twenty twenty-four. Could that thrill build savings instead? |
| 2 | **Why blockchain, and the solution.** Title card over a blurred hero image: 'Isn't this PoolTogether?' Then five lines appear one by one: 'Google sign-in: no wallet app, seed phrase or gas (Pollar)', 'Prize Circles shared as Blinks', 'Verify every draw in your browser', 'New money counts from the next round', 'Per-saver deposit boxes'. Small source caption at the bottom: 'PoolTogether pioneered no-loss prize savings on Ethereum in 2019. Sources: Decrypt, June 2019; PoolTogether docs.' | LuckySave is prize-linked savings on Solana. On a blockchain, the program, not a company, picks each winner, anyone can re-check every draw, and only you can withdraw your savings. |
| 3 | **Sign in and save.** Live site home page (hero, stats strip), click 'Continue with Google' to show Pollar's sign-in window with the Google option (do not sign in; close it). Then the demo wallet connects (label: 'demo wallet, devnet'), the dashboard appears, 'Get test dollars' adds $2, enter $2 and 'Save', then the saved balance. Label waits '(sped up)'. Labels: *Pollar sign-in window (not signed in here)*, *demo wallet on devnet*, *(sped up)*. | Savers sign in with Google through Pollar: no wallet app, no seed phrase, and Pollar pays the gas. Here, a devnet test wallet gets two test USDC and saves them through our Anchor program. |
| 4 | **Your chance.** Dashboard balance card: 'Your chance' showing 'Counts from draw #N' for the new money. Gentle zoom on the card. | New money counts from the next round, so a last-minute deposit can't buy the prize. |
| 5 | **Prize Circle, Blink and sponsors.** Circle page 'Dev3pack Builders' (/c/6853354726502551537): prize pot, savers, countdown; scroll to the in-app Blink card preview and the join QR code; then the sponsor list naming the sponsor. Caption: 'Devnet: sponsor-funded test dollars. Mainnet plan: interest from lending.' Labels: *prepared before recording*. | Groups run their own Prize Circle and invite friends with a Blink. Sponsors fund the prizes; deposits are never used for prizes. |
| 6 | **Live draw.** /live during a due draw: 'Savings are frozen', the two block numbers, 'Blocks to go' counting down, 'Reading the two winning blocks', then the winner and prize and 'View transaction on Solana Explorer'. If no draw can be captured live, use a real devnet draw recorded earlier and label it 'recorded earlier (devnet)'. Never fake it. THEN open the draw transaction on Solana Explorer (https://explorer.solana.com/tx/<signature>?cluster=devnet) and hold 2-3 s on the signature with status Success. Labels: *(sped up) if waits are cut*. | At draw time the program freezes everyone's weight, then mixes two future block hashes from separate leader windows to pick the winner, in a real devnet transaction. |
| 7 | **Verify this draw.** /winners -> open a finished draw -> press 'Verify this draw'. Hold 3+ seconds on the verdict and its checks (weights add up, ticket matches, winner matches). Do not linger on raw hashes. | Verify this draw: my browser recomputes the winner from the on-chain record. It matches. Anyone can re-check any draw, at any time. |
| 8 | **Try to cheat.** /try-to-cheat signed out, no wallet. Press three attacks; each card turns red with the program's own error: dust deposit -> AmountTooSmall; redirect a Google saver's withdrawal -> ConstraintTokenOwner; start the draw early -> DrawNotReady. Caption: 'Real attack transactions, simulated against the live devnet program. Nothing is signed or sent.' | Anyone can try to cheat. Each button simulates a real attack on the live program. Dust deposits, redirected withdrawals, early draws: all refused. |
| 9 | **Pillar 2: Fair Grants.** Section title card 'Pillar 2: Fair Grants: grants handed out by a draw anyone can check' (about 2 s). Then the open 'Builder grants' page (/grants/38LfxdUCbhLCgPrG8DzsiyvVhX478AeGo4BUwmLwGsLn) showing 'Apply with Google' and the public applicant list (do not apply). Then cut to the finished 'Study grants (demo)' page (/grants/5z4SZu4mNRyBBkAu5zYLfh9zmSKs2F6Yi45zir7biXea): 3 grants funded, 10 applicants, 'List locked' with its hash, the two block hashes, three recipients marked Paid with Explorer links; press Verify (green), then Tamper test (red). Caption: 'No ticket and no entry fee: sponsors pay. Devnet test dollars.' Labels: *prepared before recording, devnet*. | Pillar two is Fair Grants. A sponsor funds grants and people apply with Google. At the deadline the list locks with its hash, two future blocks pick the recipients, and the program pays them. Verify: green. Add one name after the lock: red. |
| 10 | **Withdraw and history.** Dashboard (demo wallet): 'Withdraw', choose an amount that leaves 0 or at least $1, confirm; success notice. Caption: 'Withdrawals only ever go to the saver's own account.' THEN show the History list with green Confirmed badges and short signatures, held 2-3 s. Labels: *demo wallet on devnet*. | Savers withdraw only to their own account, and the app's history shows every transaction's signature and status. |
| 11 | **End card.** End card: logo, 'LuckySave: chance, used for good.', 'Save & Win · Fair Grants', links: luckysave-lovat.vercel.app · github.com/gelftheshot/luckysave · Program ID (Solana devnet): 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ, shown in full and legible. Small print: 'Devnet demo with test dollars. Voice: ElevenLabs.' Hold about 2 s after the voice ends. | LuckySave, live on Solana devnet, built in Addis Ababa. Chance, used for good. |

### If a shot cannot be captured live

- **No live draw during the take:** use a real devnet draw recorded earlier, labelled *recorded earlier (devnet)*. Never fake a draw, a verification or an attack result.
- **Try to cheat shows a different error than expected:** show the error the page really shows, and change the on-screen labels to match.

### If a take runs long

Cut these first; the captions and the cards on screen carry the same information. Never cut the problem line or "deposits are never used for prizes".

1. Live draw: "from separate leader windows"
2. Try to cheat: "Dust deposits, redirected withdrawals, early draws: all refused." (the cards on screen show it)
3. End card: "built in Addis Ababa" (the end card can carry it)

## Recording checklist

### Confirm in the app first (these show on camera)

- [ ] **`/try-to-cheat` works signed out**, and each card shows the program's error named in the Try to cheat shot.
- [x] **Fair Grants is live on devnet:** the program upgrade is deployed (545,496 bytes, byte-identical to the tested build) and a full draw ran on 28 Nov: lock, pick, pay, then **Verify** green and **Tamper test** red (docs/PROOF.md).
- [ ] **The sponsor list names "LuckySave devnet sponsor"** on the circle page: the crank's $1 prize carries a memo since this round. Older gifts show as "LuckySave's devnet sponsor" (recognised by key).
- [ ] **The circle page shows the in-app Blink card and the join QR code.** Show those on camera (docs/BLINKS.md).
- [ ] **Landing copy follows the wording guide** in docs/STORY.md.

### Devnet state before the take

- [ ] **The featured circle is past its first draw**, so a new deposit shows *Counts from draw #N*.
- [ ] **Two or three other savers have held money through a previous draw**, so the draw has eligible weight and is not postponed.
- [ ] **At least one finished draw exists**, so it can be verified.
- [ ] **A draw is due during the take.** Keep `/live` open; the scheduled crank (`.github/workflows/crank.yml`, every 15 minutes) and any open page run due draws. To force one, run the workflow by hand (Actions > Scheduled crank > Run workflow).
- [ ] **The prepared circle "Dev3pack Builders"** exists, uses LuckySave's relayer (so Google savers can join), and has a prize.
- [ ] **The two prepared grant draws load:** "Study grants (demo)" (finished: 10 applicants, 3 paid; Verify green, Tamper test red) and "Builder grants" (open until Sunday 29 Nov, 14:03 UTC).
- [ ] **The faucet wallet holds more than $25 of test USDC** (below ten $2 grants plus the $1 prize, the sponsor prize pauses) and the relayer more than 0.5 SOL (its reserve is 0.3 SOL). At a draw every 10 minutes the sponsor prize uses up to $6 an hour.
- [ ] **The demo wallet has no test dollars yet** for the sign-in-and-save shot. The faucet gives one grant per address every 10 minutes, so plan retakes or use a second wallet.
- [ ] Explorer tabs are open on devnet.

### Screen

- [ ] Record at 1920 x 1080 with browser zoom at 110-125%, in a clean profile (no bookmarks, no unrelated extensions), with notifications off.
- [ ] Never show `.env.local`, secrets or keys, the Pollar dashboard or a personal email.
- [ ] Label any cut or speed-up of waiting time *(sped up)*, and any earlier recording *recorded earlier (devnet)*.
- [ ] Put a source caption on every number: the $441.1 billion card (World Lottery Association, Annual Review 2025, FY2024) and the PoolTogether line (Decrypt, June 2019; PoolTogether docs). All are linked in docs/STORY.md.

### Voice

- [ ] Say "LuckySave" as one word, and check the voice against the exact narration above.

### Words to avoid on camera

- "lottery", "betting" or "gambling" to describe LuckySave (describing the market, or other funders' grant lotteries, is fine); "raffle" or "prize" for Fair Grants
- "risk-free", "guaranteed", "never lose", "no-loss" (for LuckySave), "free money", "free" (about money or entry)
- "unriggable", "can't be rigged", "provably fair", "nobody at LuckySave can choose the winner"
- "withdraw anytime" (say: when the circle is open, I can withdraw to my own account)
- "X shows the Blink card in your feed", "works in any wallet"
- "dollars, not volatile tokens" as a difference from PoolTogether: it supports USDC too
- "the first"

### After recording

- [ ] **Export with burned-in subtitles** (checked against the exact voiceover above).
- [ ] Check the **exported file's** duration, not the editor timeline: 1:59 or less.
- [ ] Upload it (YouTube unlisted, or Loom), open the link while logged out, and paste it into `https://youtu.be/s8BqLLFfzzI` in README.md and the submission form.
