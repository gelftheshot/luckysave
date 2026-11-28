# Blinks: join a LuckySave circle, or apply for a grant, in one click

A **Solana Action** is an API that returns a ready-to-sign transaction. A **blink** is a link to an Action that a
blink client (a wallet, a browser extension, or LuckySave's own preview card) turns into a card with buttons.
LuckySave's join Action lets anyone with a Solana wallet join a circle with one click: **Save 1 USDC**, **Save 5 USDC**,
or any other amount. Its apply Action lets a wallet apply for a Fair Grants draw ([below](#the-apply-blink-fair-grants)):
that transaction comes back already signed by LuckySave's relayer, because the program needs the relayer to co-sign
every application.

| File | What it does |
| --- | --- |
| `app/app/api/actions/join/route.ts` | `GET`, `POST` and `OPTIONS /api/actions/join` |
| `app/lib/actions/join.ts` | The Action: circle card, validation, unsigned `deposit` transaction |
| `app/lib/actions/spec.ts` | Spec headers, error responses, `actions.json` rules |
| `app/lib/actions/urls.ts` | `blinkApiUrl`, `circleUrl`, `solanaActionUrl`, `shareOnXUrl`, `shareOnWhatsAppUrl`, `matchActionsRule` (browser-safe) |
| `app/app/actions.json/route.ts` | `GET /actions.json`, with the CORS headers the spec requires |
| `app/components/ShareBlink.tsx` | Share buttons for a circle: copy link (the main button), X and WhatsApp |
| `app/components/BlinkPreview.tsx` | The in-app Blink preview on the circle page: a minimal Actions client that renders the card from our own Action, shows its raw Action JSON, and runs its buttons with Phantom |
| `app/public/blinks/luckysave-join.png` | The card image (1024×1024 PNG) |
| `app/app/api/actions/apply/route.ts`, `app/lib/actions/apply.ts` | The apply Action for Fair Grants: `GET`, `POST` and `OPTIONS /api/actions/apply`, a transaction partially signed by the relayer |
| `app/lib/actions/*.test.ts` | Vitest: GET shape, POST validation, headers, link helpers, `actions.json` mapping |

The Action is built with [`@solana/actions`](https://www.npmjs.com/package/@solana/actions) 1.6.6. It depends on
`@solana/web3.js ^1.61`, so npm dedupes it to the app's 1.98.4. The join Action holds no keys and signs nothing; the
apply Action's relayer co-signs only the entry the server built itself.

## The Action

### `GET /api/actions/join?pool=<u64>`

`pool` defaults to `NEXT_PUBLIC_POOL_ID`. The response is an `ActionGetResponse` built from the live Pool account:

- **title:** `Join <circle name> on LuckySave`, or `Join LuckySave Circle #<id>` if the circle has no name.
- **icon:** `https://<site>/blinks/luckysave-join.png`.
- **description:** the live stats (prize pot, total saved, number of savers, time to the next draw) and the rules:
  prize-linked savings, withdraw while the circle is open, deposits never used for prizes, minimum 1 USDC, and when new money starts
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
| no USDC token account (ATA of the circle's mint) or balance 0 | "You don't have test USDC yet. Get test USDC at `<site>/app` first." |
| balance below `amount` | "You have 3 test USDC, less than 5..." |
| under 0.001 SOL for the fee | "You need a little devnet SOL for the network fee..." |

Everything that needs no RPC is checked before any RPC call. An unknown circle returns 404, and an RPC failure
returns 500.

On success it returns:

```json
{
  "type": "transaction",
  "transaction": "<base64, unsigned>",
  "message": "Save 5 USDC in Addis Savers (Circle #7). Only you can withdraw it.",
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
    { "pathPattern": "/grants/*", "apiPath": "/api/actions/apply?draw=*" },
    { "pathPattern": "/c/*", "apiPath": "/api/actions/join?pool=*" },
    { "pathPattern": "/api/actions/**", "apiPath": "/api/actions/**" }
  ]
}
```

So `https://<site>/c/7` is a blink for circle 7, `https://<site>/grants/<address>` one for that grant draw, and the API
URLs are blinks themselves. The `apiPath`s are relative
on purpose: Dialect's client fills `*` into a relative `apiPath` and keeps its `?pool=`, but drops the query of an
absolute one. A unit test replays Dialect's matching rules against these rules.

## The apply Blink (Fair Grants)

### `GET /api/actions/apply?draw=<FairDraw address>`

The card: **Apply: <grant name>**, with the offer ("3 grants of $2"), the number of applicants, the time left, the
organizer's criteria, and how the pick works (no entry fee, only a tiny devnet network fee; LuckySave's server co-signs
each application after its rate limit; the list is locked before any random number exists). One button, **Apply**. Once
applications close the button is `disabled`, with an `error.message` that links the grant's page. It answers 400 for a
broken link, a draw of another mint, or a draw whose relayer is not LuckySave's key (the server could not co-sign its
applications), and 404 for an unknown draw.

### `POST /api/actions/apply?draw=<FairDraw address>`

Body: `{ "account": "<base58 wallet address>" }`. The program refuses any `enter_fair_draw` the draw's relayer has not
co-signed (Anchor's `AccountNotSigner`, 3010), so the relayer applies its rate limits first, and nobody can fill a draw
with throwaway wallets that sign their own entries. The answer is a transaction the server **built itself and partially signed with
the relayer key**:

- exactly one instruction, the program's `enter_fair_draw(entrant = account)`, with the accounts `account` (signer: the
  applicant, `via = 0`), `relayer` (signer, read-only: the co-signer) and the draw;
- `account` is the fee payer, and the recent blockhash is the server's own;
- the relayer's signature is on it and the wallet's is missing (serialized with `requireAllSignatures: false`).

The server never signs a transaction a client sent, so a wallet can only ever apply for itself, and the relayer, which
is read-only and not the fee payer, spends nothing. Per the Actions spec, a client must not change the fee payer or the
blockhash of a partially signed transaction (that would void the relayer's signature): the wallet only adds its
signature and sends it.

It answers with an `ActionError` (`{ "message": ... }`) instead when: the site is in demo mode, `account` is missing,
not a key or off-curve, `account` is the relayer itself, the site has no relayer key (503), the draw uses another mint
or another relayer, the program would refuse the entry (applications closed, list full, already applied (409), removed
by the organizer), the wallet was removed after the first 50 removals (seen in the draw's `EntrantRemoved` events, 403),
the wallet has under 0.001 SOL for its own fee, or the co-signing budget is used up (429). Limits, per server instance:
20 POSTs a minute per IP, and co-signatures: 5 per wallet and 40 per draw every 10 minutes, 30 per IP and 600 in total
an hour.

The grant page's **Apply with Phantom** uses this same POST. It checks the returned transaction first
(`entryTxProblem` in `app/lib/fair.ts`: one `enter_fair_draw` for this wallet on this draw, the wallet as fee payer, and
a valid relayer co-signature), has Phantom add its signature (`signTransaction`), and sends it to devnet itself. To try
it without a wallet in the browser, use the script below with `apply?draw=<address>` instead of `join?pool=...`:
`tx.partialSign(wallet)` keeps the relayer's signature.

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

Every circle page (`/c/<id>`) previews its blink in the app (`BlinkPreview`). It is a minimal Actions client: it
`GET`s `/api/actions/join?pool=<id>` from our own server, renders the card exactly as a blink client would (title,
description, image and buttons), and shows the raw Action JSON for anyone who wants to check it. On a click it `POST`s
the connected Phantom wallet's address, has Phantom sign and send the returned `deposit` transaction, then shows the
inline "completed" card. This proves the Action end to end with no third-party viewer. Phantom must be on devnet.

### 3. Join from a phone with the QR code

The circle page also shows a **QR code** of its join link, `https://<site>/c/<id>`. Scanning it on a phone opens the
circle page, where the visitor signs in with Google or connects a wallet and saves. Nothing else is needed: no blink
client, no extension.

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
  ("Join Study Group Savers on LuckySave"), or its number when it has no name.

The circle page adds the in-app blink preview and the join QR code (above).

Props: `poolId`, optional `name` (the cleaned circle name), optional `shareUrl` (to share a different link), optional
`origin` (defaults to the page's origin), and `className`.

`actions.json` makes `/c/<id>` a blink for blink clients; everyone else (WhatsApp, X, a scanned QR code) opens the
circle page at `app/app/c/[poolId]/page.tsx`, which has its own link preview (Open Graph) and the blink preview card.

## Blinks on X: how unfurling works, and what we claim

1. Someone posts `https://<site>/c/7` on X. X itself shows its normal link card, built from the page's Open Graph tags.
2. A **blink client** running in the reader's browser (historically Dialect's Blinks extension, and wallets such as
   Phantom and Backpack) may replace that card: it fetches `https://<site>/actions.json`, maps the path to
   `/api/actions/join?pool=7`, calls `GET`, and draws the Action's card. Button clicks call `POST`, and the reader's
   own wallet signs.
3. **Registration gates step 2.** Blink clients only unfurl Actions whose host is trusted in Dialect's Actions
   Registry, which reviews each production domain.

**What we claim (checked 28 Nov 2026):** nothing about X. Phantom's developer docs say Phantom has discontinued Blinks
support, and we could not reach Dialect's registry, so **we do not claim that X shows the card in its feed**. On X the
link is a normal link to the circle page. The Action itself follows the spec and is client-independent: the in-app
preview runs it, and so can any spec-compliant client or the script above. Devnet blinks also need a client that
accepts devnet; the `X-Blockchain-Ids` header declares it.

## How it was verified

- `npm test`: `lib/actions/join.test.ts` and `lib/actions/urls.test.ts`, with a fake `Connection` and Pool accounts
  encoded from the IDL. They cover the GET shape, every POST validation, headers, link helpers and the `actions.json`
  mapping. `lib/actions/apply.test.ts` does the same for the apply Action with FairDraw accounts: one `enter_fair_draw`,
  the applicant as fee payer, the relayer's valid partial signature, and every refusal.
- An isolated `next dev` (Turbopack) served `GET`, `POST`, `OPTIONS`, `/actions.json` and the icon in demo mode, and
  answered live-mode requests against devnet RPC.
- A one-off LiteSVM run (not committed) loaded `target/deploy/luckysave.so` and initialized a named circle. It took the
  transaction from `POST ...&amount=5`, signed it as the wallet, and executed it: `Deposit`, then `TransferChecked`,
  about 19k compute units. The saver's balance, the vault and the GET stats all updated.
