// Usage: SOLANA_RPC_URL="https://mainnet.helius-rpc.com/?api-key=KEY" PORT=3000 bun examples/deposit-server.ts
export const ALLOWED_RPC_METHODS = new Set(["getLatestBlockhash", "getBlockHeight", "getSignatureStatuses", "getBalance", "sendTransaction"]);
export const MAX_RPC_BODY_BYTES = 16_384;

const NO_STORE = { "cache-control": "no-store" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
const DEPOSIT_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.mainnet-beta.solana.com https://api.devnet.solana.com https://api.testnet.solana.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
} as const;

export function createDepositServerHandler(opts: Readonly<{ rpcUpstream?: string; depositHtml?: string; fetchFn?: typeof fetch }> = {}) {
  const rpcUpstream = opts.rpcUpstream?.trim() ?? "", fetchFn = opts.fetchFn ?? fetch, depositHtml = opts.depositHtml;
  const enc = new TextEncoder();
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/health") return json({ ok: true, rpcProxy: Boolean(rpcUpstream) });
    if ((url.pathname === "/deposit" || url.pathname === "/deposit/") && depositHtml) return new Response(depositHtml, { headers: DEPOSIT_HEADERS });
    if (url.pathname !== "/api/rpc") return new Response("Not found", { status: 404 });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!rpcUpstream) return json({ error: "RPC proxy not configured" }, 503);
    const origin = req.headers.get("origin")?.trim();
    if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site" || (origin && origin !== url.origin)) {
      return json({ error: "Origin not allowed" }, 403);
    }
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_RPC_BODY_BYTES) return json({ error: "Payload too large" }, 413);
    const raw = await req.text();
    if (enc.encode(raw).byteLength > MAX_RPC_BODY_BYTES) return json({ error: "Payload too large" }, 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json({ error: "Invalid JSON" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Single JSON-RPC object required" }, 400);
    const rec = body as Record<string, unknown>;
    if (rec.jsonrpc !== "2.0" || typeof rec.method !== "string" || !ALLOWED_RPC_METHODS.has(rec.method)) {
      return json({ error: "RPC method not allowed" }, 403);
    }
    try {
      const res = await fetchFn(rpcUpstream, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: rec.id ?? 1, method: rec.method, params: rec.params ?? [] }),
        signal: AbortSignal.timeout(10_000),
      });
      return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json; charset=utf-8", ...NO_STORE } });
    } catch {
      return json({ jsonrpc: "2.0", id: rec.id ?? null, error: { code: -32000, message: "Upstream RPC unavailable" } }, 502);
    }
  };
}

const bun = (globalThis as { Bun?: { serve: (o: { port: number; fetch: (r: Request) => Promise<Response> }) => unknown } }).Bun;
if (bun && typeof process !== "undefined" && process.argv[1]?.endsWith("deposit-server.ts")) {
  const port = Number(process.env.PORT ?? 3000);
  bun.serve({ port, fetch: createDepositServerHandler({ rpcUpstream: process.env.SOLANA_RPC_URL ?? "" }) });
  console.log(`solflare-tg-pay RPC proxy on http://localhost:${port}`);
}
