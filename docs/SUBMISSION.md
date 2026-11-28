<!--
TEAM NOTES (delete before publishing):
- Fill {{VIDEO_URL}} here and in README.md.
- Before submitting, make one $1 Google deposit on the live site and open the transaction in the success notice.
  sweep_deposit means the deposit box worked. If it is credit_deposit (Pollar refused the box address and the
  forwarding fallback ran), say so in the Pollar paragraph below.
- The Winners wall sentence assumes the wall and its share button are live. If they did not ship, delete that paragraph.
- If you edit the description, recount it: it must stay at 300 words or fewer.
-->

# LuckySave: submission text

**Project name:** LuckySave

## One-liner (117 characters)

Prize-linked savings on Solana: sign in with Google, save USDC, win sponsor-funded prizes in draws anyone can verify.

## Description (293 words)

**Problem.** Regulated lotteries and sports betting sold at least $441 billion in fiscal 2024, and in a 2026 GeoPoll survey in six African countries, 54-64% of respondents had bet on football in the past year. Prize-linked savings keeps the thrill without spending the stake: over 22 million people hold UK Premium Bonds, and in Michigan's Save to Win pilot, 56% of surveyed savers said they had not saved regularly before.

**Solution.** LuckySave is prize-linked savings on Solana. Sign in with Google, with no wallet app or seed phrase, and save USDC; savers pay no gas (Pollar sponsors it). Your deposit is never used for prizes. Prizes come from sponsors, such as an employer or a community group, and on mainnet from lending interest. On devnet the prize is sponsor-funded test money. Withdrawals go only to the saver.

**What's different from PoolTogether**, which pioneered the model and supports USDC too: Google onboarding with no gas, Prize Circles any group can run and share as a Solana Blink, per-saver deposit boxes the program can only credit to their owner, new money that counts from the next round, and a "Verify this draw" button that recomputes every winner in the browser.

**How the draw works.** The program freezes each saver's weight, then mixes the hashes of two future blocks from different leader windows. The producer of the later block could still bias a draw by skipping its slots, so a VRF is the upgrade path. Every input is stored on-chain.

**Celebrating winners.** Each winner joins a public Winners wall, with a link to verify that draw, and can share the win.

**Built this weekend:** an Anchor program (eleven instructions, 60 tests) and a Next.js app (170+ tests), live on devnet with a draw every 10 minutes.

## How Pollar is integrated

Pollar runs LuckySave's money flow for Google users, through `@pollar/react` and `@pollar/core` 0.12.0. Google sign-in creates a Pollar-managed Solana account with no seed phrase. To save, the app calls Pollar's `sendPayment` to send USDC to the saver's own deposit box, an address the LuckySave program controls, and Pollar's gas wallet pays the fee, so savers pay no gas. Pollar-managed wallets cannot sign custom program instructions, so our server then calls the program's `sweep_deposit`, which anyone may call: it moves the box into the savings vault and credits only the box's owner. If Pollar refuses that program-owned address, the app falls back to a forwarding address: the server verifies the saver's Pollar access token (`POST /v3/tokens/verify`), confirms on-chain that the payment came from that saver, and calls `credit_deposit`, which credits only money that really reached the vault, once per payment. To withdraw, the server verifies the token and signs for that saver, and the program pays out only to the saver's own token account.

## Links

- Live demo (devnet): https://luckysave-lovat.vercel.app
- Demo video (2:00 or less): {{VIDEO_URL}}
- Code: https://github.com/gelftheshot/luckysave
- Program (devnet): [2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet)
- Featured circle ("LuckySave Global", id 14404972323098870850): [8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd](https://explorer.solana.com/address/8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd?cluster=devnet)

## Sources for the numbers above

- World Lottery Association, Annual Review 2025 (FY2024): https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025
- GeoPoll, Betting in Africa 2026 (mobile survey of 2,866 people in six countries): https://www.geopoll.com/blog/betting-africa-2026/
- NS&I press release, 18 Aug 2026 (over 22 million Premium Bonds holders): https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products
- Save to Win: 2009 Final Project Results (56% had not saved regularly; self-reported, 6,027 respondents): https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf

The full fact sheet, with caveats, is in [STORY.md](STORY.md).
