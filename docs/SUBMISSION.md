<!--
TEAM NOTES (delete before publishing):
- Fill {{LIVE_URL}}, {{VIDEO_URL}}, {{PROGRAM_ID}} and {{POOL_ADDRESS}}.
  PROGRAM_ID should be 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ (Anchor.toml); confirm it is deployed on devnet.
- Prize Circles and Blinks were still being built when this was written: the program side and the join Action were
  in the working tree, and the circle page and create-circle UI were not. If either is not live at submission
  time, delete it from "Why Solana" and "Built this weekend". Never describe unshipped features as built.
- If you edit the description, recount: it must stay at 300 words or fewer.
-->

# LuckySave: submission text

**Project name:** LuckySave

## One-liner (116 characters)

Prize-linked savings on Solana: save USDC with Google sign-in, withdraw anytime, win a weekly prize paid from yield.

## Description (285 words)

**Problem.** Betting is booming. Regulated lotteries and sports betting sold at least $441 billion in fiscal 2024; in a 2026 GeoPoll survey in six African countries, 54-64% of respondents had bet on football in the past year. Prize-linked savings keeps the thrill without spending the stake: over 22 million people hold UK Premium Bonds, and in the US Save to Win pilot, 56% of surveyed savers said they had not saved regularly before.

**Solution.** LuckySave brings prize-linked savings to digital dollars. Sign in with Google (no seed phrase) and save USDC on Solana; Pollar sponsors the fees, so savers pay no gas. Withdraw anytime, only to yourself. The pool's yield funds a weekly prize; deposits are never used for prizes.

**How it works.** Your chance is your share of the money held since the last draw, so last-minute deposits can't buy a draw. At draw time the program freezes every saver's weight, then waits for a future block whose hash doesn't exist yet. It picks the winner from that hash, adds the prize to their savings and stores every input on-chain. "Verify this draw" recomputes the winner in your browser.

**Why Solana.** Low fees make sponsored gas practical, programs can read recent block hashes on-chain, and Blinks spread a circle through one link.

**Built this weekend.** An Anchor program (ten instructions, LiteSVM tests); a Next.js app with Pollar sign-in, Phantom, a live draw and an in-browser verifier; server routes for Pollar deposits and withdrawals; Prize Circles and Blinks. On devnet the prize is simulated (fund_prize); on mainnet it would come from lending yield.

**Tracks:** Pollar, Best DeFi App, Dev3pack Ethiopia, Best App Overall. Built in Addis Ababa; not offered in Ethiopia; launching only where licensed.

## How Pollar is integrated

Pollar runs LuckySave's money flow for Google users, using `@pollar/react` and `@pollar/core` 0.12.0. Google sign-in creates a Pollar-managed Solana account with no seed phrase. To save, the app calls Pollar's `sendPayment` to send USDC to the pool's address, and Pollar's gas wallet pays the fee, so savers pay no gas. Pollar-managed wallets cannot sign custom program instructions, so our server verifies the saver's Pollar access token (`POST /v3/tokens/verify`), confirms on-chain that the payment reached the vault from that saver, and calls `credit_deposit`. The program credits only money that is sitting unallocated in the vault, and a receipt account stops the same payment from being credited twice. To withdraw, the server signs for the verified saver, and the program pays out only to that saver's own token account.

## Links

- Live demo (devnet): {{LIVE_URL}}
- Demo video (2:00 or less): {{VIDEO_URL}}
- Code: https://github.com/gelftheshot/luckysave
- Program (devnet): {{PROGRAM_ID}}
- Savings pool: {{POOL_ADDRESS}}

## Sources for the numbers above

- World Lottery Association, Annual Review 2025 (FY2024): https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025
- GeoPoll, Betting in Africa 2026 (mobile survey of 2,866 people in six countries): https://www.geopoll.com/blog/betting-africa-2026/
- NS&I press release, 18 Aug 2026 (over 22 million Premium Bonds holders): https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products
- Save to Win: 2009 Final Project Results (56% had not saved regularly; self-reported, 6,027 respondents): https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf

The full fact sheet, with caveats, is in [STORY.md](STORY.md).
