# Blinks: join a LuckySave circle in one click

A **Solana Action** is an API that returns a ready-to-sign transaction. A **blink** is a link to an Action that a
blink client (dial.to, a wallet or a browser extension) turns into a card with buttons. LuckySave's Action lets anyone
with a Solana wallet join a circle with one click: **Save 1 USDC**, **Save 5 USDC**, or any other amount.

| File | What it does |
| --- | --- |
| `app/app/api/actions/join/route.ts` | `GET`, `POST` and `OPTIONS /api/actions/join` |
| `app/lib/actions/join.ts` | The Action: circle card, validation, unsigned `deposit` transaction |
| `app/lib/actions/spec.ts` | Spec headers, error responses, `actions.json` rules |
| `app/lib/actions/urls.ts` | `blinkApiUrl`, `circleUrl`, `dialToUrl`, `shareOnXUrl`, `shareOnWhatsAppUrl` (browser-safe) |
| `app/app/actions.json/route.ts` | `GET /actions.json`, with the CORS headers the spec requires |
| `app/components/ShareBlink.tsx` | Share buttons for a circle: copy link (the main button), X, WhatsApp, and a secondary dial.to link |
| `app/components/BlinkPreview.tsx` | "Preview the blink" on the circle page: a minimal Actions client that renders the card and runs its buttons with Phantom |
| `app/public/blinks/luckysave-join.png` | The card image (1024×1024 PNG) |
| `app/lib/actions/*.test.ts` | Vitest: GET shape, POST validation, headers, link helpers, `actions.json` mapping |

The Action is built with [`@solana/actions`](https://www.npmjs.com/package/@solana/actions) 1.6.6. It depends on
`@solana/web3.js ^1.61`, so npm dedupes it to the app's 1.98.4. The Action holds no keys and signs nothing.

## The Action

### `GET /api/actions/join?pool=<u64>`

`pool` defaults to `NEXT_PUBLIC_POOL_ID`. The response is an `ActionGetResponse` built from the live Pool account:

- **title:** `Join <circle name> on LuckySave`, or `Join LuckySave Circle #<id>` if the circle has no name.
- **icon:** `https://<site>/blinks/luckysave-join.png`.
- **description:** the live stats (prize pot, total saved, number of savers, time to the next draw) and the rules:
  prize-linked savings, withdraw anytime, deposits never used for prizes, minimum 1 USDC, and when new money starts
  counting (from the draw after next; in the first draw if no draw has happened yet). It also shows the circle number and its creator. Circle names are chosen by
  their creators and are not verified (docs/SPEC.md "Prize circles"), so the card always shows the circle number and
  creator next to the name, and names are cleaned of control, zero-width and bidi characters.
- **links.actions:** `Save 1 USDC`, `Save 5 USDC`, and `Save` with a number input `amount` (`min` 1).
- While a draw is running, the buttons are `disabled` and `error.message` explains why. A full circle (64 savers)
  shows a warning, because current savers can still add money.

Successful answers are cached at the edge for 10 seconds (`s-maxage=10`), so a viral link costs one RPC read every 10 seconds.
Each IP may make 60 GETs and 20 POSTs a minute (per server instance; a random `pool` misses the cache).
A malformed `pool` returns 400, an unknown circle 404 and an RPC failure 502, each with `{ "message": ... }`.

### `POST /api/actions/join?pool=<u64>&amount=<usdc>`

Body: `{ "account": "<base58 wallet address>" }`. Clients fill `amount` into the `{amount}` template of the custom
button; `data.amount` in the body is accepted too.

It answers HTTP 400 with `{ "message": ... }` (an `ActionError`, which the blink shows to the user) when:

| Check | Message (shortened) |
| --- | --- |
| demo mode (no program env) | "Demo mode: this LuckySave site isn't connected to Solana..." |
| `account` missing or not a public key | `Invalid "account": connect a Solana wallet...` |
| `account` is off-curve (a PDA cannot sign) | "This address can't sign transactions..." |
| `amount` missing, not a plain number (`2,5` is refused), or over 6 decimals | "Enter the amount in USDC, like 5 or 2.5." |
| `amount` below 1 USDC (`MIN_DEPOSIT`, read from the synced IDL) | "The minimum is 1 USDC." |
| circle not Open (a draw is running) | "A draw is happening right now..." |
| circle full and `account` not already saving | "... is full (64 savers)..." |
| no USDC token account (ATA of the circle's mint) or balance 0 | "You don't have test USDC yet. Get free test USDC at `<site>/app` first." |
| balance below `amount` | "You have 3 test USDC, less than 5..." |
| under 0.001 SOL for the fee | "You need a little devnet SOL for the network fee..." |

Everything that needs no RPC is checked before any RPC call. An unknown circle returns 404, and an RPC failure
returns 500.

On success it returns:

```json
{
  "type": "transaction",
  "transaction": "<base64, unsigned>",
  "message": "Save 5 USDC in Addis Savers (Circle #7). Only you can withdraw it, anytime.",
  "links": { "next": { "type": "inline", "action": { "type": "completed", "title": "You're saving in ...", "...": "..." } } }
}
```

The transaction is a legacy transaction with one instruction, the program's own `deposit(amount)`. The owner and
fee payer are `account`, and it carries a recent blockhash. The wallet signs and sends it. A blink saver is therefore
an ordinary wallet saver: only they can withdraw, and only to their own token account. That is why one Action can serve
any circle. After the transaction confirms, blink clients show the inline `completed` card (action chaining).

### Headers and `actions.json`

Every Actions response (including errors and `OPTIONS`) carries:

```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET,POST,PUT,OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids
Access-Control-Expose-Headers: X-Action-Version, X-Blockchain-Ids
Content-Type: application/json
X-Action-Version: 2.2
X-Blockchain-Ids: solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1
```

- **`X-Blockchain-Ids`** is devnet's CAIP-2 id: `solana:` plus the first 32 characters of the devnet genesis hash.
  `getGenesisHash` on `api.devnet.solana.com` returned `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` (checked
  28 Nov 2026), and this matches `BLOCKCHAIN_IDS.devnet` in `@solana/actions`. Without the header, Dialect's client
  assumes mainnet.
- **`X-Action-Version: 2.2`.** Blink clients refuse versions newer than they support. Everything this Action uses
  (typed inputs with `min`, action chaining with a `completed` card) exists since 2.2, so declaring 2.2 keeps older
  clients working. Newer fields (`LinkedAction.type`) are sent anyway, and older clients ignore them.

`/actions.json` is served by a route, not from `public/`, so it carries the same CORS headers:

```json
{
  "rules": [
    { "pathPattern": "/c/*", "apiPath": "/api/actions/join?pool=*" },
    { "pathPattern": "/api/actions/**", "apiPath": "/api/actions/**" }
  ]
}
```

So `https://<site>/c/7` is a blink for circle 7, and the API URLs are blinks themselves. The `apiPath`s are relative
on purpose: Dialect's client fills `*` into a relative `apiPath` and keeps its `?pool=`, but drops the query of an
absolute one. A unit test replays Dialect's matching rules against these rules.

## Demo on devnet

### Before you start

1. **Live mode.** The program is deployed, the circle is initialized, and Vercel has `NEXT_PUBLIC_PROGRAM_ID` and
   `NEXT_PUBLIC_POOL_ID`. Without them the site is in demo mode: `GET` returns a labelled demo card (so link previews
   still work), and `POST` answers with the demo-mode message. Use the production URL: preview deployments are often
   behind Vercel Authentication, which blink clients cannot pass.
2. **A wallet on devnet.** For example, in Phantom: Settings → Developer Settings → Testnet Mode, then Solana Devnet.
3. **Test USDC and a little SOL.** Get them on the site at `/app` with "Get test dollars". For a Phantom session the
   faucet also tops up some SOL. You can also use faucet.circle.com (devnet USDC, if the circle uses Circle's mint) and
   faucet.solana.com (SOL). The Action tells the user exactly which one is missing.

### 1. Check the endpoints

```bash
SITE=https://<your-deployment>
curl -i "$SITE/actions.json"
curl -i -X OPTIONS "$SITE/api/actions/join?pool=<id>"
curl -s "$SITE/api/actions/join?pool=<id>" | jq
curl -s -X POST -H 'content-type: application/json' \
  -d '{"account":"<your devnet wallet address>"}' \
  "$SITE/api/actions/join?pool=<id>&amount=1" | jq
```

### 2. Run it on the circle page

Every circle page (`/c/<id>`) has a **Preview the blink** card (`BlinkPreview`). It is a minimal Actions client: it
`GET`s `/api/actions/join?pool=<id>`, renders the title, description and buttons, and on a click `POST`s the connected
Phantom wallet's address and has Phantom sign and send the returned `deposit` transaction, then shows the inline
"completed" card. This proves the Action end to end without any third-party viewer (the 0:54 shot in the video).
Phantom must be on devnet.

### 3. Open the blink in dial.to

`ShareBlink` has a secondary **Open in dial.to** link, labelled as a third-party viewer that may be offline. The link
format is

```
https://dial.to/?action=solana-action:<url-encoded https://<site>/api/actions/join?pool=<id>>&cluster=devnet
```

Connect the devnet wallet and press **Save 1 USDC**. The wallet shows the `deposit` transaction; approve it, and the card
switches to "You're saving in ...". The saver now shows up in the circle on `/app`, and on Solana Explorer (devnet).
The site must be reachable on the public internet (deployed, or behind an https tunnel); dial.to cannot reach localhost.

> **dial.to may not be available.** On 28 Nov 2026, `www.dialect.to` answered `DEPLOYMENT_PAUSED` (Vercel), and
> `dial.to` answered a Cloudflare 403 from our network in Addis Ababa, so we could not test it from here. Solana
> Compass reported that on 10 Nov 2026 Dialect's website and dial.to were paused and its docs did not load (Dialect
> is now part of Solana Labs). Try it from a normal browser before demoing. If it is down, use step 2 or 4.

### 4. No wallet in the browser? Run the Action from a script

This does what a blink client does: it POSTs, signs the returned transaction with a devnet keypair, and sends it.
Run it from `app/` so `@solana/web3.js` resolves:

```bash
cd app
SITE=https://<your-deployment> POOL=<id> AMOUNT=1 KEY=~/.config/solana/devnet.json node --input-type=module - <<'EOF'
import { readFileSync } from "node:fs";
import { Connection, Keypair, Transaction } from "@solana/web3.js";
const { SITE, POOL, AMOUNT, KEY } = process.env;
const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(KEY, "utf8"))));
const res = await fetch(`${SITE}/api/actions/join?pool=${POOL}&amount=${AMOUNT}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ account: wallet.publicKey.toBase58() }),
});
const body = await res.json();
if (!res.ok) throw new Error(body.message);
const tx = Transaction.from(Buffer.from(body.transaction, "base64"));
tx.partialSign(wallet);
const connection = new Connection("https://api.devnet.solana.com", "confirmed");
const signature = await connection.sendRawTransaction(tx.serialize());
await connection.confirmTransaction(signature, "confirmed");
console.log(body.message, `https://explorer.solana.com/tx/${signature}?cluster=devnet`);
EOF
```

## Sharing a circle

`<ShareBlink poolId={pool.poolId} name={...} />` (a client component, safe to place in any page) renders:

- the circle link `https://<site>/c/<id>` with **Copy link**, the main button;
- **Share on X** (`x.com/intent/tweet`) and **WhatsApp** (`wa.me/?text=`), with a text that names the circle
  ("Join Study Group Savers on LuckySave"), or its number when it has no name;
- a small **Open in dial.to** link (devnet), labelled as a third-party blink viewer that may be offline.

Props: `poolId`, optional `name` (the cleaned circle name), optional `shareUrl` (to share a different link), optional
`origin` (defaults to the page's origin), and `className`.

`actions.json` makes `/c/<id>` a blink for blink clients; everyone else (WhatsApp, X without a blink client) opens the
circle page at `app/app/c/[poolId]/page.tsx`, which has its own link preview (Open Graph) and the blink preview card.

## Blinks on X: how unfurling works, and registration

1. Someone posts `https://<site>/c/7` (or a dial.to link) on X. X itself shows its normal link card, built from the
   page's Open Graph tags.
2. A **blink client** running in the reader's browser sees the link. This is a wallet or extension that renders blinks
   on X, historically Dialect's Blinks extension and wallets such as Phantom and Backpack. It fetches
   `https://<site>/actions.json`, maps the path to `/api/actions/join?pool=7`, calls `GET`, and draws the card in
   place of the link. Button clicks call `POST`, and the reader's own wallet signs.
3. **Registration gates step 2.** Blink clients only unfurl Actions whose host is trusted in Dialect's Actions
   Registry. Unregistered links stay plain links on X, but they still work on dial.to, where the card shows the
   registry status. To register, apply through Dialect's registration process
   (docs.dialect.to/blinks/blinks-provider/blink-registry; in 2024 the form was at dial.to/register) with the
   production domain and an Action URL. Dialect reviews each application, so register the stable production domain,
   not a preview URL.

**Status for this hackathon (checked 28 Nov 2026):** the registry and dial.to appear to be offline (see above), and
Phantom's developer docs say Phantom has discontinued Blinks support. **Do not promise unfurling on X for the
demo.** The share link still works as a normal link, and the Action itself is client-independent: dial.to (if up), any
spec-compliant client, or the script above can run it. Devnet blinks also need a client that accepts devnet; the
`X-Blockchain-Ids` header declares it, and Dialect's client accepts devnet by default.

## How it was verified

- `npm test`: `lib/actions/join.test.ts` and `lib/actions/urls.test.ts`, with a fake `Connection` and Pool accounts
  encoded from the IDL. They cover the GET shape, every POST validation, headers, link helpers and the `actions.json`
  mapping.
- An isolated `next dev` (Turbopack) served `GET`, `POST`, `OPTIONS`, `/actions.json` and the icon in demo mode, and
  answered live-mode requests against devnet RPC.
- A one-off LiteSVM run (not committed) loaded `target/deploy/luckysave.so` and initialized a named circle. It took the
  transaction from `POST ...&amount=5`, signed it as the wallet, and executed it: `Deposit`, then `TransferChecked`,
  about 19k compute units. The saver's balance, the vault and the GET stats all updated.
