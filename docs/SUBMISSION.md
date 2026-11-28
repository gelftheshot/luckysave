<!--
TEAM NOTES (delete before publishing):
- Fill {{VIDEO_URL}} here and in README.md.
- Before submitting, make one $1 Google deposit on the live site and open the transaction in the success notice.
  sweep_deposit means the deposit box worked. If it is credit_deposit (Pollar refused the box address and the
  forwarding fallback ran), say so in the Pollar paragraph below.
- The Fair Grants and Try to cheat paragraphs assume both are live. Checked 28 Nov 22:11 EAT: the program upgrade is
  deployed on devnet (program data 545,496 bytes, byte-identical to target/deploy/luckysave.so) and
  `node scripts/check-cheats.mjs` gets all six attacks refused. BUT devnet had no grant draw yet (0 FairDraw
  accounts): seed one with `node scripts/seed-fair.mjs` (docs/OPERATIONS.md) so judges see a real draw on /grants.
  After the next Vercel deploy, check that /grants and /try-to-cheat load signed out.
- If you edit the description, recount it: it must stay at 300 words or fewer, and the one-liner at 120 characters.
-->

# LuckySave: submission text

**Project name:** LuckySave

## One-liner (116 characters)

Prize-linked USDC savings and fair grant draws on Solana: Google sign-in, and every draw verifiable in your browser.

## Description (291 words)

**Problem.** Regulated lotteries and sports betting sold at least $441 billion in fiscal 2024. Prize-linked savings keeps the thrill without spending the stake: over 22 million people hold UK Premium Bonds. Grants and visas are also handed out by lotteries that applicants cannot check: the US voided its DV-2012 visa lottery after a coding error picked 98% of selectees from the first two days.

**Pillar 1: Save & Win.** Sign in with Google, with no wallet app or seed phrase, and save USDC; savers pay no gas (Pollar sponsors it). Your deposit is never used for prizes: sponsors fund them on devnet, and lending interest would on mainnet. Withdraw whenever the circle is open, only to your own account. Compared with PoolTogether, which pioneered the model: Google onboarding, Prize Circles shared as Solana Blinks, per-saver deposit boxes, new money that counts from the next round, and a "Verify this draw" button that recomputes every winner in the browser.

**Pillar 2: Fair Grants.** A sponsor posts grants and funds them; people apply with Google or a wallet, with no ticket. The program locks the applicant list's hash before any random number exists, picks different recipients from two later block hashes, and pays them USDC. Verify turns green; a tamper test turns red.

**Try to cheat.** Without a wallet, anyone can simulate real attacks on the live program (a dust deposit, a redirected withdrawal, an early draw, a fake randomness account) and see each one refused with the program's own error.

**Honest limits.** The later block's producer could still bias a draw; a VRF is the upgrade path. Devnet test dollars, not audited.

**Built this weekend:** one Anchor program for both pillars (80+ tests) and a Next.js app (300+ tests), live on devnet.

## How Pollar is integrated

Pollar runs LuckySave's money flow for Google users, through `@pollar/react` and `@pollar/core` 0.12.0. Google sign-in creates a Pollar-managed Solana account with no seed phrase. To save, the app calls Pollar's `sendPayment` to send USDC to the saver's own deposit box, an address the LuckySave program controls, and Pollar's gas wallet pays the fee, so savers pay no gas. Pollar-managed wallets cannot sign custom program instructions, so our server then calls the program's `sweep_deposit`, which anyone may call: it moves the box into the savings vault and credits only the box's owner. To withdraw, the server verifies the saver's Pollar access token (`POST /v3/tokens/verify`) and signs for that saver, and the program pays out only to the saver's own token account. The same token check lets a Google user apply for a Fair Grant, which arrives as plain USDC in their Pollar wallet. An account bar opens Pollar's own modals: wallet balance, receive by QR code, transaction history and sessions. If Pollar refuses the deposit-box address, the app falls back to a forwarding address, and the program's `credit_deposit` credits only money that really reached the vault, once per payment.

## Links

- Live demo (devnet): https://luckysave-lovat.vercel.app
- Try to cheat (no wallet needed): https://luckysave-lovat.vercel.app/try-to-cheat
- Demo video (1:59 or less): {{VIDEO_URL}}
- Code: https://github.com/gelftheshot/luckysave
- Program (devnet): [2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet)
- Featured circle ("LuckySave Global", id 14404972323098870850): [8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd](https://explorer.solana.com/address/8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd?cluster=devnet)

## Sources for the numbers above

- World Lottery Association, Annual Review 2025 (FY2024): https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025
- NS&I press release, 18 Aug 2026 (over 22 million Premium Bonds holders): https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products
- IEEE Spectrum on the voided DV-2012 visa lottery (98% of selectees from the first two days of registration): https://spectrum.ieee.org/us-state-department-diversity-lottery-fiasco-root-causes-explained

The full fact sheet, with caveats, is in [STORY.md](STORY.md); the Fair Grants evidence is in the README's "Pillar 2: Fair Grants".
