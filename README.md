# `solflare-tg-pay`

![solflare-tg-pay deposit flow](assets/infographic.png)

If you build a Solana Telegram bot or Mini App, getting users to deposit SOL breaks on mobile. Telegram's in-app browser does not inject `window.solflare`, and raw `solana:` URIs fail across iOS and Android webviews. Asking users to copy a raw Base58 address causes drop-off and invites address-poisoning mistakes. On the backend, pulling in `@solana/web3.js` to validate addresses and build deposit links adds megabytes of dependencies to a bot server that holds no user keys.

`solflare-tg-pay` solves both sides without backend custody or Solana SDK dependencies. [squads.fun](https://squads.fun) built it for production Telegram bots, and it runs as standard ESM in Node 20+, Bun, Deno, Cloudflare Workers, and browsers.

## End-to-end flow

You call one helper on your bot server and pair it with a static `/deposit` page:

- Your bot validates the destination address (exact 32-byte Solana `PublicKey`), SOL amount, label, and return deep link with zero dependencies, then sends a Telegram inline keyboard row pairing a blue Solflare deposit button with a Bot API 7.11 `copy_text` fallback.
- On mobile Telegram, `/deposit` renders a synchronous link to `https://solflare.com/ul/v1/browse/<encoded_url>?ref=<origin>`. Tapping that link opens the same page inside Solflare Mobile's browser, where `window.solflare` works.
- On desktop or inside Solflare Mobile, `/deposit` connects `window.solflare`, builds a `SystemProgram.transfer`, signs in the user's wallet, and confirms over HTTP polling through a same-origin `/api/rpc` proxy so your RPC API key stays on the server.
- After confirmation, the page displays a link back to `https://t.me/<bot>?start=dep_<sig>` so your bot can check the deposit on-chain and credit the user.

## Install

```bash
npm install solflare-tg-pay
```

## Quick start

```ts
import {
  solflareDepositRow,
  solflareDepositButton,
  solanaCopyAddressButton,
  buildDepositUrl,
  buildSolflareUniversalLink,
} from "solflare-tg-pay";

// One Telegram inline keyboard row: blue Solflare deposit button + copy-address button
const inline_keyboard = [
  solflareDepositRow({
    baseUrl: "https://yourapp.example/deposit",
    to: "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD",
    label: "Degens HQ Squad",
    amountSol: 0.25,
    returnUrl: "https://t.me/your_bot?start=dep_ab12cd34",
  }),
];

// Pass reply_markup to grammY, Telegraf, node-telegram-bot-api, or raw Bot API fetch
await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    chat_id: chatId,
    text: "Tap below to fund your wallet with Solflare:",
    reply_markup: { inline_keyboard },
  }),
});
```

## API

### `buildDepositUrl(options)`

Builds a validated URL to your hosted `/deposit` page. Calling `buildDepositUrl` again with its own output as `baseUrl` returns the same URL.

```ts
const url = buildDepositUrl({
  baseUrl: "https://yourapp.example/deposit",
  to: "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD",
  label: "Degens HQ Squad",                              // optional, max 80 UTF-16 units
  amountSol: 0.25,                                       // optional, 0.001 to 1000 SOL
  returnUrl: "https://t.me/your_bot?start=dep_ab12cd34", // optional https://t.me/<path>
  cluster: "mainnet-beta",                               // optional: "mainnet-beta" | "devnet" | "testnet"
});
```

Throws `INVALID_BASE_URL`, `BASE_URL_MUST_BE_HTTPS`, `INVALID_SOLANA_ADDRESS`, `AMOUNT_SOL_OUT_OF_RANGE`, `INVALID_TELEGRAM_RETURN_URL`, or `INVALID_CLUSTER` when validation fails.

### `buildSolflareUniversalLink({ depositUrl, ref? })`

Wraps a validated deposit URL in Solflare Mobile's browse universal link (`https://solflare.com/ul/v1/browse/<encoded_url>?ref=<origin>`).

```ts
const mobileLink = buildSolflareUniversalLink({
  depositUrl: url,
  ref: "https://yourapp.example", // optional; defaults to depositUrl's origin
});
```

Throws `INVALID_DEPOSIT_URL`, `DEPOSIT_URL_MUST_BE_HTTPS`, or `INVALID_REF_URL` on invalid input.

### `solflareDepositButton(options)`

Returns a Telegram `InlineKeyboardButton` (`{ text, url, style? }`).

```ts
const btn = solflareDepositButton({
  baseUrl: "https://yourapp.example/deposit",
  to: "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD",
  label: "Degens HQ Squad",
  returnUrl: "https://t.me/your_bot?start=dep_ab12cd34",
  text: "🔥 Deposit with Solflare", // default
  style: "primary",                 // optional Bot API 9.4 button style
});
```

### `solanaCopyAddressButton({ to, text?, style? })`

Validates `to` as a 32-byte Solana `PublicKey` and returns a Telegram Bot API 7.11 `copy_text` button (`{ text, copy_text: { text: to }, style? }`). Defaults `text` to `"📋 Copy Address"`.

### `solflareDepositRow(options)`

Returns a two-button tuple `[solflareDepositButton({ ...options, style: options.style ?? "primary" }), solanaCopyAddressButton({ to: options.to, text: options.copyText })]` and validates `to` once.

### Validators and constants

- `isValidSolanaAddress(address)` checks that `address` is valid Base58 and decodes to 32 bytes. It accepts Ed25519 wallets and off-curve PDAs such as Squads vaults and ATAs. For keys without leading `1` characters, it checks character membership and lexicographic bounds without allocating memory (~49 ns per key on Node 26 arm64).
- `decodeBase58(input)` decodes a Bitcoin/Solana Base58 string into a `Uint8Array` using 32-bit `Math.imul` arithmetic over 16-bit limbs. It returns `null` if any character is invalid.
- `isValidTelegramReturnUrl(url)` returns `true` for `https://t.me/<path>` URLs with no credentials, no custom port, no leading `//`, and a non-blank path.
- Exported limits: `MIN_DEPOSIT_SOL` (`0.001`), `MAX_DEPOSIT_SOL` (`1000`), and `MAX_LABEL_CHARS` (`80`).

## Validation rules

- `baseUrl`, `depositUrl`, and `ref` require `https:`. Plain `http:` works on `localhost` and `127.0.0.1` for local development.
- URLs containing `user:pass@` credentials throw.
- `buildDepositUrl` removes any existing `to`, `label`, `amount`, `return`, or `cluster` parameter on `baseUrl` before writing validated values. Custom query parameters remain intact.
- Label cleaning turns `\r`, `\n`, and `\t` into spaces, strips ASCII C0, DEL, C1, and Unicode BiDi control characters, trims whitespace, and caps length at 80 UTF-16 code units without splitting an emoji surrogate pair.
- SOL amounts must be finite numbers from `0.001` to `1000`. Formatting rounds to at most 6 decimal places without scientific notation.
- Button builders omit the `style` property when unset, so serialized JSON matches older Telegram clients and `exactOptionalPropertyTypes`.

## Hosted deposit page and RPC proxy

The `examples/` directory includes a runnable zero-custody setup:

- [examples/bot-snippet.ts](examples/bot-snippet.ts) builds a two-button keyboard and mobile universal link.
- [examples/deposit-page/index.html](examples/deposit-page/index.html) is a static deposit page. It validates 32-byte Base58 addresses before `@solana/web3.js` loads, writes status messages with DOM text nodes instead of `innerHTML`, and bolds the first 6 and last 6 address characters. It loads `/vendor/solana-web3.min.js` from your origin. Set `window.__SOLFLARE_TG_PAY_CONFIG__` before the script tag to override defaults:
  ```html
  <script>
    window.__SOLFLARE_TG_PAY_CONFIG__ = {
      brand: "My App",
      minSol: 0.01,
      maxSol: 100,
      presets: [0.1, 0.25, 0.5, 1],
      rpcUrl: "/api/rpc",
    };
  </script>
  ```
- [examples/deposit-server.ts](examples/deposit-server.ts) exports `createDepositServerHandler` for Bun or any Fetch API server. It forwards five RPC methods (`getLatestBlockhash`, `getBlockHeight`, `getSignatureStatuses`, `getBalance`, and `sendTransaction`) and rejects payloads over 16,384 UTF-8 bytes or batch arrays. It blocks cross-site `Sec-Fetch-Site` and foreign `Origin` headers, sets CSP and `X-Frame-Options: DENY` on `/deposit`, and hides upstream RPC errors from the client.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

`test/telegram.test.ts` tests the public API. `test/properties.test.ts` runs seeded property tests for Base58 round-trips, all 32 byte-length boundaries, URL fast-path equivalence against `new URL`, label cleaning, `/api/rpc` proxy guards, and `/deposit` page checks.

## License

MIT. See [LICENSE](LICENSE).
