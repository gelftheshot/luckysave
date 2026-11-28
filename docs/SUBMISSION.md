<!--
TEAM NOTES (delete before publishing):
- Fill {{VIDEO_URL}}. The live URL, program and pool below are the devnet deployment of 28 Nov (program and featured
  circle verified on devnet); the live site shows them only after the push, the Vercel variables and a redeploy
  (docs/OPERATIONS.md section 0).
- Prize Circles (/circles, /circles/new, /c/<id>) and the join Blink are built; they go live with that push. Never
  describe a feature the live site does not show.
- If you edit the description, recount: it must stay at 300 words or fewer.
- Before submitting, make one $1 Google deposit on the live site (OPERATIONS.md section 0, step 8). If the success
  notice links a credit_deposit (Pollar refused the deposit box and the forwarding fallback ran), say so in
  "How Pollar is integrated" and in the description's deposit-box sentence.
-->

# LuckySave: submission text

**Project name:** LuckySave

## One-liner (116 characters)

Prize-linked savings on Solana: save USDC with Google sign-in, withdraw anytime, win a weekly prize paid from yield.

## Description (297 words)

**Problem.** Betting is booming. Regulated lotteries and sports betting sold at least $441 billion in fiscal 2024; in a 2026 GeoPoll survey in six African countries, 54-64% of respondents had bet on football in the past year. Prize-linked savings keeps the thrill without spending the stake: over 22 million people hold UK Premium Bonds, and in the US Save to Win pilot, 56% of surveyed savers said they had not saved regularly before.

**Solution.** LuckySave brings prize-linked savings to digital dollars. Sign in with Google (no seed phrase) and save USDC on Solana; Pollar sponsors the fees, so savers pay no gas. Google deposits land in each saver's own deposit box, which the program empties only into that saver's savings. Withdraw anytime, only to yourself. The pool's yield funds a weekly prize; deposits are never used for prizes.

**How it works.** Your chance is your share of the money held since the last draw, so last-minute deposits can't buy a draw. At draw time the program freezes every saver's weight, then picks the winner from the hashes of two future blocks, normally made by two different validators. The prize joins the winner's savings; every input is stored on-chain. "Verify this draw" recomputes the winner in your browser.

**Why Solana.** Low fees make sponsored gas practical, programs can read recent block hashes on-chain, and Blinks spread a circle through one link.

**Built this weekend.** An Anchor program (eleven instructions, LiteSVM tests); a Next.js app with Pollar sign-in, Phantom, a live draw and an in-browser verifier; server routes for Pollar deposits and withdrawals; Prize Circles and Blinks. On devnet the prize is simulated (fund_prize); on mainnet it would come from lending yield.

**Tracks:** Pollar, Best DeFi App, Dev3pack Ethiopia, Best App Overall. Built in Addis Ababa during the hackathon.

## How Pollar is integrated

Pollar runs LuckySave's money flow for Google users, using `@pollar/react` and `@pollar/core` 0.12.0. Google sign-in creates a Pollar-managed Solana account with no seed phrase. To save, the app calls Pollar's `sendPayment` to send USDC to the saver's own deposit box, an address the LuckySave program controls, and Pollar's gas wallet pays the fee, so savers pay no gas. Pollar-managed wallets cannot sign custom program instructions, so our server then calls the program's `sweep_deposit`, which anyone may call: it moves the box into the savings vault and credits only the box's owner, so not even our server can redirect a deposit. If Pollar refuses that program-owned address, the app falls back to a forwarding address: the server verifies the saver's Pollar access token (`POST /v3/tokens/verify`), confirms on-chain that the payment came from that saver, and calls `credit_deposit`, which credits only money sitting unallocated in the vault, once per payment. To withdraw, the server signs for the verified saver, and the program pays out only to that saver's own token account.

## Links

- Live demo (devnet): https://luckysave-lovat.vercel.app
- Demo video (2:00 or less): {{VIDEO_URL}}
- Code: https://github.com/gelftheshot/luckysave
- Program (devnet): [2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet)
- Savings pool ("LuckySave Global", circle 14404972323098870850): [8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd](https://explorer.solana.com/address/8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd?cluster=devnet)

## Sources for the numbers above

- World Lottery Association, Annual Review 2025 (FY2024): https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025
- GeoPoll, Betting in Africa 2026 (mobile survey of 2,866 people in six countries): https://www.geopoll.com/blog/betting-africa-2026/
- NS&I press release, 18 Aug 2026 (over 22 million Premium Bonds holders): https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products
- Save to Win: 2009 Final Project Results (56% had not saved regularly; self-reported, 6,027 respondents): https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf

The full fact sheet, with caveats, is in [STORY.md](STORY.md).
