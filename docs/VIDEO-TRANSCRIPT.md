# LuckySave demo video: transcript

The demo video's narration, exactly as spoken, shot by shot. The burned-in captions use the same words. The video is linked in the README's [Try it](../README.md#try-it) table, and everything in it runs on Solana devnet with test dollars. The voice is Kokoro, an open-source text-to-speech model.

The times are approximate: they add up the length of each voice clip, with about 0.6 s between shots and a 2.5 s title card before Fair Grants. The final timings are in the video.

| Time | Shot | Narration |
|---|---|---|
| 0:00 | Intro | LuckySave is prize-linked savings on Solana. Like PoolTogether, which pioneered it, but with Google sign-in and no gas, circles shared as Blinks, and draws anyone can verify. |
| 0:12 | Why | Lotteries and betting sold over four hundred forty billion dollars in twenty twenty-four. Could that thrill build savings instead? |
| 0:21 | Sign in and save | Savers sign in with Google through Pollar: no wallet app, no seed phrase, and Pollar pays the gas. Here, a devnet test wallet gets two test USDC and saves them through our Anchor program. |
| 0:34 | Your chance | New money counts from the next round, so a last-minute deposit can't buy the prize. |
| 0:39 | Prize Circle | Groups run their own Prize Circle and invite friends with a Blink. Sponsors fund the prizes; deposits are never used for prizes. |
| 0:48 | Live draw | At draw time the program freezes everyone's weight, then mixes two future block hashes from separate leader windows to pick the winner, in a real devnet transaction. |
| 0:58 | Verify this draw | Verify this draw: my browser recomputes the winner from the on-chain record. It matches. The last block's producer could still bias it, so a VRF is our upgrade path. |
| 1:10 | Try to cheat | Anyone can try to cheat. Each button simulates a real attack on the live program. Dust deposits, redirected withdrawals, early draws: all refused. |
| 1:21 | Fair Grants (title card; the voice starts at about 1:23) | Pillar two is Fair Grants. A sponsor funds grants and people apply with Google. At the deadline the list locks with its hash, two future blocks pick the recipients, and the program pays them. Verify: green. Add one name after the lock: red. |
| 1:39 | Withdraw and history | Savers withdraw only to their own account, and the app's history shows every transaction's signature and status. |
| 1:47 | End card | LuckySave, live on Solana devnet, built in Addis Ababa. Chance, used for good. |

By this estimate the voice ends at about 1:52, and the end card holds for about 2 seconds after it.
