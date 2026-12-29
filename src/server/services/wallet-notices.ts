import "server-only";
import { decideWallet, type WalletMember } from "@/domain/wallet-notices";
import { requestRef } from "@/domain/reference";
import { creditedText, staffText, walletReviewText } from "@/domain/telegram";
import { json, q, q1, run, tx } from "@/server/db";
import { audit } from "./audit";
import { settle } from "./bank-notices";
import { isBlocked } from "./blocklist";
import { approveDeposit } from "./finance";
import { queueTelegram } from "./telegram";

/**
 * Deposits by TrueMoney Wallet. The member site keeps each transfer TrueMoney's webhook tells of (app/api/truemoney) as a
 * bank notice with source "truemoney": the sender's number in from_account, their name as TrueMoney shows it in
 * from_name, TrueMoney's kind (P2P…) in from_bank, its time in bank_at, and reason "unsigned" while the account has no
 * secret key to check it with. This credits each to the member who signed up with that number, as a deposit made and
 * credited at once (domain/wallet-notices.ts decides when that is certain); anything else waits for staff on the
 * deposits list, who credit it to the member it belongs to or close it, and goes to Telegram. Duplicates are refused as
 * for LINE's: a transfer is one notice (TrueMoney's transaction id is its key), and a notice pays one deposit (the
 * links are unique both ways), settled in one transaction that locks the notice.
 */

type Actor = { id: number; ip: string | null; name: string };

export type WalletNoticeRow = {
  id: number;
  status: string;
  source: string;
  kind: string;
  reason: string | null;
  bank_account_id: number | null;
  amount: number | null;
  bank_at: number | null;
  received_at: number;
  from_name: string | null;
  from_account: string | null;
  from_bank: string | null;
};

type AccountRow = { id: number; bank_code: string; account_no: string; account_name: string; auto_credit?: number };

type MemberRow = { id: number; status: string; phone: string | null; name: string; bank_code: string | null; bank_account: string | null; bank_name: string | null };

const MEMBER = "SELECT id, status, phone, name, bank_code, bank_account, bank_name FROM users";

/** The member who signed up with this number (phones are unique); simulated accounts are never paid. */
const memberByPhone = (phone: string) => q1<MemberRow>(`${MEMBER} WHERE phone = ? AND role = 'member' AND is_simulated = 0`, phone);

const accountView = (a: AccountRow | undefined) => (a ? { bank: a.bank_code, hint: `··${a.account_no.slice(-4)}`, name: a.account_name } : null);

/**
 * Make the deposit the notice's money is and credit it, by the approval's own code (the credit guard's held credit, points,
 * the account's balance, the member told), then link the two. Inside the transaction that locked the notice.
 */
async function creditNotice(n: WalletNoticeRow, userId: number, account: AccountRow | undefined, now: number, staff: Actor | null, note: string | null) {
  const at = Number(n.received_at);
  const toBank = account ? json.str({ bank: account.bank_code, account: account.account_no, name: account.account_name }) : null;
  const depositId = (
    await run(
      "INSERT INTO deposits (user_id, amount, promotion_id, status, method, to_bank, bank_account_id, created_at, expires_at) VALUES (?, ?, NULL, 'pending', 'bank', ?, ?, ?, ?)",
      userId,
      Number(n.amount),
      toBank,
      n.bank_account_id,
      at,
      at,
    )
  ).lastId;
  const approved = await approveDeposit(depositId, staff?.id ?? null, now, staff?.ip ?? null, {});
  if (!approved.ok) throw new Error(`TrueMoney deposit ${depositId} could not be credited: ${approved.error}`);
  await settle(n.id, depositId, staff ? "staff" : "auto", now, staff ? { id: staff.id, note: note ?? "" } : undefined);
  return { depositId, ref: approved.ref, bonus: approved.bonus };
}

/** Match the TrueMoney notices waiting to be matched (oldest first). Returns how many were credited. */
export async function matchWalletNotices(now = Date.now()): Promise<number> {
  const waiting = await q<{ id: number }>("SELECT id FROM bank_notices WHERE status = 'new' AND source = 'truemoney' ORDER BY id LIMIT 50");
  let credited = 0;
  for (const { id } of waiting) {
    const ok = await matchOne(Number(id), now).catch((error: unknown) => {
      console.error(`[wallet-notices] notice ${id}:`, error instanceof Error ? error.message : error);
      return false;
    });
    if (ok) credited++;
  }
  return credited;
}

async function matchOne(noticeId: number, now: number): Promise<boolean> {
  return tx(async () => {
    const n = await q1<WalletNoticeRow>("SELECT * FROM bank_notices WHERE id = ? FOR UPDATE", noticeId);
    if (!n || n.status !== "new" || n.source !== "truemoney" || n.kind !== "incoming" || n.bank_account_id === null || n.amount === null) return false;
    // (All columns: auto_credit is not there before migration 29.)
    const account = await q1<AccountRow>("SELECT * FROM bank_accounts WHERE id = ?", n.bank_account_id);
    const row = n.from_account ? await memberByPhone(n.from_account) : undefined;
    const member: WalletMember | null = row
      ? {
          id: Number(row.id),
          active: row.status === "active",
          blocked: await isBlocked({ phone: row.phone, bankCode: row.bank_code, bankAccount: row.bank_account, name: row.name, bankName: row.bank_name }),
        }
      : null;
    const decision = decideWallet({ type: n.from_bank, signed: n.reason !== "unsigned" }, member, Number(account?.auto_credit ?? 1) === 1);
    const amount = Number(n.amount);
    const bankAt = n.bank_at === null ? null : Number(n.bank_at);

    if (decision.action === "credit" && row) {
      const done = await creditNotice(n, decision.userId, account, now, null, null);
      await queueTelegram(
        "matched",
        `credit:${n.id}`,
        creditedText({
          ref: done.ref,
          amount,
          bonus: done.bonus,
          phone: row.phone,
          member: row.name ?? "",
          account: accountView(account) ?? { bank: "truemoney", hint: "", name: "" },
          bankAt,
          creditedAt: now,
          late: false,
        }),
        now,
      );
      return true;
    }

    const reason = decision.action === "review" ? decision.reason : "unknown_phone";
    await run("UPDATE bank_notices SET status = 'review', reason = ? WHERE id = ? AND status = 'new'", reason, n.id);
    await queueTelegram(
      "alerts",
      `review:${n.id}`,
      walletReviewText({
        reason,
        amount,
        account: accountView(account),
        at: bankAt,
        type: n.from_bank,
        from: { name: n.from_name, phone: n.from_account },
        member: row ? { phone: row.phone, name: row.name ?? "" } : null,
      }),
      now,
    );
    return false;
  });
}

export type WalletNoticeError = "notFound" | "handled" | "notIncoming" | "reason" | "member";

/**
 * The member staff chose (by id) or typed (their phone number, or their username), or null: one member account, never a
 * simulated one. A ten-digit number (66 in front read as 0) is a phone.
 */
export async function findWalletMember(target: { userId: number } | { who: string }): Promise<MemberRow | null> {
  if ("userId" in target) {
    if (!Number.isSafeInteger(target.userId) || target.userId <= 0) return null;
    return (await q1<MemberRow>(`${MEMBER} WHERE id = ? AND role = 'member' AND is_simulated = 0`, target.userId)) ?? null;
  }
  const text = String(target.who ?? "").trim();
  if (!text || text.length > 40) return null;
  const digits = text.replace(/[\s-]/g, "");
  const phone = /^0\d{9}$/.test(digits) ? digits : /^\+?66\d{9}$/.test(digits) ? `0${digits.slice(-9)}` : null;
  if (phone) return (await memberByPhone(phone)) ?? null;
  return (await q1<MemberRow>(`${MEMBER} WHERE username = ? AND role = 'member' AND is_simulated = 0`, text)) ?? null;
}

/**
 * Staff credit money into a TrueMoney account that waits for review to the member it belongs to (checked in the TrueMoney
 * app): a deposit of what came in is made and credited, linked to the notice, with staff's reason in the audit log and
 * on Telegram. `target`: the member offered (the sender number's owner), or the phone number or username staff typed.
 */
export async function creditWalletNotice(
  noticeId: number,
  target: { userId: number } | { who: string },
  reason: string,
  actor: Actor,
  now = Date.now(),
): Promise<{ ok: true; ref: string; amount: number; phone: string | null; name: string } | { ok: false; error: WalletNoticeError | string }> {
  const why = String(reason ?? "").trim();
  if (why.length < 3) return { ok: false, error: "reason" };
  return tx(async () => {
    const n = await q1<WalletNoticeRow>("SELECT * FROM bank_notices WHERE id = ? FOR UPDATE", noticeId);
    if (!n || n.source !== "truemoney") return { ok: false as const, error: "notFound" as const };
    if (n.status !== "review") return { ok: false as const, error: "handled" as const };
    if (n.kind !== "incoming" || n.amount === null || n.bank_account_id === null) return { ok: false as const, error: "notIncoming" as const };
    const member = await findWalletMember(target);
    if (!member) return { ok: false as const, error: "member" as const };
    const account = await q1<AccountRow>("SELECT * FROM bank_accounts WHERE id = ?", n.bank_account_id);
    const done = await creditNotice(n, Number(member.id), account, now, actor, why);
    const amount = Number(n.amount);
    await audit(
      actor.id,
      "walletnotice.credit",
      `notice:${n.id}`,
      { deposit: done.depositId, user: Number(member.id), amount, sender: n.from_account, type: n.from_bank, reason: why },
      now,
      actor.ip,
    );
    await queueTelegram(
      "matched",
      `staff-credit:${n.id}`,
      staffText({ action: "credit", staff: actor.name, amount, deposit: requestRef("DP", done.depositId, done.ref), reason: why, phone: member.phone }),
      now,
    );
    return { ok: true as const, ref: done.ref, amount, phone: member.phone, name: member.name };
  });
}
