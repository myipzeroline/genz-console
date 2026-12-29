import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  isWebhookSecret,
  isWebhookToken,
  jwtPayload,
  messageOf,
  newWebhookToken,
  noticeKey,
  openWebhookSecret,
  readTransfer,
  sealWebhookSecret,
  verifiedPayload,
  walletPhone,
  walletTime,
  webhookPath,
} from "./truemoney";

/** A message as TrueMoney sent it to a site (a ฿20.00 P2P transfer); its key is TrueMoney's, not known here. */
const SAMPLE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJldmVudF90eXBlIjoiUDJQIiwicmVjZWl2ZWRfdGltZSI6IjIwMjYtMTEtMTRUMDA6NDc6NDgrMDcwMCIsImFtb3VudCI6MjAwMCwic2VuZGVyX21vYmlsZSI6IjA5Mjg5NjY1NDgiLCJtZXNzYWdlIjoiIiwiY2hhbm5lbCI6IiIsInNlbmRlcl9uYW1lIjoi4Lio4Li04Lij4Li04Lio4Lix4LiB4LiU4Li04LmMIOC5gOC4guC4tSoqKiIsInRyYW5zYWN0aW9uX2lkIjoiNTAwNjA1MDk1MTQyNTMiLCJ1bmlxdWVfdHJhbnNpZCI6NzAxMDUzNDE0NCwiaWF0IjoxNzk0NTkyMDY5fQ.PRUqHiRWAErlSzfv00kYSwAhldzwL7GnxsSoP6BOohg";

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
/** A JWT as TrueMoney makes one, signed with `secret`. */
function sign(payload: unknown, secret: string, header: unknown = { alg: "HS256", typ: "JWT" }) {
  const signed = `${b64(header)}.${b64(payload)}`;
  return `${signed}.${createHmac("sha256", secret).update(signed).digest("base64url")}`;
}

const saved = process.env.GAME_SECRET_KEY;
beforeEach(() => {
  process.env.GAME_SECRET_KEY = "cd".repeat(32);
});
afterEach(() => {
  if (saved === undefined) delete process.env.GAME_SECRET_KEY;
  else process.env.GAME_SECRET_KEY = saved;
});

describe("the secret key", () => {
  test("is sealed, and opens only for its own account", () => {
    const sealed = sealWebhookSecret(3, "tmn-secret-123");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("tmn-secret");
    expect(openWebhookSecret(3, sealed)).toBe("tmn-secret-123");
    expect(openWebhookSecret(4, sealed)).toBeNull();
    expect(openWebhookSecret(3, null)).toBeNull();
    expect(openWebhookSecret(3, "v1.garbage")).toBeNull();
  });

  test("without GAME_SECRET_KEY nothing is sealed and nothing opens", () => {
    const sealed = sealWebhookSecret(1, "abcdefgh");
    delete process.env.GAME_SECRET_KEY;
    expect(() => sealWebhookSecret(1, "abcdefgh")).toThrow(/GAME_SECRET_KEY/);
    expect(openWebhookSecret(1, sealed)).toBeNull();
  });

  test("is one word of 8 to 256 characters", () => {
    expect(isWebhookSecret("a1B2c3D4e5")).toBe(true);
    expect(isWebhookSecret("short")).toBe(false);
    expect(isWebhookSecret("two words here")).toBe(false);
    expect(isWebhookSecret("x".repeat(257))).toBe(false);
    expect(isWebhookSecret(12345678)).toBe(false);
  });
});

describe("the address", () => {
  test("has a random token of its own", () => {
    const a = newWebhookToken();
    expect(isWebhookToken(a)).toBe(true);
    expect(a).not.toBe(newWebhookToken());
    expect(webhookPath(a)).toBe(`/api/truemoney/${a}`);
    expect(isWebhookToken("short")).toBe(false);
    expect(isWebhookToken("../../etc/passwd/xxxxxxxx")).toBe(false);
  });
});

describe("a message", () => {
  const payload = { event_type: "P2P", received_time: "2026-12-29T10:15:00+0700", amount: 15000, sender_mobile: "0812345678", transaction_id: "1" };

  test("is believed only with the signature of the secret key", () => {
    const jwt = sign(payload, "right-key-1");
    expect(verifiedPayload(jwt, "right-key-1")).toEqual(payload);
    expect(verifiedPayload(jwt, "wrong-key-1")).toBeNull();
    expect(verifiedPayload(jwt, "")).toBeNull();
    // the payload changed after signing: the signature no longer fits
    const [h, , s] = jwt.split(".");
    expect(verifiedPayload(`${h}.${b64({ ...payload, amount: 9_999_900 })}.${s}`, "right-key-1")).toBeNull();
  });

  test("signed another way, or not at all, is never believed", () => {
    expect(verifiedPayload(`${b64({ alg: "none" })}.${b64(payload)}.`, "right-key-1")).toBeNull();
    expect(verifiedPayload(sign(payload, "right-key-1", { alg: "HS512" }), "right-key-1")).toBeNull();
    expect(verifiedPayload("not-a-jwt", "right-key-1")).toBeNull();
    expect(verifiedPayload(`${b64({ alg: "HS256" })}.${b64(payload)}.@@@`, "right-key-1")).toBeNull();
    expect(verifiedPayload(SAMPLE, "right-key-1")).toBeNull();
  });

  test("is read from a JSON body or a form", () => {
    expect(messageOf(JSON.stringify({ message: " abc " }), "application/json")).toBe("abc");
    expect(messageOf(JSON.stringify({ message: "abc" }), null)).toBe("abc");
    expect(messageOf("message=abc.def.ghi", "application/x-www-form-urlencoded; charset=utf-8")).toBe("abc.def.ghi");
    expect(messageOf("{}", "application/json")).toBeNull();
    expect(messageOf(JSON.stringify({ message: 5 }), "application/json")).toBeNull();
    expect(messageOf("not json", "application/json")).toBeNull();
    expect(messageOf("", null)).toBeNull();
  });
});

describe("a transfer", () => {
  test("TrueMoney's own message reads as ฿20.00 from 0928966548", () => {
    expect(readTransfer(jwtPayload(SAMPLE))).toEqual({
      txnId: "50060509514253",
      type: "P2P",
      amount: 2000,
      at: Date.UTC(2026, 10, 13, 17, 47, 48),
      sender: "0928966548",
      senderName: "ศิริศักดิ์ เขี***",
      note: null,
    });
  });

  test("without an amount it is no money (TrueMoney trying the address)", () => {
    expect(readTransfer(null)).toBeNull();
    expect(readTransfer({})).toBeNull();
    expect(readTransfer({ event_type: "P2P" })).toBeNull();
    expect(readTransfer({ event_type: "P2P", amount: 0 })).toBeNull();
    expect(readTransfer({ event_type: "P2P", amount: -500 })).toBeNull();
    expect(readTransfer({ event_type: "P2P", amount: 12.5 })).toBeNull();
    expect(readTransfer({ amount: 500 })).toBeNull();
  });

  test("an amount written as text, a missing sender, and a note", () => {
    const t = readTransfer({ event_type: "promptpay_in", amount: "1500", sender_mobile: "", message: " ค่าเติม ", unique_transid: 7010534144 });
    expect(t).toMatchObject({ type: "PROMPTPAY_IN", amount: 1500, sender: null, at: null, note: "ค่าเติม", txnId: "7010534144" });
  });

  test("without TrueMoney's id, the same details make the same id", () => {
    const p = { event_type: "P2P", amount: 2000, received_time: "2026-11-14T00:47:48+0700", sender_mobile: "0928966548" };
    const a = readTransfer(p)!;
    expect(a.txnId).toMatch(/^[0-9a-f]{24}$/);
    expect(readTransfer({ ...p })!.txnId).toBe(a.txnId);
    expect(readTransfer({ ...p, amount: 2001 })!.txnId).not.toBe(a.txnId);
  });

  test("phone numbers are read as members sign up with them", () => {
    expect(walletPhone("0928966548")).toBe("0928966548");
    expect(walletPhone("66928966548")).toBe("0928966548");
    expect(walletPhone("+66 92-896-6548")).toBe("0928966548");
    expect(walletPhone(928966548)).toBe("928966548");
    expect(walletPhone("")).toBeNull();
    expect(walletPhone(null)).toBeNull();
  });

  test("times carry their zone, Bangkok when none is given", () => {
    const at = Date.UTC(2026, 10, 13, 17, 47, 48);
    expect(walletTime("2026-11-14T00:47:48+0700")).toBe(at);
    expect(walletTime("2026-11-14T00:47:48+07:00")).toBe(at);
    expect(walletTime("2026-11-13T17:47:48Z")).toBe(at);
    expect(walletTime("2026-11-14 00:47:48")).toBe(at);
    expect(walletTime("2026-11-14T00:47")).toBe(at - 48_000);
    expect(walletTime("2026-02-31T10:00:00+0700")).toBeNull();
    expect(walletTime("yesterday")).toBeNull();
    expect(walletTime(1794592069)).toBeNull();
  });

  test("its notice key fits the column and stays one per transfer and account", () => {
    expect(noticeKey(12, "50060509514253")).toBe("tm:12:50060509514253");
    const long = noticeKey(12, "x".repeat(80));
    expect(long).toHaveLength(32);
    expect(long.startsWith("tm:12:")).toBe(true);
    expect(noticeKey(12, "x".repeat(80))).toBe(long);
    expect(noticeKey(13, "x".repeat(80))).not.toBe(long);
  });
});
