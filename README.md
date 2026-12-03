# `solflare-tg-pay`

Zero-dependency, zero-custody **Solflare deposit button, native copy-address button & Universal Link builder** for Telegram bots and Mini Apps on Solana.

Built and battle-tested in production by [squads.fun](https://squads.fun) as a standalone MIT-licensed package to bridge Telegram bots and 1-tap Solflare funding on desktop and mobile — with zero backend custody, zero Solana SDK dependencies on your bot server, and runtime-agnostic ESM (Node 20+, Bun, Deno, Workers, browsers).

## Why `solflare-tg-pay`?

- **Zero runtime dependencies & ultra-fast validation:** Exact 32-byte Solana `PublicKey` validation (both Ed25519 wallets and off-curve PDAs such as Squads vaults/ATAs) using zero-allocation lexicographic Base58 bounds (~49 ns/op, ~20M ops/sec; >175x faster invalid/overflow rejection) and a pure 32-bit `Math.imul` `decodeBase58` codec — no `@solana/web3.js` required on your bot backend.
- **Desktop + Mobile Solflare handoff:** Pairs with the included zero-custody `/deposit` page template:
  - **Desktop / Solflare In-App Browser:** Connects to `window.solflare`, builds a native `SystemProgram.transfer`, signs & confirms over HTTP polling via an allowlisted same-origin `/api/rpc` proxy (keeping your RPC API key server-side), and displays a 1-tap **Return to Telegram** button (`?start=dep_<sig>`).
  - **Mobile Telegram WebView (iOS & Android):** Launches Solflare Mobile directly via Solflare's official browse Universal Link (`https://solflare.com/ul/v1/browse/<encoded_url>?ref=<origin>`) synchronously inside the tap handler (avoiding iOS WebView redirect blocks), plus a native copy-address fallback.
- **Native Telegram Bot API 7.11+ & 9.4+ buttons:** Ships `solanaCopyAddressButton()` (`copy_text`) for 1-tap clipboard copy with Telegram's native toast, optional Bot API 9.4 `style: "primary" | "success" | "danger"` button coloring (cleanly omitted when unset; older clients fall back gracefully), and `solflareDepositRow()`.
- **Hardened anti-spoofing & security invariants:**
  - Enforces `https:` URLs (`http://localhost` / `http://127.0.0.1` dev excepted) and rejects embedded URL credentials (`user:pass@`) on `baseUrl`, `depositUrl`, and `ref`.
  - Prevents query-parameter smuggling by scrubbing pre-existing `to`, `label`, `amount`, `return`, and `cluster` parameters on `baseUrl`.
  - Strips ASCII C0/DEL, C1, and Unicode BiDi spoofing control characters from labels, trims cleanly, and caps at 80 UTF-16 code units without splitting emoji surrogate pairs.
  - Strictly validates `https://t.me/<path>` return deep links (rejecting credentials, custom ports, `//` empty path segments, dot-segment collapses, and whitespace-only paths).
  - Bounds SOL amounts (`0.001`–`1000 SOL`) with non-scientific decimal formatting (≤ 6 decimals) and exact safe-integer lamports conversion.

## Install

```bash
npm install solflare-tg-pay
```

## Quick Start

```ts
import {
  solflareDepositRow,
  solflareDepositButton,
  solanaCopyAddressButton,
  buildDepositUrl,
  buildSolflareUniversalLink,
} from "solflare-tg-pay";

// 1-row Telegram inline keyboard: [🔥 Deposit with Solflare (blue)] [📋 Copy Address]
const inline_keyboard = [
  solflareDepositRow({
    baseUrl: "https://yourapp.example/deposit",
    to: "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD",
    label: "Degens HQ Squad",
    amountSol: 0.25,
    returnUrl: "https://t.me/your_bot?start=dep_ab12cd34",
  }),
];

// Works directly with grammY, Telegraf, node-telegram-bot-api, or raw Bot API fetch:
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

## API Reference

### `buildDepositUrl(options)`

Builds a strictly validated, idempotent URL to your zero-custody `/deposit` page.

```ts
const url = buildDepositUrl({
  baseUrl: "https://yourapp.example/deposit",
  to: "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD",
  label: "Degens HQ Squad",                               // optional, max 80 chars, control/BiDi stripped
  amountSol: 0.25,                                        // optional, bounded 0.001..1000 SOL
  returnUrl: "https://t.me/your_bot?start=dep_ab12cd34",  // optional https://t.me/<path>
  cluster: "mainnet-beta",                                // optional: "mainnet-beta" | "devnet" | "testnet"
});
```

Throws descriptive error codes on invalid input: `INVALID_BASE_URL`, `BASE_URL_MUST_BE_HTTPS`, `INVALID_SOLANA_ADDRESS`, `AMOUNT_SOL_OUT_OF_RANGE`, `INVALID_TELEGRAM_RETURN_URL`, `INVALID_CLUSTER`.

### `buildSolflareUniversalLink({ depositUrl, ref? })`

Wraps a validated HTTPS (or localhost dev) deposit URL in Solflare Mobile's official browse Universal Link (`https://solflare.com/ul/v1/browse/<encoded_url>?ref=<origin>`) for iOS & Android handoff out of Telegram's in-app WebView.

```ts
const mobileLink = buildSolflareUniversalLink({
  depositUrl: url,
  ref: "https://yourapp.example", // optional; defaults to depositUrl's origin
});
```

Throws `INVALID_DEPOSIT_URL`, `DEPOSIT_URL_MUST_BE_HTTPS`, or `INVALID_REF_URL` on invalid or non-HTTPS URLs.

### `solflareDepositButton(options)`

Returns a standard Telegram `InlineKeyboardButton` (`{ text, url, style? }`).

```ts
const btn = solflareDepositButton({
  baseUrl: "https://yourapp.example/deposit",
  to: "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD",
  label: "Degens HQ Squad",
  returnUrl: "https://t.me/your_bot?start=dep_ab12cd34",
  text: "🔥 Deposit with Solflare", // default
  style: "primary",                 // optional Bot API 9.4 button color
});
```

### `solanaCopyAddressButton({ to, text?, style? })`

Returns a Telegram Bot API 7.11+ `copy_text` button (`{ text, copy_text: { text: to }, style? }`) after validating `to` as an exact 32-byte Solana `PublicKey`.

### `solflareDepositRow(options)`

Returns a ready-to-use 2-button row `[solflareDepositButton({ ..., style: "primary" }), solanaCopyAddressButton({ to })]` while validating `to` once. Supports optional `copyText` to customize the second button label.

### `isValidSolanaAddress(address)`, `decodeBase58(input)`, & `isValidTelegramReturnUrl(url)`

- `isValidSolanaAddress(address)` — Zero-dependency strict 32-byte Solana `PublicKey` check (supports Ed25519 wallets and off-curve PDAs).
- `decodeBase58(input)` — Zero-dependency Bitcoin/Solana Base58 decoder returning `Uint8Array | null`.
- `isValidTelegramReturnUrl(url)` — Strict `https://t.me/<path>` validator (rejects credentials, non-default ports, protocol-relative `//` paths, and blank paths).

Constants: `MIN_DEPOSIT_SOL` (`0.001`), `MAX_DEPOSIT_SOL` (`1000`), `MAX_LABEL_CHARS` (`80`).

## Reference `/deposit` Page & `/api/rpc` Proxy

The `examples/` directory ships a complete zero-custody reference stack:

- **Bot integration snippet:** [examples/bot-snippet.ts](examples/bot-snippet.ts)
- **Zero-custody static `/deposit` page:** [examples/deposit-page/index.html](examples/deposit-page/index.html)
  - Zero `innerHTML` DOM construction (XSS-safe), exact 32-byte Base58 validation even before `@solana/web3.js` loads, anti-spoofing first-6/last-6 address highlighting, synchronous mobile Universal Link handoff, HTTP confirmation polling, and self-hosted `/vendor/solana-web3.min.js`.
  - Customize branding, limits, presets, and RPC endpoint before the main script via:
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
- **Allowlisted same-origin `/api/rpc` proxy:** [examples/deposit-server.ts](examples/deposit-server.ts)
  - Exports `createDepositServerHandler(...)` (Fetch API / Bun compatible), allowlists only `getLatestBlockhash`, `getBlockHeight`, `getSignatureStatuses`, `getBalance`, and `sendTransaction`, enforces UTF-8 16 KiB body caps, single-object JSON-RPC 2.0, same-origin / `Sec-Fetch-Site` checks, strict CSP/frame-ancestors headers on `/deposit`, and masks upstream RPC credentials on error.

## Development & Verification

```bash
npm install
npm run typecheck
npm run build
npm test
```

The test suite includes both unit tests (`test/telegram.test.ts`) and randomized + exhaustive boundary property tests (`test/properties.test.ts`) covering Base58 bijection, all 32 byte-length boundaries, URL fast-path/WHATWG equivalence, label sanitization, anti-smuggling, `/api/rpc` proxy security, and `/deposit` page invariants.

## License

MIT — see [LICENSE](LICENSE).
