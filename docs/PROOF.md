# LuckySave: devnet proof

Real transactions on Solana devnet, made on 28 Nov 2026 between 14:50 and 15:07 UTC (17:50 to 18:07 EAT) through the
live site's own API routes (https://luckysave-lovat.vercel.app) and the program's own instructions, by
`app/scripts/seed-demo.mjs`. Every link opens Solana Explorer on devnet. The money is Circle's devnet test USDC, which
has no value.

> **These are not real users.** demo-1, demo-2 and demo-3 are demo wallets that the LuckySave builders created and ran
> from their own machine, so the circles have savers to draw from. The "main wallet" is the builders' own devnet wallet.
> It is the program's upgrade authority and the featured circle's creator. The relayer is the site's server key.
> Today's winners on `/winners` are these demo wallets.

## The links used in the README

| Placeholder | Signature | What it is |
|---|---|---|
| `{{DEPOSIT_TX}}` | [`9HLWbBAi5sCq9YgYKKLnxFoJ6v8hGL8hdiFjwx5irLHqgkZW9aMNZAXM29GDd5rH1SmAuYTUWCobiFN9pYFVn2Z`](https://explorer.solana.com/tx/9HLWbBAi5sCq9YgYKKLnxFoJ6v8hGL8hdiFjwx5irLHqgkZW9aMNZAXM29GDd5rH1SmAuYTUWCobiFN9pYFVn2Z?cluster=devnet) | The live `POST /api/sweep`: the relayer pays the fee for `sweep_deposit`, which moves $2 from demo-2's deposit box into demo-2's savings (`Deposited`, via = 2) |
| `{{DRAW_TX}}` | [`5UGa3kH161k7Vp4XNcLweo4nAKbd8jq2qbwa2na5YpFi8Q7CPqouDqPQRiMXAaH5JatWkZnqYMywMobxbaGu9YC7`](https://explorer.solana.com/tx/5UGa3kH161k7Vp4XNcLweo4nAKbd8jq2qbwa2na5YpFi8Q7CPqouDqPQRiMXAaH5JatWkZnqYMywMobxbaGu9YC7?cluster=devnet) | The `draw` that picked the winner of LuckySave Global's draw #1: demo-1 won the $5 prize. Verified at [/draws/1](https://luckysave-lovat.vercel.app/draws/1) |
| `{{WITHDRAW_TX}}` | [`3NnJ53RCwscPB8q6zu8GDXNzhesAbco1jszT4qSxESFd9Yy2Zoa9A5iRYCds619Nro9rHgJT1pVNXthTZtMKkAav`](https://explorer.solana.com/tx/3NnJ53RCwscPB8q6zu8GDXNzhesAbco1jszT4qSxESFd9Yy2Zoa9A5iRYCds619Nro9rHgJT1pVNXthTZtMKkAav?cluster=devnet) | demo-1 withdraws $1 from LuckySave Global to its own token account (`withdraw`, signed by demo-1) |

How the README uses them (the placeholders are filled):

- **`{{DEPOSIT_TX}}` is not a Google deposit.** The README row says "A Google deposit". This sweep is the same on-chain
  step a Google deposit ends with (deposit box, then `sweep_deposit`). But demo-2 paid its box with a plain USDC
  transfer signed by its own keypair, standing in for Pollar's payment. No Google sign-in or Pollar was involved. Either
  reword the row (for example "A deposit through a deposit box, the route Google deposits use"), or make one real $1
  Google deposit on the live site and use its `sweep_deposit` signature.
- **`{{DRAW_TX}}`'s prize** is the $5 the featured circle's creator (the main wallet) put in with `fund_prize` when the
  circle was created. For a draw whose prize carries a named sponsor memo, use the Dev3pack Builders draw below
  (`2YfC8QXL…`), whose $1 prize came with the memo "LuckySave sponsor: Dev3pack Builders".

## Circles

| Circle | Id | Address | Live page |
|---|---|---|---|
| LuckySave Global (featured) | `14404972323098870850` | `8Ck6dk8ZtFDYga1WSCo1qr85BUEGoDcFmLxygT18EUdd` | https://luckysave-lovat.vercel.app/c/14404972323098870850 |
| Dev3pack Builders (new, created by demo-1, draws every 15 minutes) | `6853354726502551537` | `74F2eUVaBAcDiwTjGAFuDjy7DHyzPx7a69c7UsTXuEcZ` | https://luckysave-lovat.vercel.app/c/6853354726502551537 |

| Weekly Savers (created by the main wallet at 18:37 UTC; draws every 7 days, so the "start the draw early" attack on `/try-to-cheat` always has a draw that is genuinely early) | `5878853882894334137` | `FXBofeNxgdPNQq1ZqFodGbviwBRqPBhxsN5F1hx1Wznr` | https://luckysave-lovat.vercel.app/c/5878853882894334137 |

Dev3pack Builders' blink (Solana Action): https://luckysave-lovat.vercel.app/api/actions/join?pool=6853354726502551537

Weekly Savers: [`initialize_pool`](https://explorer.solana.com/tx/487JM226LbepvCpXgDs2Ae9MstYokDmerVfqKhM4oWCWi6mL4tKk4N7Lk7yCVVPuGh6BYRYCMy5BESkf1b9YN6Gu?cluster=devnet), then the main wallet's $1 [`deposit`](https://explorer.solana.com/tx/3FbLG71AQtfpdCSuQvdzXe9ccoXyCgZsYbAn4v9vfViRWjTS7umuos5QYeDokpcU8vHepHSrUzZ2gKYvdnNK6d3z?cluster=devnet).

## Program upgrade: Fair Grants added (28 Nov, 18:34 UTC)

The program was upgraded in place to add Fair Grants (nine new instructions in new files). Every Save & Win
instruction, account, event and error code is unchanged. All 89 Rust tests passed on the deployed binary: 39 Save & Win
integration tests, 22 Fair Grants tests and 28 unit tests.

- [Upgrade transaction](https://explorer.solana.com/tx/397ScP38CMoRqpq1evWqHx5boBo4joaw2eBnn1sztT46vegwsZAXCoWuG2UFWAxvbwese6DPxyUC312QF8bW9vVr?cluster=devnet), slot 527,319,102. The program is now 545,496 bytes; ProgramData was extended by 141,128 bytes first.
- **The bytes on-chain are the binary that was tested.** The first 545,496 bytes of `solana program dump` have SHA-256
  `a91543ab6ff072833dc89ce6aea294d9b5cef80e76eb661345fdb4dd3d586782`, the same as the `target/deploy/luckysave.so`
  that passed the tests.
- **Save & Win still works after the upgrade.** LuckySave Global's draw #2 ran on the new program through the live crank:
  [`start_draw`](https://explorer.solana.com/tx/5GCpk3g7UFn4fnu8f87xPPnwe4iUfAynPw595HUhZTKfMoUTnxcuxUFmswUaGnENCpuPyeQdN8LB1eyLPK9Qqrjt?cluster=devnet),
  then [`draw`](https://explorer.solana.com/tx/5gBntPy8XpeEFFZBQdRkeNnAdNdqr6ebuD8ozZjp9yffE3sbokP3HugwdpWJ5eQ89vJXnoPNdcCmkvtxe3TigdvH?cluster=devnet)
  with the crank's $1 sponsor prize. `node app/scripts/check-cheats.mjs` against the upgraded program: all six attacks
  were refused with the expected errors.

## Draws

Both draws were run through the live crank only (`GET /api/crank`, which the relayer signs), and both were verified.

| Draw | Frozen weights | Ticket | Winner | Prize | Verified | Draw transaction | Live page |
|---|---|---|---|---|---|---|---|
| LuckySave Global #1 | demo-1 $2, demo-2 $2 (4,000,000) | 1,177,800 | demo-1 | $5 | Yes | [`5UGa3kH1…baGu9YC7`](https://explorer.solana.com/tx/5UGa3kH161k7Vp4XNcLweo4nAKbd8jq2qbwa2na5YpFi8Q7CPqouDqPQRiMXAaH5JatWkZnqYMywMobxbaGu9YC7?cluster=devnet) | [/draws/1](https://luckysave-lovat.vercel.app/draws/1) (HTTP 200) |
| Dev3pack Builders #1 | demo-3 $2, demo-2 $1 (3,000,000) | 99,764 | demo-3 | $1 | Yes | [`2YfC8QXL…66zhMvob`](https://explorer.solana.com/tx/2YfC8QXLoDncsJxphwtpAr9XMwAV71ausS3bFeJa6Jpf7sdwxAX1vrwVE4u8z4pS98jinxqWarNbuwLn66zhMvob?cluster=devnet) | [/c/6853354726502551537/draws/1](https://luckysave-lovat.vercel.app/c/6853354726502551537/draws/1) (HTTP 200) |

**How they were verified.** The script loads the app's own `app/lib/verifyDraw.ts` and runs it on each `DrawRecord`
read from chain, with exactly the inputs the "Verify this draw" panel (`components/VerifyPanel.tsx`) gives it. It then
applies `verifySummary` from `app/lib/guidance.ts`, the verdict the panel shows. Both draws passed all three checks
(weights add up, ticket matches, winner matches). The recomputed `random` matched the stored value, and blocks A and B
sit where the rule says (A at the target slot, B at target + 8). The network's leader schedule shows that two different
validators produced blocks A and B in both draws. As the app itself says, this checks the calculation. It does not prove
that a block producer could not influence the randomness.

The page checks only confirm that the pages answer HTTP 200. They render in the browser, which runs the same
`lib/verifyDraw.ts` when you press "Verify this draw".

## Fair Grants on devnet (28 Nov, 20:03 to 20:06 UTC)

Run with `app/scripts/seed-fair.mjs` against the upgraded program. The organizer is the builders' main wallet. The
applicants are throwaway demo keypairs, and every entry is co-signed by the site's relayer, as the program requires.
Nothing here involved a real person.

**"Study grants (demo)": finished.** 3 grants of $2, 10 applicants, a 3-minute deadline.
[Live page with Verify and Tamper test](https://luckysave-lovat.vercel.app/grants/5z4SZu4mNRyBBkAu5zYLfh9zmSKs2F6Yi45zir7biXea),
draw `5z4SZu4mNRyBBkAu5zYLfh9zmSKs2F6Yi45zir7biXea`.

| Step | Transaction |
|---|---|
| Create the draw and fund the vault with $6 (`create_fair_draw` + `fund_fair_draw`) | [`Y7RUm7FA…`](https://explorer.solana.com/tx/Y7RUm7FAidxAiw7m5ag9zB1MBrRFvYPk1d4KZsYxRDyVJPgkJEBFyFWDysLs3kZoqtbgJTEMAHxA2hwfn3Nwfx2?cluster=devnet) |
| Applicants 1-4, 5-8 and 9-10 (`enter_fair_draw`, each co-signed by the relayer) | [`5JYeLRv1…`](https://explorer.solana.com/tx/5JYeLRv1aEASjMSVTvuAaKiUTCdfxQe1oBd43ZU7teMEVKnc1Fev84gK9z27S4gKnvQyAxQKfjDmmqCjxokFkyjr?cluster=devnet), [`sZdirR24…`](https://explorer.solana.com/tx/sZdirR24sFK8jpXcwaC1aytuyfe1u49KuX3iNXgdh6PcjFh4CSVWXBnmajjMemi6GhK7NRCXUcmeWfY8ShbJjCK?cluster=devnet), [`5JDwmKsu…`](https://explorer.solana.com/tx/5JDwmKsuNmXqfEfjGaLNSB2YNqBmH8HHtcESinGcPrpLbMFcYQKSe314GE9BXep9ZBtaYoUATM6Je9nv39Djpxfz?cluster=devnet) |
| Lock the list at the deadline (`commit_fair_draw`) | [`3YadfBCK…`](https://explorer.solana.com/tx/3YadfBCKD8HmNvoJpNzuDCh8me4CsFL1tGAszNn86J8PgE7amU3UxsmXopb18dYMVMPfTLUrZVZguMVZbMdv5DDt?cluster=devnet) |
| Pick 3 recipients from blocks 527,341,920 and 527,341,928 (`reveal_fair_draw`, no re-arm) | [`2N6zn7FC…`](https://explorer.solana.com/tx/2N6zn7FCM8QyEUE8LGjqFDsvs5sYuq9PVaJf1HqzSjP2JGt2PVFPux7jmWQU3KSUxuG4MnC6RjZmxot8qoDvJy6K?cluster=devnet) |
| Pay applicants #9, #4 and #5 $2 each (`pay_fair_winner` ×3) | [`EuNuWY85…`](https://explorer.solana.com/tx/EuNuWY85Dats2sMbBwr4zeTNEKHR5RYxGQiqYhGeHcRiJ8B3HWXiGjXbhcborx8YngLyTzSVvx7tXXCPV5xvW8f?cluster=devnet) |

**Verified.** The app's own `lib/verifyFair.ts`, the code behind the page's **Verify** button, was run on the account
read from chain. Result: `ok`, complete, no problems. The recomputed list hash matches the locked one, and the
recomputed picks [8, 3, 4] (0-based) match the stored recipients. Its `tamperTest`, which adds one made-up applicant
after the lock, gets a different list hash, different picks [1, 10, 2], and the verdict "The applicant list does not
match the fingerprint locked on chain: the list changed after the lock."

**"Builder grants": open for judges.** 2 grants of $1, 3 demo applicants so far, applications close Sunday 29 Nov 2026,
14:03:31 UTC. Anyone can apply with Google (no wallet) or Phantom:
[live page](https://luckysave-lovat.vercel.app/grants/38LfxdUCbhLCgPrG8DzsiyvVhX478AeGo4BUwmLwGsLn),
draw `38LfxdUCbhLCgPrG8DzsiyvVhX478AeGo4BUwmLwGsLn`,
[create and fund](https://explorer.solana.com/tx/5KTdVFNRhMt6bQdPbWEmh6RHVnH5DhsSF6fHSRaTaT1YY2hhASohJ5JbNvfvrwJUjASTcQTLCCyzfQRnH13iaVmh?cluster=devnet),
[3 demo applicants](https://explorer.solana.com/tx/1ybLNi1JiuEzhHGcD2JtSEXJRDT899UTTD5Pi9UswyCVWS79SJSfdEwxruHEj6Uw4mTz3HUvvzsQfBXxfYVkEBN?cluster=devnet).
The scheduled crank (`.github/workflows/crank.yml`) locks, picks and pays it after the deadline.

## Every transaction, in order

| # | Time (UTC) | What it shows | Signed by | Transaction |
|---|---|---|---|---|
| 1 | 14:50:57 | Live faucet (`POST /api/faucet`, `sol: true`): $2 test USDC and 0.05 SOL to demo-1 | Site's faucet wallet (the relayer) | [`27Q8uKYB4dHB2gumc24zP3SRztAQYXWPNLR9MHqTcqtT7vnH58fLqvvu6Gxg5AKdfysxz4TYtfXseGEC6zM9xuwZ`](https://explorer.solana.com/tx/27Q8uKYB4dHB2gumc24zP3SRztAQYXWPNLR9MHqTcqtT7vnH58fLqvvu6Gxg5AKdfysxz4TYtfXseGEC6zM9xuwZ?cluster=devnet) |
| 2 | 14:51:01 | Live faucet: $2 and 0.05 SOL to demo-2 | Site's faucet wallet | [`5Lifoe7WKpZLCyh8YKNo2PpfJ9hA2iygU42PrspJEJjFFzJkS8A1Eszw1rczGWD4WX6Z5daX1LXS58WcGawHdP8z`](https://explorer.solana.com/tx/5Lifoe7WKpZLCyh8YKNo2PpfJ9hA2iygU42PrspJEJjFFzJkS8A1Eszw1rczGWD4WX6Z5daX1LXS58WcGawHdP8z?cluster=devnet) |
| 3 | 14:51:07 | Live faucet: $2 and 0.05 SOL to demo-3 | Site's faucet wallet | [`5tnjXbGm4sxrho4Qb3LjNAwqJKim6VfzryVKPnjQ3Z5LDvpc3gjo1NHAe5SJbPSNBANwyCkq1XcyW8bonWVErJua`](https://explorer.solana.com/tx/5tnjXbGm4sxrho4Qb3LjNAwqJKim6VfzryVKPnjQ3Z5LDvpc3gjo1NHAe5SJbPSNBANwyCkq1XcyW8bonWVErJua?cluster=devnet) |
| 4 | 14:51:17 | demo-2 pays $2 into its deposit box `2wsfamLcm6CE8x5Heg7NPmRp2DQ5qQ3yQQxKsEqxWNS4` (the PDA `["deposit", pool, owner]`): a plain USDC transfer, which also opens the box's token account | demo-2 | [`G6fvTVEQ18r5pnm1U2BhvBiTnsP3UQyHR342wvGrAu8yiQiSVex1FLHnoiaGkb5EhYJfb6FwXw691dxNV145QBr`](https://explorer.solana.com/tx/G6fvTVEQ18r5pnm1U2BhvBiTnsP3UQyHR342wvGrAu8yiQiSVex1FLHnoiaGkb5EhYJfb6FwXw691dxNV145QBr?cluster=devnet) |
| 5 | 14:51:20 | demo-1 saves $2 in LuckySave Global with the program's own `deposit` (the Phantom path; `Deposited`, via = 0) | demo-1 | [`t4AzZeq4BjhAVBLrB6MbnmPAWV7tPyPGovHRQr6CHrbjS7HcjHs23ZqYSpmBvN5rW3sWJNvz79LGFv7gNtfQdiL`](https://explorer.solana.com/tx/t4AzZeq4BjhAVBLrB6MbnmPAWV7tPyPGovHRQr6CHrbjS7HcjHs23ZqYSpmBvN5rW3sWJNvz79LGFv7gNtfQdiL?cluster=devnet) |
| 6 | 14:51:23 | **`{{DEPOSIT_TX}}`** Live `POST /api/sweep`: `sweep_deposit` moves the box's $2 into demo-2's savings (`Deposited`, via = 2). The relayer only pays the fee; the box decides who is credited | Relayer | [`9HLWbBAi5sCq9YgYKKLnxFoJ6v8hGL8hdiFjwx5irLHqgkZW9aMNZAXM29GDd5rH1SmAuYTUWCobiFN9pYFVn2Z`](https://explorer.solana.com/tx/9HLWbBAi5sCq9YgYKKLnxFoJ6v8hGL8hdiFjwx5irLHqgkZW9aMNZAXM29GDd5rH1SmAuYTUWCobiFN9pYFVn2Z?cluster=devnet) |
| 7 | 14:51:24 | demo-1 creates the Prize Circle "Dev3pack Builders" (`initialize_pool`, as `/circles/new` does: a random id, the site's relayer, the featured circle's mint, draws every 15 minutes) | demo-1 | [`4VUuoxY3wkXUTsxr7ePz8AZhtRABFwUJuwX1wByqgpzBu39XxVx62KNjUYRQe9w7b6gU17ptPjCrE67SvLgU2doU`](https://explorer.solana.com/tx/4VUuoxY3wkXUTsxr7ePz8AZhtRABFwUJuwX1wByqgpzBu39XxVx62KNjUYRQe9w7b6gU17ptPjCrE67SvLgU2doU?cluster=devnet) |
| 8 | 14:51:28 | The main wallet sponsors the circle's prize: `fund_prize` $1 plus the SPL memo "LuckySave sponsor: Dev3pack Builders" in the same transaction (the app's sponsor path) | Main wallet | [`63Boan7GjdMD1FutLRfsWBhiG5SZRQ9JzUDzmPwwnBbgjvjzsSriGsZrF9HBbrCYDWNUdTNRHxB4QmTnBBaNNDjM`](https://explorer.solana.com/tx/63Boan7GjdMD1FutLRfsWBhiG5SZRQ9JzUDzmPwwnBbgjvjzsSriGsZrF9HBbrCYDWNUdTNRHxB4QmTnBBaNNDjM?cluster=devnet) |
| 9 | 14:51:33 | demo-3 joins the circle through the live blink: `POST /api/actions/join?pool=6853354726502551537&amount=2` built a `deposit` of $2, and demo-3 signed and sent it (via = 0) | demo-3 | [`4aYxjfYYTZeaisF4MmC4arkdcvSprzEZX6HCHVBCWKUn6ZbXPZN1fBdU2fiNytfJNs2tcZggMJmLRMZ8QGW3aLMm`](https://explorer.solana.com/tx/4aYxjfYYTZeaisF4MmC4arkdcvSprzEZX6HCHVBCWKUn6ZbXPZN1fBdU2fiNytfJNs2tcZggMJmLRMZ8QGW3aLMm?cluster=devnet) |
| 10 | 14:51:37 | The main wallet sends demo-2 $1 of test USDC (its faucet dollars were already saved in the featured circle) | Main wallet | [`56zCPYLuTjPu5MgJH2kV1vvFnohmptJ9hN184uR3aVQ5FZSi3LAaKMZqaTGUHX98zj2FpH8jmoAbZid11vbbPrgw`](https://explorer.solana.com/tx/56zCPYLuTjPu5MgJH2kV1vvFnohmptJ9hN184uR3aVQ5FZSi3LAaKMZqaTGUHX98zj2FpH8jmoAbZid11vbbPrgw?cluster=devnet) |
| 11 | 14:51:40 | demo-2 saves $1 in Dev3pack Builders with `deposit` (via = 0) | demo-2 | [`3a43MKcALz36vY5JACSWmQaURvzXyTcuaiuHWxDEQt871qhLHM5NeVU7jkEXggkv4zpgRWpkpsGjRQAfcbkWHjE6`](https://explorer.solana.com/tx/3a43MKcALz36vY5JACSWmQaURvzXyTcuaiuHWxDEQt871qhLHM5NeVU7jkEXggkv4zpgRWpkpsGjRQAfcbkWHjE6?cluster=devnet) |
| 12 | 14:51:50 | Live crank (`GET /api/crank`): `start_draw` for LuckySave Global's draw #1 freezes the weights ($4) and sets the target slot. It was not postponed: before the first draw every deposit counts | Relayer | [`4NC5BFoJNsGcQTLjY2gCbaLdiVKigAWEmt2zQMA351wvgq4uZGqBCgxESqWzi1JhjzDVm1j6vMod6zHKNXj86eUw`](https://explorer.solana.com/tx/4NC5BFoJNsGcQTLjY2gCbaLdiVKigAWEmt2zQMA351wvgq4uZGqBCgxESqWzi1JhjzDVm1j6vMod6zHKNXj86eUw?cluster=devnet) |
| 13 | 14:52:24 | **`{{DRAW_TX}}`** Live crank: `draw` reads blocks A and B and pays the $5 prize to demo-1 (`DrawCompleted`, round 1) | Relayer | [`5UGa3kH161k7Vp4XNcLweo4nAKbd8jq2qbwa2na5YpFi8Q7CPqouDqPQRiMXAaH5JatWkZnqYMywMobxbaGu9YC7`](https://explorer.solana.com/tx/5UGa3kH161k7Vp4XNcLweo4nAKbd8jq2qbwa2na5YpFi8Q7CPqouDqPQRiMXAaH5JatWkZnqYMywMobxbaGu9YC7?cluster=devnet) |
| 14 | 14:52:25 | The same crank call then added the site's $1 devnet sponsor prize for the featured circle's next draw (`fund_prize`). The site sent this one, not the script | Relayer | [`45CbU7wprhZJgXSJkw1BUPfgG3ukj53AMXjxD25CRgbtoSCiG3Tr9nQnDotCJVq5ZsUfLAZapAt5DMDUEjfe7FAC`](https://explorer.solana.com/tx/45CbU7wprhZJgXSJkw1BUPfgG3ukj53AMXjxD25CRgbtoSCiG3Tr9nQnDotCJVq5ZsUfLAZapAt5DMDUEjfe7FAC?cluster=devnet) |
| 15 | 14:52:26 | **`{{WITHDRAW_TX}}`** demo-1 withdraws $1 from LuckySave Global to its own token account (`withdraw`); $6 stays saved ($2 deposit plus the $5 prize, minus $1) | demo-1 | [`3NnJ53RCwscPB8q6zu8GDXNzhesAbco1jszT4qSxESFd9Yy2Zoa9A5iRYCds619Nro9rHgJT1pVNXthTZtMKkAav`](https://explorer.solana.com/tx/3NnJ53RCwscPB8q6zu8GDXNzhesAbco1jszT4qSxESFd9Yy2Zoa9A5iRYCds619Nro9rHgJT1pVNXthTZtMKkAav?cluster=devnet) |
| 16 | 15:06:33 | Live crank (`GET /api/crank?pool=6853354726502551537`): `start_draw` for Dev3pack Builders' draw #1 freezes $3 of weights | Relayer | [`4JHcfiBzFpyWr9nCSkDPfQF4tzo2havkduorw33wtsNzHJoufL6VqDvmDgAmUBaUebTSCUvVP2qvFaXzXGjvDpw1`](https://explorer.solana.com/tx/4JHcfiBzFpyWr9nCSkDPfQF4tzo2havkduorw33wtsNzHJoufL6VqDvmDgAmUBaUebTSCUvVP2qvFaXzXGjvDpw1?cluster=devnet) |
| 17 | 15:07:05 | Live crank: `draw` pays the sponsored $1 prize to demo-3 (`DrawCompleted`, round 1) | Relayer | [`2YfC8QXLoDncsJxphwtpAr9XMwAV71ausS3bFeJa6Jpf7sdwxAX1vrwVE4u8z4pS98jinxqWarNbuwLn66zhMvob`](https://explorer.solana.com/tx/2YfC8QXLoDncsJxphwtpAr9XMwAV71ausS3bFeJa6Jpf7sdwxAX1vrwVE4u8z4pS98jinxqWarNbuwLn66zhMvob?cluster=devnet) |

## Wallets

| Role | Address |
|---|---|
| demo-1 (builder-run demo wallet) | [`FDiu7mYGSyx5rZ4eagSsipARxxwXm5hYP9Wnwx5qh26J`](https://explorer.solana.com/address/FDiu7mYGSyx5rZ4eagSsipARxxwXm5hYP9Wnwx5qh26J?cluster=devnet) |
| demo-2 (builder-run demo wallet) | [`5jDzaYqpxFhZLuKYY2p5gpbUjzbTd8Uh2sZ86pAFoiPj`](https://explorer.solana.com/address/5jDzaYqpxFhZLuKYY2p5gpbUjzbTd8Uh2sZ86pAFoiPj?cluster=devnet) |
| demo-3 (builder-run demo wallet) | [`FvVEhVvEU9S1nzxUMpqoxN2w4mHdWi6MnhkVRTJ9uN6d`](https://explorer.solana.com/address/FvVEhVvEU9S1nzxUMpqoxN2w4mHdWi6MnhkVRTJ9uN6d?cluster=devnet) |
| Main wallet (builders; program upgrade authority) | [`HBbWM3DhCEpwm6MkM1MptfxKVR6NPcrdRTP89G24QgC2`](https://explorer.solana.com/address/HBbWM3DhCEpwm6MkM1MptfxKVR6NPcrdRTP89G24QgC2?cluster=devnet) |
| Relayer (the site's server key; also its faucet wallet) | [`8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68`](https://explorer.solana.com/address/8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68?cluster=devnet) |

What the run cost:

- **Main wallet:** $2 of test USDC (the $1 sponsor prize and $1 to demo-2) and 0.00001 SOL of fees.
- **The site's faucet wallet**, through its own API: $6 and 0.15 SOL to the demo wallets, plus the $1 sponsor prize for
  the featured circle's next draw. The relayer also paid the fees of the sweep and the four crank transactions, and the
  rent of the two draw records.
- **Demo wallets:** demo-1 paid the new circle's rent, 0.0222 SOL (0.0208 for the circle's account and 0.0015 for its
  vault). demo-2 paid 0.0015 SOL for its deposit box's token account, which `/api/deposit-box` opens for Google
  savers. Each demo wallet paid its own fees.

The demo money stays saved. demo-1 has $6 in LuckySave Global (plus $1 in its wallet), demo-2 has $2 there and $1 in
Dev3pack Builders, and demo-3 has $3 in Dev3pack Builders (its $2 plus the $1 prize).

## Reproduce

```bash
cd app
node scripts/seed-demo.mjs --help
node scripts/seed-demo.mjs        # each step skips itself when done; this run's progress is in ~/.config/solana/luckysave-demo-state.json
```

It needs Node 22.18+ or 24, a devnet wallet at `~/.config/solana/id.json`, and the live site. It only runs on devnet.
It prints public keys and signatures, never a secret key, and keeps the demo keypairs outside the repository
(`~/.config/solana/luckysave-demo-{1,2,3}.json`, mode 600).
