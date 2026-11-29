# LuckySave: submission text

Copy each field into the Dev3pack form as written. The names and numbers match the [README](../README.md).

## Form fields

| Field | Value |
|---|---|
| Project name | LuckySave |
| Tagline (58 characters) | Save USDC on Solana, win prizes in draws anyone can verify |
| One-liner (116 characters) | Prize-linked USDC savings and fair grant draws on Solana: Google sign-in, and every draw verifiable in your browser. |
| Contract address (program ID, Solana devnet) | `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ` |
| Hub | Addis Ababa |
| Live link | https://luckysave-lovat.vercel.app |
| Repo | https://github.com/gelftheshot/luckysave |
| Video | https://youtu.be/s8BqLLFfzzI |

## Category and tracks

- **Main track** (automatic): an Anchor program deployed on devnet that the app's core flow calls for every save, withdrawal, draw and grant.
- **Pollar:** Google saving runs on Pollar: its sign-in creates the saver's Solana wallet, and its gasless `sendPayment` funds every Google deposit.
- **ElevenLabs:** the home page reads LuckySave out loud in five languages, with recordings made by the ElevenLabs text-to-speech API.
- **DeFi** (optional): an on-chain savings protocol in PoolTogether's category: USDC held in program vaults, permissionless draws, prizes credited and grants paid by the program, with lending yield for the prize pot next.
- **Ethiopia local:** built at the Addis Ababa hub. Fair Grants makes allocation draws checkable by anyone, the kind of public draw Addis Ababa had to annul for its condominium homes.

## Description (295 words)

**The problem.** People spend heavily on chance: regulated lotteries and sports betting sold at least US$441.1 billion in FY2024 (World Lottery Association), and many of the people who play don't save regularly.

**Why blockchain.** On Solana, the program, not a company, picks each winner; anyone can re-check every draw in the browser; and deposits can only be withdrawn to the saver's own account.

**The solution.** LuckySave is prize-linked savings: sign in with Google (through Pollar) or Phantom, save devnet USDC, and one saver wins each draw's sponsor-funded prize; deposits are never used for prizes. An Anchor program holds each Prize Circle's USDC vault. Wallet savers call `deposit` and `withdraw`; Google savers pay into a per-saver deposit-box PDA that only `sweep_deposit` empties, into their savings. Anyone can call `start_draw` to freeze the weights, then `draw`, which picks the winner from two block hashes read from the SlotHashes sysvar. Circles are shared as Solana Actions (Blinks).

Fair Grants reuses the draw: sponsors fund grants and people apply with Google or a wallet, with no ticket or entry fee. After the deadline the program locks the applicant list's hash, picks distinct recipients from two later block hashes and pays them USDC; the browser re-checks it, with a tamper test.

**Proof.** Live on devnet (program `2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ`): Phantom or Google sign-in, USDC transfers, and each transaction's signature and Confirmed status in the app. Proof transactions are in docs/PROOF.md, and Try to cheat simulates six real attacks on the live program, each refused. Pollar is core: its Google sign-in creates the saver's wallet, its gasless `sendPayment` funds each Google deposit, and our server checks its access tokens before acting. Built this weekend by a solo builder: one Anchor program for both pillars (89 Rust tests) and a Next.js app (387 tests).

## How Pollar is integrated

Pollar runs LuckySave's money flow for Google users, through `@pollar/react` and `@pollar/core` 0.12.0. Google sign-in creates a Pollar-managed Solana account with no seed phrase. To save, the app calls Pollar's `sendPayment` to send USDC to the saver's own deposit box, an address the LuckySave program controls, and Pollar's gas wallet pays the fee, so savers pay no gas. Pollar-managed wallets cannot sign custom program instructions, so our server then calls the program's `sweep_deposit`, which anyone may call: it moves the box into the savings vault and credits only the box's owner. To withdraw, the server verifies the saver's Pollar access token (`POST /v3/tokens/verify`) and signs for that saver, and the program pays out only to the saver's own token account. The same token check lets a Google user apply for a Fair Grant, which arrives as plain USDC in their Pollar wallet. An account bar opens Pollar's own modals: wallet balance, receive by QR code, transaction history and sessions. If Pollar refuses the deposit-box address, the app falls back to a forwarding address, and the program's `credit_deposit` credits only money that really reached the vault, once per payment.

## How ElevenLabs is used

LuckySave uses ElevenLabs text-to-speech so people can listen to how it works instead of reading it. The home page has a "Listen" player with recordings in English, Spanish, Portuguese, French and Hindi, and a transcript of each. Our script `app/scripts/generate-voice.mjs` sends the texts in `app/lib/voice-explainers.json` to the ElevenLabs API (`eleven_multilingual_v2`, voice Eric) and writes one MP3 per language, which the `VoiceExplainer` component plays. The demo video's narration was made with ElevenLabs too.

Code: https://github.com/gelftheshot/luckysave/blob/main/app/scripts/generate-voice.mjs

## Links

- Live demo (devnet): https://luckysave-lovat.vercel.app
- Try to cheat (no wallet needed): https://luckysave-lovat.vercel.app/try-to-cheat
- Demo video (1:59 or less): https://youtu.be/s8BqLLFfzzI (transcript: [VIDEO-TRANSCRIPT.md](VIDEO-TRANSCRIPT.md))
- Code: https://github.com/gelftheshot/luckysave
- Program (devnet): [2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ](https://explorer.solana.com/address/2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ?cluster=devnet)
- Featured circle ("LuckySave Global", id 14404972323098870850): [8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd](https://explorer.solana.com/address/8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd?cluster=devnet)
- Every devnet transaction behind the claims: [PROOF.md](PROOF.md)

## Sources for the numbers above

- World Lottery Association, Annual Review 2025 (FY2024): https://publications.world-lotteries.org/annual-reviews/wla-infographics-annual-review-2025
- Addis Fortune on the annulled Addis Ababa condominium lottery: https://addisfortune.news/city-admin-annuls-condominium-lottery-draw

The full sourced fact sheet is in [STORY.md](STORY.md); the Fair Grants evidence is in the README's "Pillar 2: Fair Grants".
