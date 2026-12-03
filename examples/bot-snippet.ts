import { buildDepositUrl, buildSolflareUniversalLink, solanaCopyAddressButton, solflareDepositButton, solflareDepositRow } from "solflare-tg-pay";

export function buildDepositKeyboard(args: Readonly<{
  baseUrl?: string; recipientAddress: string; squadName: string; botUsername: string; squadCode: string;
}>) {
  const base = { baseUrl: args.baseUrl ?? "https://squads.fun/deposit", to: args.recipientAddress, label: args.squadName, returnUrl: `https://t.me/${args.botUsername}?start=dep_${args.squadCode}` };
  return {
    inline_keyboard: [
      solflareDepositRow({ ...base, amountSol: 0.25 }),
      [solflareDepositButton({ ...base, text: "⚡ Fund Wallet (Solflare)", style: "primary" }), solanaCopyAddressButton({ to: args.recipientAddress })],
    ],
    mobileUniversalLink: buildSolflareUniversalLink({ depositUrl: buildDepositUrl(base) }),
  };
}
