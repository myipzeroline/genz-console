import { describe, expect, test } from "vitest";
import { parseNotice } from "@/domain/bank-notices";
import { flexText } from "./flex";

const text = (t: string) => ({ type: "text", text: t });
const box = (layout: string, ...contents: unknown[]) => ({ type: "box", layout, contents });
const card = (node: unknown) => flexText(JSON.stringify(node));

describe("a LINE card as text", () => {
  test("reads the parts in order, one line each", () => {
    expect(card({ type: "bubble", header: box("vertical", text("หัว")), body: box("vertical", text("หนึ่ง"), text("สอง")), footer: box("vertical", text("ท้าย")) })).toBe("หัว\nหนึ่ง\nสอง\nท้าย");
  });

  test("keeps a label and its value on one line", () => {
    const body = box("vertical", box("baseline", text("ยอดเงิน"), text("100.00")), box("horizontal", text("เวลา"), text("13:00")));
    expect(card({ type: "bubble", body })).toBe("ยอดเงิน 100.00\nเวลา 13:00");
  });

  test("keeps lines apart when a row holds a column of them", () => {
    const body = box("horizontal", { type: "image", url: "https://x" }, box("vertical", text("ชื่อ"), text("รายละเอียด")));
    expect(card({ type: "bubble", body })).toBe("ชื่อ\nรายละเอียด");
  });

  test("joins the pieces of a styled text", () => {
    const styled = { type: "text", contents: [{ type: "span", text: "฿" }, { type: "span", text: "100" }] };
    expect(card({ type: "bubble", body: box("vertical", styled) })).toBe("฿100");
  });

  test("separates the cards of a carousel", () => {
    const bubble = (t: string) => ({ type: "bubble", body: box("vertical", text(t)) });
    expect(card({ type: "carousel", contents: [bubble("ก"), bubble("ข")] })).toBe("ก\n\nข");
  });

  test("leaves out buttons, pictures, links and empty text", () => {
    const body = box("vertical", { type: "button", action: { type: "uri", label: "กด", uri: "https://x" } }, { type: "image", url: "https://x" }, text("  "), text("เนื้อหา"));
    expect(card({ type: "bubble", body })).toBe("เนื้อหา");
  });

  test("is null when there is nothing to read", () => {
    for (const bad of [undefined, "", "not json", "null", "[]", JSON.stringify({ type: "bubble" })]) expect(flexText(bad)).toBeNull();
  });

  test("survives a card nested absurdly deep", () => {
    let node: unknown = text("ลึก");
    for (let i = 0; i < 500; i++) node = box("vertical", node);
    expect(() => card({ type: "bubble", body: node })).not.toThrow();
  });

  test("is cut at the message limit", () => {
    expect(card({ type: "bubble", body: box("vertical", text("ก".repeat(20_000))) })).toHaveLength(10_000);
  });
});

describe("a bank's notification card, read as text, then as money in", () => {
  test("a card laid out as Krungsri Simple's: an icon beside the title and time, label and value rows, the amount styled", () => {
    const amount = { type: "text", contents: [{ type: "span", text: "6,000.00" }, { type: "span", text: " บาท" }] };
    const header = box("horizontal", { type: "image", url: "https://x" }, box("vertical", text("รายการเงินเข้า"), text("23 ก.ย. 2569 15:14")));
    const body = box(
      "vertical",
      text("จำนวนเงิน"),
      amount,
      box("horizontal", text("ประเภท"), text("เงินโอน")),
      box("horizontal", text("เข้าบัญชี"), text("XXX-1-55377-X")),
      box("horizontal", text("ยอดเงินในบัญชี"), text("14,122.15 บาท")),
    );
    const read = card({ type: "bubble", header, body });
    expect(read).toBe("รายการเงินเข้า\n23 ก.ย. 2569 15:14\nจำนวนเงิน\n6,000.00 บาท\nประเภท เงินโอน\nเข้าบัญชี XXX-1-55377-X\nยอดเงินในบัญชี 14,122.15 บาท");
    expect(parseNotice("bay", read!)).toMatchObject({ kind: "incoming", amount: 6_000_00, accountHint: "XXX-1-55377-X", balance: 14_122_15 });
  });

  test("a card laid out as GSB NOW's: the title a picture, each label and value in a box of its own, texts with empty spans", () => {
    const said = (t: string) => ({ type: "text", text: t, contents: [] });
    const row = (label: string, value: string) => box("horizontal", box("vertical", said(label)), box("vertical", said(value)));
    const title = box("vertical", box("vertical", box("vertical", { type: "image", url: "https://x" })));
    const rows = box(
      "vertical",
      row("จากบัญชี", "KBNK 0007XXXX7982"),
      row("เข้าบัญชี", "GSBA 0204XXXX4202"),
      row("วันที่ / เวลา", "12 ธ.ค. 2569 08:12 น."),
      row("จำนวนเงิน", "1,000.00 บาท"),
    );
    const body = box("vertical", box("vertical", title, rows), box("vertical", { type: "separator" }), row("จำนวนเงินคงเหลือ", "1,000.00 บาท"));
    const read = card({ type: "bubble", size: "mega", direction: "ltr", body });
    expect(read).toBe(
      "จากบัญชี KBNK 0007XXXX7982\nเข้าบัญชี GSBA 0204XXXX4202\nวันที่ / เวลา 12 ธ.ค. 2569 08:12 น.\nจำนวนเงิน 1,000.00 บาท\nจำนวนเงินคงเหลือ 1,000.00 บาท",
    );
    // the title being a picture, the notification line says it is money in
    expect(parseNotice("gsb", read!)).toEqual({ kind: "other" });
    expect(parseNotice("gsb", read!, "เงินเข้า: มีการฝาก/โอนเงิน 1,000.00 บาท จากบัญชี KBNK 0007XXXX7982 เข้าบัญชี GSBA 0204XXXX4202")).toMatchObject({
      kind: "incoming",
      amount: 1_000_00,
      accountHint: "0204XXXX4202",
      balance: 1_000_00,
      from: { account: "0007XXXX7982", bank: "KBNK" },
    });
  });
});
