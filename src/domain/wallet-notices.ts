/*
 * Money coming into the site's TrueMoney Wallet accounts, told by TrueMoney's webhook (server/payments/truemoney.ts),
 * and the rule for crediting it. Pure: no database, no clock.
 *
 * Members deposit by sending money from their own wallet, the one on the phone number they signed up with: no deposit
 * to make first, no slip. A transfer is credited by itself only when nothing about it is in doubt:
 *   - TrueMoney signed it with the secret key staff saved (the member site keeps an unsigned one for staff),
 *   - it went wallet to wallet (P2P), so its sender number is the sender's own wallet,
 *   - a member signed up with that number, and their account is in use and not on the blocklist,
 *   - staff have not switched automatic credit off for the account.
 * It is then made a deposit and credited at once, without a promotion (none was asked for: staff can give one late).
 * Anything else waits for staff with its reason, never guessed.
 */
import type { ReviewReason } from "./bank-notices";

/** The member who signed up with the sender's number. */
export type WalletMember = { id: number; active: boolean; blocked: boolean };

/** userId: the member the money most likely belongs to (the sender's number), offered to staff. */
export type WalletDecision = { action: "credit"; userId: number } | { action: "review"; reason: ReviewReason; userId: number | null };

/** Wallet to wallet: the only kind whose sender number is the sender's own wallet. */
export const P2P = "P2P";

/** The kinds TrueMoney names, as staff read them (other kinds are shown as TrueMoney wrote them). */
export const WALLET_TYPES = ["P2P", "MONEY_LINK", "DIRECT_TOPUP", "PROMPTPAY_IN"] as const;
export type WalletType = (typeof WALLET_TYPES)[number];
export const isWalletType = (v: unknown): v is WalletType => typeof v === "string" && (WALLET_TYPES as readonly string[]).includes(v);

export function decideWallet(n: { type: string | null; signed: boolean }, member: WalletMember | null, autoCredit: boolean): WalletDecision {
  const review = (reason: ReviewReason): WalletDecision => ({ action: "review", reason, userId: member?.id ?? null });
  if (!n.signed) return review("unsigned");
  if (n.type !== P2P) return review("wallet_type");
  if (!member) return review("unknown_phone");
  if (!member.active) return review("member_off");
  if (member.blocked) return review("blocked");
  if (!autoCredit) return review("auto_off");
  return { action: "credit", userId: member.id };
}
