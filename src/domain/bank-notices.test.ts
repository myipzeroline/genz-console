import { describe, expect, test } from "vitest";
import {
  accountMatches,
  bindingProblem,
  decideMatch,
  noticeFingerprint,
  parseNotice,
  senderBankCode,
  senderMatches,
  type DepositCandidate,
} from "./bank-notices";

// The two samples staff sent (12 Dec 2026), as the chat shows them.
const SCB = `รายการเงินเข้า
+20.00 บาท
จากบัญชี นาย เสกสรร ให X-5876
กสิกรไทย
เข้าบัญชี X-9909
วันที่/เวลา 01/12/2026 13:42
ยอดเงินที่ใช้ได้ 4,777.38 บาท`;

const KBANK = `รายการเงินเข้า
12 ธ.ค. 69 11:03 น.
เข้าบัญชี xxx-x-x4587-x
จำนวนเงิน 10.00 บาท
ยอดเงินคงเหลือ 1,149.82 บาท`;

// Krungsri Simple's cards from the owner's screenshot (27 Dec 2026), laid out as the card reads them.
const BAY = `รายการเงินเข้า
23 ก.ย. 2569 15:14
จำนวนเงิน
6,000.00 บาท
ประเภท เงินโอน
เข้าบัญชี XXX-1-55377-X
ยอดเงินในบัญชี 14,122.15 บาท`;

const BAY_FEE = `รายการเงินออก
22 ก.ย. 2569 06:30
จำนวนเงิน
-9.00 บาท
ประเภท ค่าธรรมเนียม
จากบัญชี XXX-1-55377-X
ยอดเงินในบัญชี 8,122.15 บาท`;

// GSB NOW's card as LINE delivers it (laid out as the first one AungMin received, 29 Dec 2026; the figures from the owner's
// screenshot): money in from a KBank account (ten digits starting 07, shown padded to twelve). Its title is a picture,
// so the card's words don't say money in; the line LINE shows in notifications does.
const GSB = `จากบัญชี KBNK 0007XXXX7982
เข้าบัญชี GSBA 0204XXXX4202
วันที่ / เวลา 12 ธ.ค. 2569 08:12 น.
จำนวนเงิน 1,000.00 บาท
จำนวนเงินคงเหลือ 1,000.00 บาท`;
const GSB_ALT = "เงินเข้า: มีการฝาก/โอนเงิน 1,000.00 บาท จากบัญชี KBNK 0007XXXX7982 เข้าบัญชี GSBA 0204XXXX4202 วันที่ 12 ธ.ค. 2569 เวลา 08:12 น. คงเหลือ 1,000.00 บาท";

/** Bangkok wall-clock time as epoch ms. */
const bkk = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h, mi) - 7 * 3_600_000;

describe("reading SCB notifications", () => {
  test("reads the sample: amount, our account, the sender, the bank's time and the balance", () => {
    expect(parseNotice("scb", SCB)).toEqual({
      kind: "incoming",
      amount: 20_00,
      accountHint: "X-9909",
      at: bkk(2026, 12, 1, 13, 42),
      balance: 4_777_38,
      from: { name: "นาย เสกสรร ให", account: "X-5876", bank: "กสิกรไทย" },
    });
  });

  test("reads the same words laid out on one line or split differently (cards)", () => {
    const flat = SCB.replace(/\n/g, " ");
    const split = SCB.replace("+20.00 บาท", "+20.00\nบาท").replace("วันที่/เวลา ", "วันที่/เวลา\n");
    expect(parseNotice("scb", flat)).toEqual(parseNotice("scb", SCB));
    expect(parseNotice("scb", split)).toEqual(parseNotice("scb", SCB));
  });

  test("a Buddhist-era year reads the same", () => {
    const r = parseNotice("scb", SCB.replace("01/12/2026", "01/12/2569"));
    expect(r.kind === "incoming" && r.at).toBe(bkk(2026, 12, 1, 13, 42));
  });

  test("money going out, news and broken notices are told apart", () => {
    expect(parseNotice("scb", SCB.replace("รายการเงินเข้า", "รายการเงินออก"))).toEqual({ kind: "outgoing" });
    expect(parseNotice("scb", "SCB EASY โปรโมชั่นพิเศษ รับเงินคืน 10%")).toEqual({ kind: "other" });
    expect(parseNotice("scb", "รายการเงินเข้า เข้าบัญชี X-9909")).toEqual({ kind: "unreadable" });
    expect(parseNotice("scb", "รายการเงินเข้า +20.00 บาท")).toEqual({ kind: "unreadable" });
  });

  test("a sender it cannot read is kept as written, without an account or bank", () => {
    const r = parseNotice("scb", SCB.replace("จากบัญชี นาย เสกสรร ให X-5876\nกสิกรไทย", "จากบัญชี พร้อมเพย์ วอลเล็ต"));
    expect(r.kind === "incoming" && r.from).toEqual({ name: "พร้อมเพย์ วอลเล็ต", account: "", bank: "" });
  });
});

describe("reading KBank notifications", () => {
  test("reads the sample: Thai month, Buddhist two-digit year, masked account", () => {
    expect(parseNotice("kbank", KBANK)).toEqual({
      kind: "incoming",
      amount: 10_00,
      accountHint: "xxx-x-x4587-x",
      at: bkk(2026, 12, 12, 11, 3),
      balance: 1_149_82,
      from: null,
    });
  });

  test("reads it on one line, and refuses money going out", () => {
    expect(parseNotice("kbank", KBANK.replace(/\n/g, " "))).toEqual(parseNotice("kbank", KBANK));
    expect(parseNotice("kbank", KBANK.replace("รายการเงินเข้า", "รายการเงินออก"))).toEqual({ kind: "outgoing" });
    expect(parseNotice("kbank", "รายการเงินเข้า 12 ธ.ค. 69 11:03 น. จำนวนเงิน 10.00 บาท")).toEqual({ kind: "unreadable" });
  });

  test("large amounts with thousands separators", () => {
    const r = parseNotice("kbank", KBANK.replace("10.00", "45,000.30"));
    expect(r.kind === "incoming" && r.amount).toBe(45_000_30);
  });
});

describe("reading Krungsri Simple notifications", () => {
  test("reads the sample: the amount, our account, the bank's time (Buddhist four-digit year) and the balance", () => {
    expect(parseNotice("bay", BAY)).toEqual({
      kind: "incoming",
      amount: 6_000_00,
      accountHint: "XXX-1-55377-X",
      at: bkk(2026, 9, 23, 15, 14),
      balance: 14_122_15,
      from: null,
    });
  });

  test("reads it on one line, with the amount and baht glued together (a styled text), or with a plus", () => {
    expect(parseNotice("bay", BAY.replace(/\n/g, " "))).toEqual(parseNotice("bay", BAY));
    expect(parseNotice("bay", BAY.replace("6,000.00 บาท", "6,000.00บาท"))).toEqual(parseNotice("bay", BAY));
    expect(parseNotice("bay", BAY.replace("6,000.00 บาท", "+6,000.00 บาท"))).toEqual(parseNotice("bay", BAY));
  });

  test("money going out (a transfer or a fee) is told apart and never read as money in", () => {
    expect(parseNotice("bay", BAY_FEE)).toEqual({ kind: "outgoing" });
    const out = BAY.replace("รายการเงินเข้า", "รายการเงินออก").replace("6,000.00", "-8,180.00").replace("เข้าบัญชี", "จากบัญชี");
    expect(parseNotice("bay", out)).toEqual({ kind: "outgoing" });
    expect(parseNotice("bay", "Krungsri Simple ขอแนะนำบริการใหม่")).toEqual({ kind: "other" });
  });

  test("a card without the amount or our account, or with a minus, is for staff, never guessed", () => {
    expect(parseNotice("bay", BAY.replace("เข้าบัญชี XXX-1-55377-X", ""))).toEqual({ kind: "unreadable" });
    expect(parseNotice("bay", BAY.replace("จำนวนเงิน\n6,000.00 บาท", ""))).toEqual({ kind: "unreadable" });
    expect(parseNotice("bay", BAY.replace("6,000.00", "-6,000.00"))).toEqual({ kind: "unreadable" });
  });

  test("the balance is never taken for the amount", () => {
    const r = parseNotice("bay", BAY.replace("จำนวนเงิน\n6,000.00 บาท\n", "").replace("ประเภท เงินโอน", "ประเภท เงินโอน\nจำนวนเงิน 6,000.00 บาท"));
    expect(r.kind === "incoming" && [r.amount, r.balance]).toEqual([6_000_00, 14_122_15]);
  });

  test("one transaction gives one fingerprint", () => {
    const r = parseNotice("bay", BAY);
    expect(r.kind === "incoming" && noticeFingerprint("bay", r)).toBe(`bay:xxx155377x:600000:1412215:${Math.floor(bkk(2026, 9, 23, 15, 14) / 60_000)}`);
  });
});

describe("reading GSB NOW notifications", () => {
  test("reads the card: the amount, our account after its bank's code, the bank's time, the balance and the sender", () => {
    expect(parseNotice("gsb", GSB, GSB_ALT)).toEqual({
      kind: "incoming",
      amount: 1_000_00,
      accountHint: "0204XXXX4202",
      at: bkk(2026, 12, 12, 8, 12),
      balance: 1_000_00,
      from: { name: "", account: "0007XXXX7982", bank: "KBNK" },
    });
  });

  test("money in or out comes from the notification line, its title being a picture; the card's own words come first", () => {
    expect(parseNotice("gsb", GSB)).toEqual({ kind: "other" });
    expect(parseNotice("gsb", GSB.replace(/\n/g, " "), GSB_ALT)).toEqual(parseNotice("gsb", GSB, GSB_ALT));
    expect(parseNotice("gsb", `รายการ\nเงินเข้า\n${GSB}`)).toEqual(parseNotice("gsb", GSB, GSB_ALT));
    expect(parseNotice("gsb", `รายการ\nเงินออก\n${GSB}`, GSB_ALT)).toEqual({ kind: "outgoing" });
  });

  test("money going out is never read as money in; news is not money", () => {
    const out = "จากบัญชี GSBA 0204XXXX4202\nวันที่ / เวลา 12 ธ.ค. 2569 22:16 น.\nจำนวนเงิน 500.00 บาท\nจำนวนเงินคงเหลือ 500.00 บาท";
    expect(parseNotice("gsb", out, "เงินออก: มีการถอน/โอนเงิน 500.00 บาท จากบัญชี GSBA 0204XXXX4202")).toEqual({ kind: "outgoing" });
    expect(parseNotice("gsb", "แซงก่อนใคร ลดหย่อนภาษี ให้ทัน ก่อนสิ้นปี", "แซงก่อนใคร ลดหย่อนภาษีให้ทันก่อนสิ้นปี")).toEqual({ kind: "other" });
    // only a line that starts with it decides
    expect(parseNotice("gsb", GSB, "โปรโมชั่น: รับเงินเข้าบัญชีทันที")).toEqual({ kind: "other" });
  });

  test("a card without the amount or our account is for staff; the balance is never taken for the amount", () => {
    expect(parseNotice("gsb", GSB.replace("เข้าบัญชี GSBA 0204XXXX4202\n", ""), GSB_ALT)).toEqual({ kind: "unreadable" });
    expect(parseNotice("gsb", GSB.replace("จำนวนเงิน 1,000.00 บาท\n", ""), GSB_ALT)).toEqual({ kind: "unreadable" });
  });

  test("a sender it cannot read is kept as written; a card naming none has none", () => {
    const r = parseNotice("gsb", GSB.replace("KBNK 0007XXXX7982", "พร้อมเพย์"), GSB_ALT);
    expect(r.kind === "incoming" && r.from).toEqual({ name: "พร้อมเพย์", account: "", bank: "" });
    const none = parseNotice("gsb", GSB.replace("จากบัญชี KBNK 0007XXXX7982\n", ""), GSB_ALT);
    expect(none.kind === "incoming" && none.from).toBeNull();
  });

  test("one transaction gives one fingerprint", () => {
    const r = parseNotice("gsb", GSB, GSB_ALT);
    expect(r.kind === "incoming" && noticeFingerprint("gsb", r)).toBe(`gsb:0204xxxx4202:100000:100000:${Math.floor(bkk(2026, 12, 12, 8, 12) / 60_000)}`);
  });
});

describe("which of our accounts a notice is about", () => {
  test("SCB shows the last four digits", () => {
    expect(accountMatches("1234569909", "X-9909")).toBe(true);
    expect(accountMatches("123-4-56990-9", "X-9909")).toBe(true); // dashes do not matter
    expect(accountMatches("1234569099", "X-9909")).toBe(false);
    expect(accountMatches("1234569908", "X-9909")).toBe(false);
  });

  test("KBank shows digits in place: xxx-x-x4587-x", () => {
    expect(accountMatches("1234345875", "xxx-x-x4587-x")).toBe(true);
    expect(accountMatches("123-4-34587-5", "xxx-x-x4587-x")).toBe(true);
    expect(accountMatches("1234345885", "xxx-x-x4587-x")).toBe(false);
    expect(accountMatches("12345875", "xxx-x-x4587-x")).toBe(false);
  });

  test("Krungsri shows the middle digits in place: XXX-1-55377-X", () => {
    expect(accountMatches("1231553779", "XXX-1-55377-X")).toBe(true);
    expect(accountMatches("123-1-55377-9", "XXX-1-55377-X")).toBe(true);
    expect(accountMatches("1239553779", "XXX-1-55377-X")).toBe(false);
    expect(accountMatches("123155377", "XXX-1-55377-X")).toBe(false);
  });

  test("GSB shows the first and last four digits of twelve: its own account as it is, a ten-digit one padded with zeros", () => {
    expect(accountMatches("020412344202", "0204XXXX4202")).toBe(true);
    expect(accountMatches("0204-1234-4202", "0204XXXX4202")).toBe(true);
    expect(accountMatches("020512344202", "0204XXXX4202")).toBe(false);
    // KBank's 071-2-34798-2 is 0007XXXX7982
    expect(accountMatches("0712347982", "0007XXXX7982")).toBe(true);
    expect(accountMatches("071-2-34798-2", "0007XXXX7982")).toBe(true);
    expect(accountMatches("0812347982", "0007XXXX7982")).toBe(false);
    expect(accountMatches("0712347983", "0007XXXX7982")).toBe(false);
    // only zeros pad: a shorter number is not the end of the shown one
    expect(accountMatches("12347982", "0007XXXX7982")).toBe(false);
  });

  test("too few digits never decide", () => {
    expect(accountMatches("1234569909", "X-909")).toBe(false);
    expect(accountMatches("1234569909", "")).toBe(false);
  });
});

describe("one bank transaction is counted once", () => {
  test("the same transaction gives the same fingerprint, whichever message carried it", () => {
    const a = parseNotice("scb", SCB);
    const b = parseNotice("scb", SCB.replace(/\n/g, "  "));
    if (a.kind !== "incoming" || b.kind !== "incoming") throw new Error("unread");
    expect(noticeFingerprint("scb", a)).toBe(noticeFingerprint("scb", b));
    expect(noticeFingerprint("scb", a)).toBe(`scb:x9909:2000:477738:${Math.floor(bkk(2026, 12, 1, 13, 42) / 60_000)}`);
  });

  test("another amount, balance, minute or account is another transaction; without balance or time there is none", () => {
    const base = { kind: "incoming" as const, amount: 20_00, accountHint: "X-9909", at: 1_000_000_000_000, balance: 100_00, from: null };
    const f = noticeFingerprint("scb", base);
    expect(noticeFingerprint("scb", { ...base, amount: 20_10 })).not.toBe(f);
    expect(noticeFingerprint("scb", { ...base, balance: 100_10 })).not.toBe(f);
    expect(noticeFingerprint("scb", { ...base, at: base.at + 60_000 })).not.toBe(f);
    expect(noticeFingerprint("scb", { ...base, accountHint: "X-9908" })).not.toBe(f);
    expect(noticeFingerprint("scb", { ...base, balance: null })).toBeNull();
    expect(noticeFingerprint("scb", { ...base, at: null })).toBeNull();
  });
});

describe("who sent the money (SCB and GSB name the sender)", () => {
  test("knows the banks by the names SCB writes, and by GSB NOW's codes seen so far", () => {
    expect(senderBankCode("กสิกรไทย")).toBe("kbank");
    expect(senderBankCode("ธนาคารไทยพาณิชย์")).toBe("scb");
    expect(senderBankCode("กรุงไทย")).toBe("ktb");
    expect(senderBankCode("กรุงเทพ")).toBe("bbl");
    expect(senderBankCode("กรุงศรีอยุธยา")).toBe("bay");
    expect(senderBankCode("ทหารไทยธนชาต")).toBe("ttb");
    expect(senderBankCode("ออมสิน")).toBe("gsb");
    expect(senderBankCode("KBNK")).toBe("kbank");
    expect(senderBankCode("GSBA")).toBe("gsb");
    expect(senderBankCode("พร้อมเพย์")).toBeNull();
  });

  test("GSB's sender: the first and last digits it shows, and the bank when its code is known", () => {
    const from = { name: "", account: "0007XXXX7982", bank: "KBNK" };
    expect(senderMatches(from, { bankCode: "kbank", bankAccount: "071-2-34798-2" })).toBe(true);
    expect(senderMatches(from, { bankCode: "kbank", bankAccount: "0812347982" })).toBe(false); // starts 08, not 07
    expect(senderMatches(from, { bankCode: "scb", bankAccount: "0712347982" })).toBe(false); // KBNK is KBank
    expect(senderMatches({ name: "", account: "0201XXXX5555", bank: "GSBA" }, { bankCode: "gsb", bankAccount: "020199995555" })).toBe(true);
    // a code not seen yet leaves the digits to decide; a bank name SCB writes is always known
    expect(senderMatches({ ...from, bank: "ABCD" }, { bankCode: "bbl", bankAccount: "0712347982" })).toBe(true);
    expect(senderMatches({ ...from, bank: "ABCD" }, { bankCode: "bbl", bankAccount: "0712347983" })).toBe(false);
    expect(senderMatches({ name: "นาย ก", account: "X-7982", bank: "ธนาคารอื่น" }, { bankCode: "bbl", bankAccount: "0712347982" })).toBe(false);
  });

  test("the sender must be the member's linked account: same bank, same last four digits", () => {
    const from = { name: "นาย เสกสรร ให", account: "X-5876", bank: "กสิกรไทย" };
    expect(senderMatches(from, { bankCode: "kbank", bankAccount: "0123455876" })).toBe(true);
    expect(senderMatches(from, { bankCode: "scb", bankAccount: "0123455876" })).toBe(false);
    expect(senderMatches(from, { bankCode: "kbank", bankAccount: "0123455877" })).toBe(false);
    expect(senderMatches(from, { bankCode: null, bankAccount: null })).toBe(false);
    expect(senderMatches({ name: "พร้อมเพย์", account: "", bank: "" }, { bankCode: "kbank", bankAccount: "0123455876" })).toBe(false);
    // KBank says nothing about the sender: nothing to compare
    expect(senderMatches(null, { bankCode: "kbank", bankAccount: "0123455876" })).toBeNull();
  });
});

describe("matching a notice to a deposit", () => {
  const T = 1_800_000_000_000;
  const MIN = 60_000;
  const dep = (over: Partial<DepositCandidate>): DepositCandidate => ({
    id: 1,
    amount: 500_30,
    status: "awaiting",
    createdAt: T - 5 * MIN,
    expiresAt: T + 10 * MIN,
    slot: true,
    noticeId: null,
    ...over,
  });
  const at = (ms: number) => ({ amount: 500_30, at: ms });

  test("one open deposit with the exact amount, paid in its time: credit it", () => {
    expect(decideMatch(at(T), [dep({})])).toEqual({ action: "credit", depositId: 1, late: false });
    expect(decideMatch(at(T), [dep({ status: "pending" })])).toEqual({ action: "credit", depositId: 1, late: false });
    // the notification may come a few minutes after the deadline
    expect(decideMatch(at(T + 14 * MIN), [dep({})])).toEqual({ action: "credit", depositId: 1, late: false });
  });

  test("two open deposits with the same amount: nobody is guessed", () => {
    expect(decideMatch(at(T), [dep({ id: 1 }), dep({ id: 2 })])).toEqual({ action: "review", reason: "ambiguous", depositId: 1 });
  });

  test("already credited by staff from the slip: linked, never credited again", () => {
    expect(decideMatch(at(T), [dep({ status: "approved" })])).toEqual({ action: "link", depositId: 1 });
  });

  test("a second payment for a deposit that already has its money: double payment", () => {
    expect(decideMatch(at(T), [dep({ status: "approved", noticeId: 9 })])).toEqual({ action: "review", reason: "double_payment", depositId: 1 });
  });

  test("paid up to 30 minutes after the deposit expired, amount still held: credit it late", () => {
    const expired = dep({ status: "expired", expiresAt: T - 20 * MIN, createdAt: T - 35 * MIN });
    expect(decideMatch(at(T), [expired])).toEqual({ action: "credit", depositId: 1, late: true });
    expect(decideMatch(at(T + 11 * MIN), [expired])).toEqual({ action: "review", reason: "late_payment", depositId: 1 });
  });

  test("late, but the amount was already handed to someone else meanwhile: review", () => {
    const old = dep({ id: 1, status: "expired", expiresAt: T - 20 * MIN, createdAt: T - 35 * MIN });
    const released = dep({ id: 1, status: "expired", expiresAt: T - 20 * MIN, createdAt: T - 35 * MIN, slot: false });
    expect(decideMatch(at(T), [released])).toEqual({ action: "review", reason: "late_payment", depositId: 1 });
    expect(decideMatch(at(T), [old, dep({ id: 2, status: "expired", createdAt: T - 10 * MIN, expiresAt: T - 1 * MIN, slot: false })])).toEqual({
      action: "review",
      reason: "ambiguous",
      depositId: 1,
    });
  });

  test("rejected by staff, then the money came: review", () => {
    expect(decideMatch(at(T), [dep({ status: "rejected", slot: false })])).toEqual({ action: "review", reason: "late_payment", depositId: 1 });
  });

  test("money that came before the deposit was made is never its payment", () => {
    expect(decideMatch(at(T), [dep({ createdAt: T + 5 * MIN })])).toEqual({ action: "review", reason: "before_deposit", depositId: 1 });
  });

  test("paid the round amount without the satang, or another amount: review with the nearest deposit", () => {
    expect(decideMatch({ amount: 500_00, at: T }, [dep({})])).toEqual({ action: "review", reason: "round_amount", depositId: 1 });
    expect(decideMatch({ amount: 502_00, at: T }, [dep({})])).toEqual({ action: "review", reason: "amount_mismatch", depositId: 1 });
    expect(decideMatch({ amount: 900_00, at: T }, [dep({})])).toEqual({ action: "review", reason: "no_deposit", depositId: null });
    expect(decideMatch(at(T), [])).toEqual({ action: "review", reason: "no_deposit", depositId: null });
  });
});

describe("binding a bank account to the bank's LINE account", () => {
  const mid = "u0123456789abcdef0123456789abcdef";
  test("SCB, KBank, Krungsri and GSB deposit accounts can be bound to a LINE contact", () => {
    expect(bindingProblem("deposit", "scb", { source: "scb", mid })).toBeNull();
    expect(bindingProblem("deposit", "kbank", { source: "kbank", mid })).toBeNull();
    expect(bindingProblem("deposit", "bay", { source: "bay", mid })).toBeNull();
    expect(bindingProblem("deposit", "gsb", { source: "gsb", mid })).toBeNull();
    expect(bindingProblem("deposit", "scb", { source: null, mid: null })).toBeNull();
  });

  test("the notification format must be the account's own bank, a deposit account, and a real contact", () => {
    expect(bindingProblem("deposit", "scb", { source: "kbank", mid })).toBe("source");
    expect(bindingProblem("deposit", "ktb", { source: "ktb", mid })).toBe("source");
    expect(bindingProblem("withdraw", "scb", { source: "scb", mid })).toBe("source");
    expect(bindingProblem("withdraw", "bay", { source: "bay", mid })).toBe("source");
    expect(bindingProblem("deposit", "bay", { source: "kbank", mid })).toBe("source");
    expect(bindingProblem("deposit", "gsb", { source: "bay", mid })).toBe("source");
    expect(bindingProblem("withdraw", "gsb", { source: "gsb", mid })).toBe("source");
    expect(bindingProblem("deposit", "scb", { source: "scb", mid: null })).toBe("mid");
    expect(bindingProblem("deposit", "scb", { source: "scb", mid: "not-a-mid" })).toBe("mid");
  });
});
