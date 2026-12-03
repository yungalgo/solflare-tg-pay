const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_VAL = new Int8Array(128).fill(-1);
const FORM_ENC = new Array<string>(128);
const SCRATCH = new Uint16Array(128);

for (let i = 0; i < 58; i++) B58_VAL[B58.charCodeAt(i)] = i;
for (let i = 0; i < 128; i++) {
  const ok = (i >= 48 && i <= 57) || (i >= 65 && i <= 90) || (i >= 97 && i <= 122) || i === 42 || i === 45 || i === 46 || i === 95;
  FORM_ENC[i] = ok ? "" : i === 32 ? "+" : `%${i < 16 ? "0" : ""}${i.toString(16).toUpperCase()}`;
}

const LO32 = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM"; // base58(2^248)
const HI32 = "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG"; // base58(2^256 - 1)
const SYS_KEY = "11111111111111111111111111111111";
const CTL_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const CTL_STRIP_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+/g;
const BLANK_PATH_RE = /^\/(?:%20|\s)+$/i;
const CLEAN_BASE_RE = /^https:\/\/(?:[a-z0-9][a-z0-9-]*\.)*[a-z][a-z0-9-]*(?:\/[A-Za-z0-9_~-]+)*\/?$/;
const CLEAN_DEPOSIT_RE = /^https:\/\/(?:[a-z0-9][a-z0-9-]*\.)*[a-z][a-z0-9-]*(?:\/[A-Za-z0-9_~-]+)*\/?(?:\?[A-Za-z0-9_./+%=&:-]*)?$/;
const CLEAN_TG_RE = /^https:\/\/t\.me\/[A-Za-z0-9_+-][A-Za-z0-9_+~=-]*(?:\/[A-Za-z0-9_+~=-]+)*(?:\?[A-Za-z0-9_./+=&-]*|#[A-Za-z0-9_./+=&-]*)?$/;

export const MIN_DEPOSIT_SOL = 0.001;
export const MAX_DEPOSIT_SOL = 1_000;
export const MAX_LABEL_CHARS = 80;

export type SolanaCluster = "mainnet-beta" | "devnet" | "testnet";
export type TelegramButtonStyle = "primary" | "success" | "danger";
export interface TelegramUrlButton { readonly text: string; readonly url: string; readonly style?: TelegramButtonStyle; }
export interface TelegramCopyTextButton { readonly text: string; readonly copy_text: Readonly<{ text: string }>; readonly style?: TelegramButtonStyle; }
export interface DepositUrlOptions {
  readonly baseUrl: string; readonly to: string; readonly label?: string;
  readonly amountSol?: number; readonly returnUrl?: string; readonly cluster?: SolanaCluster;
}
export interface SolflareDepositButtonOptions extends DepositUrlOptions { readonly text?: string; readonly style?: TelegramButtonStyle; }
export interface SolanaCopyAddressButtonOptions { readonly to: string; readonly text?: string; readonly style?: TelegramButtonStyle; }

function parseSafeUrl(raw: string, badErr: string, schemeErr: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(badErr); }
  if (u.username || u.password) throw new Error(badErr);
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new Error(schemeErr);
  return u;
}

function formEnc(s: string, from = 0, prefix = ""): string {
  let out = prefix, start = from;
  for (let i = from; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 128) return encodeURIComponent(s).replace(/%20|[!'()~]/g, (m) => (m === "%20" ? "+" : FORM_ENC[m.charCodeAt(0)]!));
    const r = FORM_ENC[c]!;
    if (r) { if (i > start) out += s.slice(start, i); out += r; start = i + 1; }
  }
  return start === from ? (from === 0 ? s : prefix + s.slice(from)) : out + s.slice(start);
}

function cleanLabel(raw: string): string {
  if (raw.length > 0 && raw.length <= MAX_LABEL_CHARS && raw.charCodeAt(0) > 32 && raw.charCodeAt(raw.length - 1) > 32 && !CTL_RE.test(raw)) return raw;
  let s = raw.replace(/[\r\n\t]+/g, " ").replace(CTL_STRIP_RE, "").trim();
  if (s.length > MAX_LABEL_CHARS) {
    const hi = s.charCodeAt(MAX_LABEL_CHARS - 1), lo = s.charCodeAt(MAX_LABEL_CHARS);
    s = s.slice(0, hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff ? MAX_LABEL_CHARS - 1 : MAX_LABEL_CHARS).trimEnd();
  }
  return s;
}

export function decodeBase58(input: string): Uint8Array | null {
  if (typeof input !== "string" || !input.length) return null;
  const len = input.length;
  let k = 0;
  while (k < len && input.charCodeAt(k) === 49) k++;
  if (k === len) return new Uint8Array(k);
  const maxL = ((len - k) * 733 >>> 11) + 2, limbs = maxL <= 128 ? SCRATCH : new Uint16Array(maxL);
  let used = 0, i = k;
  while (i < len) {
    const c0 = input.charCodeAt(i++), d0 = c0 < 128 ? B58_VAL[c0]! : -1;
    if (d0 < 0) return null;
    let carry = d0, mult = 58;
    if (i < len) {
      const c1 = input.charCodeAt(i++), d1 = c1 < 128 ? B58_VAL[c1]! : -1;
      if (d1 < 0) return null;
      carry = d0 * 58 + d1; mult = 3364;
    }
    for (let j = 0; j < used; j++) { const v = Math.imul(limbs[j]!, mult) + carry; limbs[j] = v; carry = v >>> 16; }
    if (carry) limbs[used++] = carry;
  }
  const top = limbs[used - 1]!, tb = top >= 256 ? 2 : 1, out = new Uint8Array(k + (used - 1) * 2 + tb);
  let p = k;
  if (tb === 2) out[p++] = top >>> 8;
  out[p++] = top;
  for (let j = used - 2; j >= 0; j--) { const w = limbs[j]!; out[p++] = w >>> 8; out[p++] = w; }
  return out;
}

export function isValidSolanaAddress(address: string): boolean {
  if (typeof address !== "string") return false;
  const len = address.length;
  if (len < 32 || len > 44) return false;
  const c0 = address.charCodeAt(0);
  if (c0 === 49) return address === SYS_KEY || decodeBase58(address)?.length === 32;
  if (len < 43) return false;
  const m = len === 44 ? 74 - c0 : c0 - 52;
  if (m <= 0 && (m < 0 || (len === 44 ? address > HI32 : address < LO32))) return false;
  let hi = 0, bad = 0;
  for (let i = 0; i < 40; i += 4) {
    const a = address.charCodeAt(i), b = address.charCodeAt(i + 1), c = address.charCodeAt(i + 2), d = address.charCodeAt(i + 3);
    hi |= a | b | c | d;
    bad |= B58_VAL[a & 127]! | B58_VAL[b & 127]! | B58_VAL[c & 127]! | B58_VAL[d & 127]!;
  }
  const a = address.charCodeAt(40), b = address.charCodeAt(41), c = address.charCodeAt(42), d = address.charCodeAt(len - 1);
  return (hi | a | b | c | d) < 128 && (bad | B58_VAL[a & 127]! | B58_VAL[b & 127]! | B58_VAL[c & 127]! | B58_VAL[d & 127]!) >= 0;
}

export function isValidTelegramReturnUrl(url: string): boolean {
  if (typeof url !== "string" || url.length < 14) return false;
  if (CLEAN_TG_RE.test(url)) return true;
  try {
    const p = new URL(url);
    return p.protocol === "https:" && p.hostname === "t.me" && !p.port && !p.username && !p.password
      && p.pathname.length > 1 && !p.pathname.startsWith("//") && !BLANK_PATH_RE.test(p.pathname);
  } catch { return false; }
}

export function buildDepositUrl({ baseUrl, to, label, amountSol, returnUrl, cluster }: DepositUrlOptions): string {
  const parsed = typeof baseUrl === "string" && CLEAN_BASE_RE.test(baseUrl) && !baseUrl.includes("--")
    ? null : parseSafeUrl(baseUrl, "INVALID_BASE_URL", "BASE_URL_MUST_BE_HTTPS");
  if (!isValidSolanaAddress(to)) throw new Error("INVALID_SOLANA_ADDRESS");
  let amt = "";
  if (amountSol !== undefined) {
    if (!Number.isFinite(amountSol) || amountSol < MIN_DEPOSIT_SOL || amountSol > MAX_DEPOSIT_SOL) throw new Error("AMOUNT_SOL_OUT_OF_RANGE");
    amt = String(Math.round(amountSol * 1_000_000) / 1_000_000);
  }
  if (returnUrl !== undefined && !isValidTelegramReturnUrl(returnUrl)) throw new Error("INVALID_TELEGRAM_RETURN_URL");
  if (cluster !== undefined && cluster !== "mainnet-beta" && cluster !== "devnet" && cluster !== "testnet") throw new Error("INVALID_CLUSTER");
  const lbl = label === undefined ? "" : cleanLabel(label);
  const net = cluster && cluster !== "mainnet-beta" ? cluster : "";
  if (parsed === null) {
    return `${baseUrl.indexOf("/", 8) < 0 ? `${baseUrl}/` : baseUrl}?to=${to}`
      + (lbl ? `&label=${formEnc(lbl)}` : "")
      + (amt ? `&amount=${amt}` : "")
      + (returnUrl ? `&return=${returnUrl.startsWith("https://t.me/") ? formEnc(returnUrl, 13, "https%3A%2F%2Ft.me%2F") : formEnc(returnUrl)}` : "")
      + (net ? `&cluster=${net}` : "");
  }
  const sp = parsed.searchParams;
  for (const key of ["label", "amount", "return", "cluster"]) sp.delete(key);
  sp.set("to", to);
  if (lbl) sp.set("label", lbl);
  if (amt) sp.set("amount", amt);
  if (returnUrl) sp.set("return", returnUrl);
  if (net) sp.set("cluster", net);
  return parsed.toString();
}

export function buildSolflareUniversalLink({ depositUrl, ref }: Readonly<{ depositUrl: string; ref?: string }>): string {
  let normalized = depositUrl, origin: string;
  if (typeof depositUrl === "string" && CLEAN_DEPOSIT_RE.test(depositUrl) && !depositUrl.includes("--")) {
    const s = depositUrl.indexOf("/", 8), q = depositUrl.indexOf("?", 8), end = s >= 0 && (q < 0 || s < q) ? s : q >= 0 ? q : depositUrl.length;
    origin = depositUrl.slice(0, end);
    if (end === depositUrl.length || depositUrl.charCodeAt(end) === 63) normalized = `${origin}/${depositUrl.slice(end)}`;
  } else {
    const parsed = parseSafeUrl(depositUrl, "INVALID_DEPOSIT_URL", "DEPOSIT_URL_MUST_BE_HTTPS");
    normalized = parsed.toString(); origin = parsed.origin;
  }
  if (ref !== undefined && !(typeof ref === "string" && CLEAN_BASE_RE.test(ref) && !ref.includes("--"))) {
    parseSafeUrl(ref, "INVALID_REF_URL", "INVALID_REF_URL");
  }
  return `https://solflare.com/ul/v1/browse/${encodeURIComponent(normalized)}?ref=${encodeURIComponent(ref ?? origin)}`;
}

export function solflareDepositButton({ text = "🔥 Deposit with Solflare", style, ...urlOptions }: SolflareDepositButtonOptions): TelegramUrlButton {
  return { text, url: buildDepositUrl(urlOptions), ...(style !== undefined ? { style } : {}) };
}

export function solanaCopyAddressButton({ to, text = "📋 Copy Address", style }: SolanaCopyAddressButtonOptions): TelegramCopyTextButton {
  if (!isValidSolanaAddress(to)) throw new Error("INVALID_SOLANA_ADDRESS");
  return { text, copy_text: { text: to }, ...(style !== undefined ? { style } : {}) };
}

export function solflareDepositRow(
  { copyText = "📋 Copy Address", text = "🔥 Deposit with Solflare", style = "primary", ...urlOptions }: SolflareDepositButtonOptions & Readonly<{ copyText?: string }>,
): readonly [TelegramUrlButton, TelegramCopyTextButton] {
  return [{ text, url: buildDepositUrl(urlOptions), style }, { text: copyText, copy_text: { text: urlOptions.to } }];
}
