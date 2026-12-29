/*
 * Messages to the staff's Telegram chats (Bot API, HTML) about deposits matched from bank notifications,
 * and money staff should look at. Thai, like the staff. Pure: the sending lives in server/services/telegram.ts.
 */
import { formatBaht } from "@/core/rules/money";
import { formatClock, formatThaiDate } from "@/core/rules/time";
import type { ReviewReason } from "./bank-notices";
import { maskPhone } from "./banks";

export const isBotToken = (v: unknown): v is string => typeof v === "string" && /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(v);
export const isChatId = (v: unknown): v is string => typeof v === "string" && (/^-?\d{5,20}$/.test(v) || /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(v));

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const e = escapeHtml;
const money = (satang: number) => `฿${formatBaht(satang)}`;
/** A deposit's number, tap to copy in Telegram. */
const ref = (number: string) => `<code>${e(number)}</code>`;
const when = (ms: number) => `${formatThaiDate(ms)} ${formatClock(ms)}`;
const bankLabel = (code: string) => (code === "truemoney" ? "TrueMoney" : code.toUpperCase());
const account = (a: { bank: string; hint: string; name: string }) => `${bankLabel(a.bank)} ${e(a.hint)}${a.name ? ` (${e(a.name)})` : ""}`;

export function creditedText(d: {
  /** the deposit's number */
  ref: string;
  amount: number;
  bonus: number;
  phone: string | null;
  member: string;
  account: { bank: string; hint: string; name: string };
  /** the bank's time of the transfer */
  bankAt: number | null;
  creditedAt: number;
  late: boolean;
}): string {
  return [
    `✅ <b>ฝากเงินเข้าอัตโนมัติ</b> ${ref(d.ref)}`,
    `ยอด <b>${money(d.amount)}</b>${d.bonus > 0 ? ` + โบนัส ${money(d.bonus)}` : ""}`,
    `สมาชิก ${e(maskPhone(d.phone))}${d.member ? ` ${e(d.member)}` : ""}`,
    `เข้าบัญชี ${account(d.account)}`,
    `${d.bankAt !== null ? `เวลาโอน ${when(d.bankAt)} · ` : ""}เครดิตเข้า ${formatClock(d.creditedAt)}`,
    ...(d.late ? ["โอนหลังรายการหมดเวลา ระบบจับคู่ให้เพราะยอดนี้ยังไม่มีรายการอื่นใช้"] : []),
  ].join("\n");
}

/** A notice that matched a deposit staff had already credited from its slip: nothing more was credited. */
export function linkedText(d: { ref: string; amount: number; account: { bank: string; hint: string; name: string } }): string {
  return [
    `🔗 <b>เงินเข้าตรงกับรายการที่อนุมัติแล้ว</b> ${ref(d.ref)}`,
    `ยอด ${money(d.amount)} เข้าบัญชี ${account(d.account)}`,
    "เจ้าหน้าที่อนุมัติจากสลิปก่อนแจ้งเตือนมาถึง ระบบผูกไว้ให้ ไม่เติมเครดิตซ้ำ",
  ].join("\n");
}

export const REVIEW_REASONS: Record<ReviewReason, string> = {
  unreadable: "อ่านแจ้งเตือนเงินเข้าได้ไม่ครบ",
  unknown_account: "เลขบัญชีในแจ้งเตือนไม่ตรงกับบัญชีรับเงินที่ตั้งไว้",
  ambiguous_account: "เลขบัญชีในแจ้งเตือนตรงกับบัญชีรับเงินมากกว่าหนึ่งบัญชี",
  no_deposit: "ไม่มีรายการฝากที่ตรงกับยอดนี้",
  round_amount: "โอนยอดเต็มโดยไม่มีทศนิยม",
  amount_mismatch: "ยอดโอนไม่ตรงกับรายการฝาก",
  double_payment: "โอนซ้ำ รายการฝากนี้ได้รับเงินแล้ว",
  late_payment: "โอนหลังรายการฝากหมดเวลา ถูกยกเลิก หรือถูกปฏิเสธ",
  before_deposit: "เงินเข้าก่อนสร้างรายการฝาก",
  ambiguous: "มีรายการฝากยอดเดียวกันมากกว่าหนึ่งรายการ",
  sender_mismatch: "บัญชีผู้โอนไม่ตรงกับบัญชีที่สมาชิกผูกไว้",
  auto_off: "ปิดเติมอัตโนมัติอยู่ รอพนักงานตรวจ",
  unsigned: "ยังไม่ได้ใส่ Secret key ของ TrueMoney ระบบจึงยืนยันไม่ได้ว่ามาจาก TrueMoney ตรวจในแอปก่อนเติม",
  wallet_type: "ไม่ใช่การโอนจากวอลเล็ทถึงวอลเล็ท เบอร์ผู้โอนอาจไม่ใช่วอลเล็ทของสมาชิก",
  unknown_phone: "ไม่พบสมาชิกที่สมัครด้วยเบอร์ผู้โอน",
  member_off: "บัญชีสมาชิกเจ้าของเบอร์นี้ปิดใช้งานอยู่",
  blocked: "สมาชิกเจ้าของเบอร์นี้อยู่ในรายการบล็อก",
};

export function reviewText(d: {
  reason: ReviewReason;
  amount: number | null;
  account: { bank: string; hint: string; name: string } | null;
  bankAt: number | null;
  from: { name: string; account: string; bank: string } | null;
  suggested: { ref: string; amount: number; phone: string | null } | null;
}): string {
  return [
    `⚠️ <b>เงินเข้ารอตรวจ</b>: ${REVIEW_REASONS[d.reason]}`,
    `${d.amount !== null ? `ยอด <b>${money(d.amount)}</b>` : "ยอด -"}${d.account ? ` เข้าบัญชี ${account(d.account)}` : ""}${d.bankAt !== null ? ` · เวลาโอน ${when(d.bankAt)}` : ""}`,
    ...(d.from ? [`จาก ${e([d.from.name, d.from.account, d.from.bank].filter(Boolean).join(" "))}`] : []),
    ...(d.suggested ? [`รายการที่น่าจะเป็น ${ref(d.suggested.ref)} ${money(d.suggested.amount)} สมาชิก ${e(maskPhone(d.suggested.phone))}`] : []),
    "ตรวจและผูกกับรายการฝากได้ที่หลังบ้าน › เงินเข้าจาก LINE",
  ].join("\n");
}

export function staffText(d: {
  action: "link" | "dismiss" | "credit";
  staff: string;
  amount: number | null;
  deposit: string | null;
  reason: string;
  /** "credit": the member staff credited money into a TrueMoney account to (their phone) */
  phone?: string | null;
}): string {
  const amount = d.amount !== null ? money(d.amount) : "-";
  const deposit = d.deposit !== null ? ref(d.deposit) : "-";
  return [
    d.action === "link"
      ? `🧾 <b>${e(d.staff)}</b> ผูกเงินเข้า ${amount} กับรายการ ${deposit}`
      : d.action === "credit"
        ? `🧾 <b>${e(d.staff)}</b> เติมเงินเข้า TrueMoney ${amount} ให้สมาชิก ${e(maskPhone(d.phone ?? null))} รายการ ${deposit}`
        : `🗂 <b>${e(d.staff)}</b> ปิดเงินเข้า ${amount} โดยไม่ผูกกับรายการฝาก`,
    `เหตุผล: ${e(d.reason)}`,
  ].join("\n");
}

/**
 * Money into a TrueMoney account waiting for staff (domain/wallet-notices.ts): why, the sender (their number masked) and
 * the member who signed up with it, when there is one.
 */
export function walletReviewText(d: {
  reason: ReviewReason;
  amount: number;
  account: { bank: string; hint: string; name: string } | null;
  at: number | null;
  /** TrueMoney's kind (P2P, PROMPTPAY_IN…) */
  type: string | null;
  from: { name: string | null; phone: string | null };
  member: { phone: string | null; name: string } | null;
}): string {
  const sender = [d.from.name, d.from.phone ? maskPhone(d.from.phone) : null].filter(Boolean).join(" ");
  return [
    `⚠️ <b>เงินเข้า TrueMoney รอตรวจ</b>: ${REVIEW_REASONS[d.reason]}`,
    `ยอด <b>${money(d.amount)}</b>${d.account ? ` เข้า ${account(d.account)}` : ""}${d.at !== null ? ` · เวลาโอน ${when(d.at)}` : ""}`,
    `จาก ${e(sender || "-")}${d.type ? ` (${e(d.type)})` : ""}`,
    ...(d.member ? [`สมาชิกเจ้าของเบอร์ ${e(maskPhone(d.member.phone))}${d.member.name ? ` ${e(d.member.name)}` : ""}`] : []),
    "ตรวจในแอป TrueMoney แล้วเติมให้สมาชิกได้ที่หลังบ้าน › รายการฝาก",
  ].join("\n");
}

/** An agent of Pussy888 or 918Kiss below the line staff set: members' moves in come out of its credit. */
export function agentLowText(d: { game: string; balance: number; credits: string; line: number }): string {
  return [
    `🪫 <b>เครดิตเอเย่นต์ ${e(d.game)} เหลือน้อย</b>`,
    `เหลือ <b>${money(d.balance)}</b> (${e(d.credits)} เครดิต) ต่ำกว่าที่ตั้งไว้ ${money(d.line)}`,
    `เติมเครดิตที่หลังบ้านของ ${e(d.game)} ก่อนสมาชิกโยกเงินเข้าเกมส์ไม่ได้`,
  ].join("\n");
}

/** The AMB agent's credit (baht) below the line staff set: when it runs out, members can't play AMB's games. */
export function ambLowText(d: { balance: number; line: number }): string {
  return [
    "🪫 <b>เครดิต AMB เหลือน้อย</b>",
    `เหลือ <b>${money(d.balance)}</b> ต่ำกว่าที่ตั้งไว้ ${money(d.line)}`,
    "เติมเครดิตที่หลังบ้านของ AMB ก่อนหมด เมื่อเครดิตหมด สมาชิกจะเล่นเกมส์ของ AMB ไม่ได้",
  ].join("\n");
}

/** A move of money to or from Pussy888 or 918Kiss that the game has not confirmed. */
export function transferStuckText(d: { game: string; orderId: string; amount: number; phone: string | null; at: number }): string {
  return [
    `⏳ <b>โยกเงิน ${e(d.game)} รอผลจากเกมส์</b> ${ref(d.orderId)}`,
    `${d.amount > 0 ? "เข้าเกมส์" : "ออกจากเกมส์"} <b>${money(Math.abs(d.amount))}</b> สมาชิก ${e(maskPhone(d.phone))} · เมื่อ ${when(d.at)}`,
    "ค้นเลขรายการในหลังบ้านของเกมส์ แล้วกดผลที่หลังบ้าน › ค่ายเกมส์ › Pussy888 / 918Kiss",
  ].join("\n");
}

/** Waits between tries of one message: 5 s, doubling, at most ten minutes. */
export function retryDelay(attempts: number): number {
  return Math.min(10 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1));
}

/** A message that failed this many times stays failed (shown on the Telegram page). */
export const GIVE_UP_AFTER = 20;
