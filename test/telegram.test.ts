import { describe, expect, it } from "vitest";
import {
  buildDepositUrl,
  buildSolflareUniversalLink,
  isValidSolanaAddress,
  isValidTelegramReturnUrl,
  solanaCopyAddressButton,
  solflareDepositButton,
  solflareDepositRow,
} from "../src/index.js";

const VALID_PUBKEY = "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473GD";
const SYSTEM_PUBKEY = "11111111111111111111111111111111";

describe("solflare-tg-pay", () => {
  it("validates Solana base58 32-byte public keys strictly", () => {
    expect(isValidSolanaAddress(VALID_PUBKEY)).toBe(true);
    expect(isValidSolanaAddress(SYSTEM_PUBKEY)).toBe(true);
    expect(isValidSolanaAddress("")).toBe(false);
    expect(isValidSolanaAddress("not-a-pubkey")).toBe(false);
    expect(isValidSolanaAddress("0OIl111111111111111111111111111111111")).toBe(false); // invalid base58 chars
    expect(isValidSolanaAddress("1111111111111111111111111111111")).toBe(false); // 31 bytes
    expect(isValidSolanaAddress("111111111111111111111111111111111")).toBe(false); // 33 bytes
  });

  it("validates Telegram return deep links strictly", () => {
    expect(isValidTelegramReturnUrl("https://t.me/squadsfun_bot?start=dep_abc")).toBe(true);
    expect(isValidTelegramReturnUrl("http://t.me/squadsfun_bot")).toBe(false);
    expect(isValidTelegramReturnUrl("https://evil.example/squadsfun_bot")).toBe(false);
    expect(isValidTelegramReturnUrl("javascript:alert(1)")).toBe(false);
  });

  it("builds validated deposit URLs, Solflare mobile universal links, and Telegram inline buttons", () => {
    const url = buildDepositUrl({
      baseUrl: "https://squads.fun/deposit",
      to: VALID_PUBKEY,
      label: "Moon Friends\nSquad",
      amountSol: 0.25,
      returnUrl: "https://t.me/squadsfun_bot?start=dep_moonfrds",
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://squads.fun/deposit");
    expect(parsed.searchParams.get("to")).toBe(VALID_PUBKEY);
    expect(parsed.searchParams.get("label")).toBe("Moon Friends Squad");
    expect(parsed.searchParams.get("amount")).toBe("0.25");
    expect(parsed.searchParams.get("return")).toBe("https://t.me/squadsfun_bot?start=dep_moonfrds");
    expect(parsed.searchParams.get("cluster")).toBeNull();

    const universal = buildSolflareUniversalLink({ depositUrl: url });
    expect(universal).toBe(
      `https://solflare.com/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent("https://squads.fun")}`,
    );

    const btn = solflareDepositButton({
      baseUrl: "https://squads.fun/deposit",
      to: VALID_PUBKEY,
      label: "Moon Friends",
    });
    expect(btn.text).toBe("🔥 Deposit with Solflare");
    expect(btn.url).toContain(`to=${VALID_PUBKEY}`);
  });

  it("rejects non-https base URLs, out-of-range SOL amounts, and invalid return URLs", () => {
    expect(() => buildDepositUrl({ baseUrl: "http://squads.fun/deposit", to: VALID_PUBKEY }))
      .toThrow("BASE_URL_MUST_BE_HTTPS");
    expect(() => buildDepositUrl({ baseUrl: "http://localhost:3000/deposit", to: VALID_PUBKEY }))
      .not.toThrow();
    expect(() => buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to: VALID_PUBKEY, amountSol: 0.0001 }))
      .toThrow("AMOUNT_SOL_OUT_OF_RANGE");
    expect(() => buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to: VALID_PUBKEY, amountSol: 10_000 }))
      .toThrow("AMOUNT_SOL_OUT_OF_RANGE");
    expect(() => buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to: VALID_PUBKEY, returnUrl: "https://phish.me/bot" }))
      .toThrow("INVALID_TELEGRAM_RETURN_URL");
  });

  it("builds Bot API 7.11 copy_text buttons, Bot API 9.4 styled buttons, and 1-row deposit keyboards", () => {
    const copy = solanaCopyAddressButton({ to: VALID_PUBKEY });
    expect(copy).toEqual({ text: "📋 Copy Address", copy_text: { text: VALID_PUBKEY } });
    expect(() => solanaCopyAddressButton({ to: "bad-address" })).toThrow("INVALID_SOLANA_ADDRESS");

    const styled = solflareDepositButton({
      baseUrl: "https://squads.fun/deposit",
      to: VALID_PUBKEY,
      style: "primary",
    });
    expect(styled.style).toBe("primary");

    const row = solflareDepositRow({
      baseUrl: "https://squads.fun/deposit",
      to: VALID_PUBKEY,
      label: "Degens HQ",
      returnUrl: "https://t.me/squadsfunbot?start=dep_ab12cd34",
    });
    expect(row).toHaveLength(2);
    expect(row[0].style).toBe("primary");
    expect(row[0].url).toContain(`to=${VALID_PUBKEY}`);
    expect(row[1]).toEqual({ text: "📋 Copy Address", copy_text: { text: VALID_PUBKEY } });
  });
});
