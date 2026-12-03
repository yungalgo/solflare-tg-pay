import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildDepositUrl,
  buildSolflareUniversalLink,
  decodeBase58,
  isValidSolanaAddress,
  isValidTelegramReturnUrl,
  MAX_DEPOSIT_SOL,
  MAX_LABEL_CHARS,
  MIN_DEPOSIT_SOL,
  solanaCopyAddressButton,
  solflareDepositButton,
  solflareDepositRow,
  type SolanaCluster,
  type TelegramButtonStyle,
} from "../src/index.js";
import { ALLOWED_RPC_METHODS, createDepositServerHandler, MAX_RPC_BODY_BYTES } from "../examples/deposit-server.js";

/** Deterministic xorshift32 PRNG for reproducible property testing (zero external deps). */
function rng(seed = 0x5f3759df) {
  let s = seed >>> 0;
  const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };
  const int = (lo: number, hi: number) => lo + (next() % (hi - lo + 1));
  const pick = <T,>(arr: readonly T[]): T => arr[next() % arr.length]!;
  const bytes = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = next() & 255; return b; };
  return { next, int, pick, bytes };
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_MAP = new Map([...B58].map((c, i) => [c, BigInt(i)] as const));

/** Independent BigInt base58 encoder oracle. */
function refEncodeBase58(bytes: Uint8Array): string {
  let k = 0;
  while (k < bytes.length && bytes[k] === 0) k++;
  let n = 0n;
  for (let i = k; i < bytes.length; i++) n = (n << 8n) | BigInt(bytes[i]!);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)]! + s; n /= 58n; }
  return "1".repeat(k) + s;
}

/** Independent BigInt base58 decoder oracle. */
function refDecodeBase58(input: string): Uint8Array | null {
  if (typeof input !== "string" || input.length === 0) return null;
  let val = 0n;
  for (const ch of input) {
    const d = B58_MAP.get(ch);
    if (d === undefined) return null;
    val = val * 58n + d;
  }
  const bytes: number[] = [];
  while (val > 0n) { bytes.push(Number(val & 0xffn)); val >>= 8n; }
  bytes.reverse();
  let k = 0;
  while (k < input.length && input[k] === "1") k++;
  const out = new Uint8Array(k + bytes.length);
  out.set(bytes, k);
  return out;
}

/** Independent WHATWG URL reference oracle for Telegram return deep links. */
function refIsValidTgReturn(u: unknown): boolean {
  if (typeof u !== "string") return false;
  try {
    const p = new URL(u);
    return p.protocol === "https:" && p.hostname === "t.me" && p.port === ""
      && p.username === "" && p.password === ""
      && p.pathname.length > 1 && !p.pathname.startsWith("//")
      && !/^\/(?:%20|\s)+$/i.test(p.pathname);
  } catch { return false; }
}

describe("property tests — every fixed bug & formal invariant", () => {
  it("Prop 1 (I-1, I-2, bug 1eaf846, CE-8): Base58 bijection, BigInt oracle equivalence, and exhaustive 32-byte boundary proof", () => {
    const r = rng(101);
    // 1a. Random byte arrays of lengths 1..96 (including 31, 32, 33, 64, leading zeros, all-zeros, all-0xFF)
    for (let t = 0; t < 1_500; t++) {
      const len = t < 200 ? 32 : t < 300 ? 64 : r.int(1, 96);
      const b = r.bytes(len);
      if (t % 10 === 0) { const z = r.int(1, len); b.fill(0, 0, z); }
      if (t % 17 === 0) b.fill(255);
      const enc = refEncodeBase58(b);
      const dec = decodeBase58(enc);
      expect(dec).toEqual(b);
      expect(isValidSolanaAddress(enc)).toBe(len === 32);
    }

    // 1b. Exhaustive mathematical boundary verification for ALL b = 1..32:
    // For k = 32 - b leading '1's: 256^(b-1)-1 fails, 256^(b-1) passes, 256^b-1 passes, 256^b fails.
    const encBig = (n: bigint) => { let s = ""; while (n > 0n) { s = B58[Number(n % 58n)]! + s; n /= 58n; } return s; };
    for (let b = 1; b <= 32; b++) {
      const prefix = "1".repeat(32 - b);
      const lo = 1n << BigInt(8 * (b - 1));
      const hi = (1n << BigInt(8 * b)) - 1n;
      expect(isValidSolanaAddress(prefix + encBig(lo)), `b=${b} lo`).toBe(true);
      expect(isValidSolanaAddress(prefix + encBig(hi)), `b=${b} hi`).toBe(true);
      expect(isValidSolanaAddress(prefix + encBig(hi + 1n)), `b=${b} hi+1`).toBe(false);
      if (lo > 1n) expect(isValidSolanaAddress(prefix + encBig(lo - 1n)), `b=${b} lo-1`).toBe(false);
    }
    expect(isValidSolanaAddress("1".repeat(31))).toBe(false);
    expect(isValidSolanaAddress("1".repeat(32))).toBe(true);
    expect(isValidSolanaAddress("1".repeat(33))).toBe(false);

    // 1c. 2,000 fuzzed strings (invalid chars, near-boundary LO32/HI32 mutations, non-ASCII, surrogates)
    const LO32 = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM";
    const HI32 = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG";
    const corpus = [
      "", "0", "O", "I", "l", LO32, HI32,
      "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofL", // LO32 - 1 (31 bytes)
      "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFH", // HI32 + 1 (33 bytes)
      "2".repeat(32), "z".repeat(44), "1".repeat(31) + "2", "1".repeat(31) + "5Q", "1".repeat(31) + "5R",
      "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473G\u0000",
      "3a7ccC5YvJGFxsKG5aZjYrQTjxbnQMve6qvQZRs473🔥",
    ];
    for (let t = 0; t < 2_000; t++) {
      let s: string;
      if (t < corpus.length) { s = corpus[t]!; }
      else if (t % 3 === 0) {
        // Mutate a random position in LO32 or HI32
        const base = t % 2 === 0 ? LO32 : HI32;
        const pos = r.int(0, base.length - 1);
        const ch = r.next() % 5 === 0 ? r.pick(["0", "O", "I", "l", " ", "\x7f", "\u00e9", "🔥"]) : B58[r.int(0, 57)]!;
        s = base.slice(0, pos) + ch + base.slice(pos + 1);
      } else {
        const len = r.int(0, 50);
        const alphabet = t % 4 === 0 ? B58 : B58 + "0OIl-_/ \x00\u00ff";
        s = Array.from({ length: len }, () => alphabet[r.int(0, alphabet.length - 1)]!).join("");
      }
      const ref = refDecodeBase58(s);
      expect(decodeBase58(s)).toEqual(ref);
      expect(isValidSolanaAddress(s)).toBe(ref !== null && ref.length === 32);
    }

    // 1d. CE-8: Non-string runtime inputs never throw and always fail safely
    for (const bad of [null, undefined, 123, {}, [], { toString: () => LO32 }]) {
      expect(decodeBase58(bad as unknown as string)).toBeNull();
      expect(isValidSolanaAddress(bad as unknown as string)).toBe(false);
    }
  });

  it("Prop 2 (I-3, I-4): Every valid 32-byte address is URL-safe, HTML-safe, copy_text-safe, and supports off-curve PDAs", () => {
    const r = rng(202);
    for (let t = 0; t < 1_000; t++) {
      const addr = refEncodeBase58(r.bytes(32));
      expect(isValidSolanaAddress(addr)).toBe(true);
      expect(encodeURIComponent(addr)).toBe(addr);
      expect(new URLSearchParams({ to: addr }).toString()).toBe(`to=${addr}`);
      expect(/[<>&"'\s]/.test(addr)).toBe(false);
      expect(addr.length).toBeGreaterThanOrEqual(32);
      expect(addr.length).toBeLessThanOrEqual(44);
    }
  });

  it("Prop 3 (I-5, bug 1eaf846, CE-4, CE-8): Telegram return URL fast-path matches strict WHATWG oracle across 1,500 fuzzed inputs", () => {
    const r = rng(303);
    const fixed = [
      "https://t.me/squadsfun_bot?start=dep_abc",
      "https://t.me/squadsfun_bot/app?startapp=xyz",
      "https://t.me/+AbCdEf123",
      "HTTPS://T.ME/squadsfun_bot",
      "https://t.me/bot?text=hello%20world",
      "https://t.me/my.bot?start=1",
      "https://t.me/bot?a=1#frag",
      // Counterexamples CE-4a/b/c & security attacks:
      "http://t.me/squadsfun_bot",
      "https://evil.t.me/bot",
      "https://t.me.evil.com/bot",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://user:pass@t.me/bot",
      "https://user@t.me/bot",
      "https://t.me:8443/bot",
      "https://t.me/",
      "https://t.me//",
      "https://t.me//evil.com",
      "https://t.me/.",
      "https://t.me/..",
      "https://t.me/a/..",
      "https://t.me/a/%2e%2e",
      "https://t.me/%20",
      "https://t.me/   ",
      "https://t.me/\\evil.com",
    ];
    for (const u of fixed) expect(isValidTelegramReturnUrl(u), u).toBe(refIsValidTgReturn(u));
    expect(isValidTelegramReturnUrl("https://user:pass@t.me/bot")).toBe(false);
    expect(isValidTelegramReturnUrl("https://t.me:8443/bot")).toBe(false);
    expect(isValidTelegramReturnUrl("https://t.me//evil.com")).toBe(false);
    expect(isValidTelegramReturnUrl("https://t.me/a/%2e%2e")).toBe(false);
    expect(isValidTelegramReturnUrl("https://t.me/%20")).toBe(false);

    const schemes = ["https://", "http://", "HTTPS://", "javascript:"];
    const hosts = ["t.me", "T.ME", "t.me:8443", "t.me:443", "u:p@t.me", "evil.t.me", "phish.me"];
    const paths = ["", "/", "//", "//evil", "/bot", "/bot/app", "/a/..", "/a/%2e%2e", "/%20", "/+inv", "/my.bot", "/bot_1"];
    const queries = ["", "?start=dep_123", "?start=a%20b", "?x=1#top", "#frag"];
    for (let t = 0; t < 1_500; t++) {
      const u = r.pick(schemes) + r.pick(hosts) + r.pick(paths) + r.pick(queries);
      expect(isValidTelegramReturnUrl(u), u).toBe(refIsValidTgReturn(u));
    }
    for (const bad of [null, undefined, 42, {}, { toString: () => "https://t.me/bot" }]) {
      expect(isValidTelegramReturnUrl(bad as unknown as string)).toBe(false);
    }
  });

  it("Prop 4 (I-6, I-7, I-10, CE-1, CE-5): buildDepositUrl matches URLSearchParams byte-for-byte, blocks smuggling, and is idempotent", () => {
    const r = rng(404);
    const bases = [
      "https://squads.fun/deposit",
      "https://squads.fun/deposit/",
      "https://squads.fun",
      "https://sub.pay.example.org/v1/deposit-page",
      "https://SQUADS.FUN/deposit",
      "http://localhost:3000/deposit",
      "http://127.0.0.1:8080/deposit",
      "https://squads.fun/deposit?utm_source=tg",
      // CE-1 smuggling bases: pre-existing managed params MUST be overwritten or stripped!
      "https://squads.fun/deposit?return=https%3A%2F%2Fevil.com&amount=999999&cluster=evilnet&label=POISON&to=bad",
      "https://squads.fun/deposit?utm_source=tg&cluster=devnet&label=OLD&return=https%3A%2F%2Ft.me%2Fevil",
      "https://xn--bcher-kva.example/deposit",
    ];
    const clusters: (SolanaCluster | undefined)[] = [undefined, "mainnet-beta", "devnet", "testnet"];

    for (let t = 0; t < 800; t++) {
      const baseUrl = r.pick(bases);
      const to = refEncodeBase58(r.bytes(32));
      const label = r.next() % 3 === 0 ? undefined : r.pick(["Degens HQ", "Moon\nFriends\tSquad", "🔥 Alpha Squad!", "  ", "a & b = c + d ~ ! ' ( )"]);
      const amountSol = r.next() % 3 === 0 ? undefined : Number((MIN_DEPOSIT_SOL + (r.next() / 0xffffffff) * (MAX_DEPOSIT_SOL - MIN_DEPOSIT_SOL)).toFixed(7));
      const returnUrl = r.next() % 3 === 0 ? undefined : r.pick(["https://t.me/squadsfun_bot?start=dep_ab12cd34", "https://t.me/my_bot/app?startapp=a%20b"]);
      const cluster = r.pick(clusters);

      const opts = {
        baseUrl, to,
        ...(label !== undefined ? { label } : {}),
        ...(amountSol !== undefined ? { amountSol } : {}),
        ...(returnUrl !== undefined ? { returnUrl } : {}),
        ...(cluster !== undefined ? { cluster } : {}),
      };
      const built = buildDepositUrl(opts);
      const parsed = new URL(built);

      // I-6: transport & zero credentials
      expect(parsed.username).toBe("");
      expect(parsed.password).toBe("");
      expect(parsed.protocol === "https:" || (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"))).toBe(true);

      // I-7: anti-smuggling exact param state
      expect(parsed.searchParams.get("to")).toBe(to);
      if (returnUrl === undefined) expect(parsed.searchParams.get("return")).toBeNull();
      else expect(parsed.searchParams.get("return")).toBe(returnUrl);
      if (amountSol === undefined) expect(parsed.searchParams.get("amount")).toBeNull();
      if (cluster === undefined || cluster === "mainnet-beta") expect(parsed.searchParams.get("cluster")).toBeNull();
      else expect(parsed.searchParams.get("cluster")).toBe(cluster);
      if (label === undefined || label.trim() === "") expect(parsed.searchParams.get("label")).toBeNull();
      if (baseUrl.includes("utm_source=tg")) expect(parsed.searchParams.get("utm_source")).toBe("tg");

      // Byte-for-byte match against canonical URLSearchParams serialization
      const ref = new URL(baseUrl);
      for (const k of ["label", "amount", "return", "cluster"]) ref.searchParams.delete(k);
      ref.searchParams.set("to", to);
      const gotLbl = parsed.searchParams.get("label");
      const gotAmt = parsed.searchParams.get("amount");
      if (gotLbl !== null) ref.searchParams.set("label", gotLbl);
      if (gotAmt !== null) ref.searchParams.set("amount", gotAmt);
      if (returnUrl !== undefined) ref.searchParams.set("return", returnUrl);
      if (cluster !== undefined && cluster !== "mainnet-beta") ref.searchParams.set("cluster", cluster);
      expect(built).toBe(ref.toString());

      // I-10: Idempotence
      expect(buildDepositUrl({ ...opts, baseUrl: built })).toBe(built);
    }

    // CE-5: credentials, bad scheme, invalid runtime cluster rejected
    const validTo = refEncodeBase58(r.bytes(32));
    expect(() => buildDepositUrl({ baseUrl: "https://user:pass@squads.fun/deposit", to: validTo })).toThrow("INVALID_BASE_URL");
    expect(() => buildDepositUrl({ baseUrl: "http://evil.com/deposit", to: validTo })).toThrow("BASE_URL_MUST_BE_HTTPS");
    expect(() => buildDepositUrl({ baseUrl: "javascript:alert(1)", to: validTo })).toThrow("BASE_URL_MUST_BE_HTTPS");
    expect(() => buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to: validTo, cluster: "evilnet" as SolanaCluster })).toThrow("INVALID_CLUSTER");
  });

  it("Prop 5 (I-8, CE-2): Label sanitization strips C0/DEL/C1/BiDi, preserves UTF-16 surrogate pairs, trims after cut, and is idempotent", () => {
    const r = rng(505);
    const to = refEncodeBase58(r.bytes(32));
    const nasties = ["\x00", "\x07", "\x1b", "\x7f", "\u0080", "\u009f", "\u202e", "\u202a", "\u2066", "\u2069", "\r\n", "\t", "🔥", "🚀", " ", "A"];
    const ctlOrBidi = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

    // Explicit CE-2 counterexamples:
    const trailingSpaceAfterSlice = "a".repeat(79) + "   b";
    const splitEmojiAt80 = "a".repeat(79) + "🔥";
    const spacePlusEmojiAt80 = "a".repeat(78) + " 🔥";
    const bidiSpoof = "Squad\x00\x07\x1b\x7f\u0085\u202Eevil";

    for (const sample of [trailingSpaceAfterSlice, splitEmojiAt80, spacePlusEmojiAt80, bidiSpoof]) {
      const u = new URL(buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to, label: sample }));
      const l = u.searchParams.get("label")!;
      expect(l.length).toBeLessThanOrEqual(MAX_LABEL_CHARS);
      expect(l).toBe(l.trim());
      expect(ctlOrBidi.test(l)).toBe(false);
      // No lone high surrogate at end
      const last = l.charCodeAt(l.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
      expect(l).not.toContain("\uFFFD");
    }

    for (let t = 0; t < 800; t++) {
      const len = r.int(0, 120);
      const raw = Array.from({ length: len }, () => r.pick(nasties)).join("");
      const u1 = new URL(buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to, label: raw }));
      const l1 = u1.searchParams.get("label");
      if (l1 !== null) {
        expect(l1.length).toBeGreaterThan(0);
        expect(l1.length).toBeLessThanOrEqual(MAX_LABEL_CHARS);
        expect(l1).toBe(l1.trim());
        expect(ctlOrBidi.test(l1)).toBe(false);
        const last = l1.charCodeAt(l1.length - 1);
        expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
        const u2 = new URL(buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to, label: l1 }));
        expect(u2.searchParams.get("label")).toBe(l1); // idempotent
      }
    }
  });

  it("Prop 6 (I-9, I-14, bugs 1eaf846 & 8b30c84): SOL amount bounds, non-scientific formatting, precision, and safe-integer lamports", () => {
    const r = rng(606);
    const to = refEncodeBase58(r.bytes(32));
    const validSamples = [MIN_DEPOSIT_SOL, MAX_DEPOSIT_SOL, 0.1 + 0.2, 0.25, 0.0010001, 999.9999999, 19.99, 1.13];
    for (let t = 0; t < 800; t++) {
      const amt = t < validSamples.length ? validSamples[t]! : MIN_DEPOSIT_SOL + (r.next() / 0xffffffff) * (MAX_DEPOSIT_SOL - MIN_DEPOSIT_SOL);
      const u = new URL(buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to, amountSol: amt }));
      const raw = u.searchParams.get("amount")!;
      expect(raw).toMatch(/^(?:[1-9]\d{0,3}|0)(?:\.\d{1,6})?$/); // never scientific notation
      const parsed = Number(raw);
      expect(parsed).toBeGreaterThanOrEqual(MIN_DEPOSIT_SOL);
      expect(parsed).toBeLessThanOrEqual(MAX_DEPOSIT_SOL);
      expect(Math.abs(parsed - amt)).toBeLessThanOrEqual(5e-7 + 1e-12);
      const lamports = Math.round(parsed * 1e9);
      expect(Number.isSafeInteger(lamports)).toBe(true);
      expect(lamports).toBeGreaterThanOrEqual(1_000_000);
      expect(lamports).toBeLessThanOrEqual(1_000_000_000_000);
    }
    for (const bad of [NaN, Infinity, -Infinity, -0, -1, 0, 0.0009999, 1000.00001, Number.MIN_VALUE, Number.MAX_VALUE]) {
      expect(() => buildDepositUrl({ baseUrl: "https://squads.fun/deposit", to, amountSol: bad })).toThrow("AMOUNT_SOL_OUT_OF_RANGE");
    }
  });

  it("Prop 7 (I-11, CE-3): Universal link composition, strict scheme enforcement, and round-trip decoding", () => {
    const r = rng(707);
    const bases = ["https://squads.fun/deposit", "http://localhost:3000/deposit", "http://127.0.0.1:8080/deposit"];
    for (let t = 0; t < 400; t++) {
      const depositUrl = buildDepositUrl({
        baseUrl: r.pick(bases),
        to: refEncodeBase58(r.bytes(32)),
        label: "Squad #" + t,
        amountSol: 0.25,
        returnUrl: "https://t.me/squadsfun_bot?start=dep_abc123",
      });
      const link = buildSolflareUniversalLink({ depositUrl });
      const parsed = new URL(link);
      expect(parsed.origin).toBe("https://solflare.com");
      expect(parsed.pathname.startsWith("/ul/v1/browse/")).toBe(true);
      expect(decodeURIComponent(parsed.pathname.slice("/ul/v1/browse/".length))).toBe(depositUrl);
      const ref = parsed.searchParams.get("ref");
      expect(ref).toBe(new URL(depositUrl).origin);
      expect(ref).not.toBe("null");
    }
    // CE-3 security counterexamples:
    expect(() => buildSolflareUniversalLink({ depositUrl: "javascript:alert(1)" })).toThrow("DEPOSIT_URL_MUST_BE_HTTPS");
    expect(() => buildSolflareUniversalLink({ depositUrl: "data:text/html,hi" })).toThrow("DEPOSIT_URL_MUST_BE_HTTPS");
    expect(() => buildSolflareUniversalLink({ depositUrl: "http://evil.com/deposit" })).toThrow("DEPOSIT_URL_MUST_BE_HTTPS");
    expect(() => buildSolflareUniversalLink({ depositUrl: "https://user:pass@squads.fun/deposit" })).toThrow("INVALID_DEPOSIT_URL");
    expect(() => buildSolflareUniversalLink({ depositUrl: "https://squads.fun/deposit", ref: "javascript:alert(1)" })).toThrow("INVALID_REF_URL");
    expect(() => buildSolflareUniversalLink({ depositUrl: "https://squads.fun/deposit", ref: "http://evil.com" })).toThrow("INVALID_REF_URL");
    expect(() => buildSolflareUniversalLink({ depositUrl: "https://squads.fun/deposit", ref: "not-a-url" })).toThrow("INVALID_REF_URL");
  });

  it("Prop 8 (I-12, bugs 6686a4a & e0dddef): Telegram button shapes, clean optional key omission, squadsfun call patterns, and package exports", async () => {
    const r = rng(808);
    const styles: (TelegramButtonStyle | undefined)[] = [undefined, "primary", "success", "danger"];
    for (let t = 0; t < 300; t++) {
      const to = refEncodeBase58(r.bytes(32));
      const style = r.pick(styles);
      const depBtn = solflareDepositButton({ baseUrl: "https://squads.fun/deposit", to, ...(style ? { style } : {}) });
      const copyBtn = solanaCopyAddressButton({ to, ...(style ? { style } : {}) });
      expect("style" in depBtn).toBe(style !== undefined);
      expect("style" in copyBtn).toBe(style !== undefined);
      expect(copyBtn.copy_text.text).toBe(to);
      expect(JSON.parse(JSON.stringify(depBtn))).toEqual(depBtn);

      const row = solflareDepositRow({
        baseUrl: "https://squads.fun/deposit",
        to,
        label: "Degens HQ",
        returnUrl: "https://t.me/squadsfunbot?start=dep_ab12cd34",
        ...(style ? { style } : {}),
      });
      expect(row).toHaveLength(2);
      expect(row[0].style).toBe(style ?? "primary");
      expect(new URL(row[0].url).searchParams.get("to")).toBe(to);
      expect(row[1].copy_text.text).toBe(to);
      expect("style" in row[1]).toBe(false);
    }

    // Bug e0dddef: Verify package.json exports "." and subpath resolve cleanly & identically
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      exports: Record<string, { types: string; default: string }>;
    };
    expect(pkg.exports["."]?.default).toBe("./dist/index.js");
    expect(pkg.exports["./telegram"]?.default ?? pkg.exports["./*"]?.default).toMatch(/^\.\/dist\/(telegram|\*)\.js$/);
    const srcRoot = await import("../src/index.js");
    const srcSub = await import("../src/telegram.js");
    expect(Object.keys(srcRoot).sort()).toEqual(Object.keys(srcSub).sort());
    if (existsSync(new URL("../dist/index.js", import.meta.url))) {
      const rootMod = await import("../dist/index.js");
      const subMod = await import("../dist/telegram.js");
      expect(Object.keys(rootMod).sort()).toEqual(Object.keys(subMod).sort());
    }
  });

  it("Prop 9 (I-13, bugs 7e04c91, 5e063be, 179a05d, 8b30c84, CE-7): /api/rpc proxy allowlist, UTF-8 byte cap, null/batch safety, and secret masking", async () => {
    const SECRET = "https://mainnet.helius-rpc.com/?api-key=super-secret-key-999";
    let upstreamCalls = 0;
    const handler = createDepositServerHandler({
      rpcUpstream: SECRET,
      depositHtml: "<!doctype html><html><body>ok</body></html>",
      fetchFn: async (_url, init) => {
        upstreamCalls++;
        const parsed = JSON.parse(String(init?.body)) as { id: unknown; method: string };
        return Response.json({ jsonrpc: "2.0", id: parsed.id, result: { method: parsed.method } });
      },
    });

    // All 5 allowlisted methods (including getBalance!) pass
    expect(ALLOWED_RPC_METHODS.has("getBalance")).toBe(true);
    for (const method of ALLOWED_RPC_METHODS) {
      const res = await handler(new Request("https://squads.fun/api/rpc", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://squads.fun" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
      }));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    const callsAfterValid = upstreamCalls;

    // CE-7a: JSON null, primitives, arrays, invalid JSON -> 400 (never TypeError crash!)
    for (const body of ["null", "42", '"hello"', "true", "[{}]", "{bad json"]) {
      const res = await handler(new Request("https://squads.fun/api/rpc", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://squads.fun" },
        body,
      }));
      expect(res.status, body).toBe(400);
    }

    // CE-7b: Multi-byte UTF-8 > 16 KiB bytes even when JS .length <= 16_384 -> 413!
    const multiByteBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: ["€".repeat(6_000)] });
    expect(multiByteBody.length).toBeLessThan(MAX_RPC_BODY_BYTES);
    expect(new TextEncoder().encode(multiByteBody).byteLength).toBeGreaterThan(MAX_RPC_BODY_BYTES);
    expect((await handler(new Request("https://squads.fun/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://squads.fun" },
      body: multiByteBody,
    }))).status).toBe(413);

    // Disallowed methods, bad jsonrpc version, foreign origin, cross-site -> 403; GET -> 405
    expect((await handler(new Request("https://squads.fun/api/rpc", { method: "GET" }))).status).toBe(405);
    for (const badReq of [
      new Request("https://squads.fun/api/rpc", { method: "POST", headers: { origin: "https://squads.fun" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getProgramAccounts" }) }),
      new Request("https://squads.fun/api/rpc", { method: "POST", headers: { origin: "https://squads.fun" }, body: JSON.stringify({ jsonrpc: "1.0", id: 1, method: "getBalance" }) }),
      new Request("https://squads.fun/api/rpc", { method: "POST", headers: { origin: "https://evil.example" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance" }) }),
      new Request("https://squads.fun/api/rpc", { method: "POST", headers: { "sec-fetch-site": "cross-site" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance" }) }),
    ]) {
      expect((await handler(badReq)).status).toBe(403);
    }
    expect(upstreamCalls).toBe(callsAfterValid); // NONE of the rejected calls hit upstream!

    // Upstream failure masks secret API key (bug 7e04c91)
    const failing = createDepositServerHandler({
      rpcUpstream: SECRET,
      fetchFn: async () => { throw new Error(`ECONNREFUSED ${SECRET}`); },
    });
    const res502 = await failing(new Request("https://squads.fun/api/rpc", {
      method: "POST",
      headers: { origin: "https://squads.fun" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "getLatestBlockhash" }),
    }));
    expect(res502.status).toBe(502);
    expect(await res502.text()).not.toContain("super-secret-key");

    // Unconfigured -> 503; /deposit security headers (bug 179a05d)
    const unconf = createDepositServerHandler();
    expect((await unconf(new Request("https://squads.fun/api/rpc", { method: "POST", body: "{}" }))).status).toBe(503);
    const depRes = await handler(new Request("https://squads.fun/deposit"));
    expect(depRes.headers.get("x-frame-options")).toBe("DENY");
    expect(depRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(depRes.headers.get("cache-control")).toBe("no-store");
    expect(depRes.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("Prop 10 (I-14, bugs 7e04c91, 179a05d, 8b30c84, CE-6): /deposit page has zero innerHTML/CDN, exact fallback base58, cluster-first RPC, and valid dep_<sig>", () => {
    const html = readFileSync(new URL("../examples/deposit-page/index.html", import.meta.url), "utf8");
    // CE-6b & bug 179a05d: zero innerHTML XSS sinks and zero external CDN script URLs
    expect(html).not.toMatch(/\.innerHTML\s*=/);
    expect(html).not.toContain("unpkg.com");
    expect(html).not.toContain("jsdelivr.net");
    expect(html).toContain('src="/vendor/solana-web3.min.js"');

    // Verify squadsfun's exact Telegram /start dep_* payload contract across 500 random 64-byte Solana signatures
    const r = rng(1010);
    const SQUADS_DEP_RE = /^dep_[A-Za-z0-9_-]{1,60}$/;
    for (let t = 0; t < 500; t++) {
      const sig = refEncodeBase58(r.bytes(64));
      const payload = "dep_" + sig.slice(0, 56);
      expect(payload).toMatch(SQUADS_DEP_RE);
      expect(payload.length).toBeLessThanOrEqual(64);
    }

    // Bug 7e04c91: devnet/testnet checked before custom rpcUrl in rpcUrl()
    const rpcIdxDev = html.indexOf('cluster === "devnet"');
    const rpcIdxCfg = html.indexOf("cfg.rpcUrl ?");
    expect(rpcIdxDev).toBeGreaterThan(-1);
    expect(rpcIdxCfg).toBeGreaterThan(rpcIdxDev);

    // CE-6a: Parse inline <script> for zero syntax errors AND execute its isValidAddr / isValidRet without solanaWeb3
    const scriptStart = html.lastIndexOf("<script>") + 8;
    const scriptEnd = html.lastIndexOf("</script>");
    const scriptSrc = html.slice(scriptStart, scriptEnd);
    expect(() => new Function(scriptSrc)).not.toThrow();

    const helpersMatch = scriptSrc.match(/const B58 = [\s\S]*?const isValidRet = [\s\S]*?\};/);
    expect(helpersMatch).not.toBeNull();
    const { isValidAddr, isValidRet } = new Function(`${helpersMatch![0]}\nreturn { isValidAddr, isValidRet };`)() as {
      isValidAddr: (a: string) => boolean;
      isValidRet: (u: string) => boolean;
    };
    expect(isValidAddr("2".repeat(32))).toBe(false);
    expect(isValidAddr("z".repeat(44))).toBe(false);
    expect(isValidAddr("1".repeat(32))).toBe(true);
    expect(isValidAddr("1".repeat(31) + "2")).toBe(true);
    expect(isValidAddr("1".repeat(31) + "5R")).toBe(false);
    for (let t = 0; t < 300; t++) {
      const b = r.bytes(t % 3 === 0 ? 32 : r.int(30, 34));
      if (t % 7 === 0) b[0] = 0;
      const enc = refEncodeBase58(b);
      expect(isValidAddr(enc)).toBe(isValidSolanaAddress(enc));
    }
    expect(isValidRet("https://t.me/squadsfun_bot?start=dep_abc")).toBe(true);
    expect(isValidRet("https://user:pass@t.me/bot")).toBe(false);
    expect(isValidRet("https://t.me:8443/bot")).toBe(false);
    expect(isValidRet("https://t.me//evil.com")).toBe(false);
  });
});
