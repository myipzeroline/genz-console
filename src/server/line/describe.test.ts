import { describe, expect, test } from "vitest";
import { describeFailure, describeLibraryLog, refusalOf } from "./describe";

class LibraryError extends Error {
  constructor(
    public type: string,
    message: string,
    public data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = type;
  }
}

describe("a LINE failure written to the server log", () => {
  test("names the error, its message and LINE's code", () => {
    const text = describeFailure(new LibraryError("RequestError", "Request internal failed, getProfile", { code: "AUTHENTICATION_FAILED", reason: "not allowed" }));
    expect(text).toContain("RequestError: Request internal failed, getProfile");
    expect(text).toContain("code=AUTHENTICATION_FAILED");
    expect(text).toContain("reason=not allowed");
  });

  test("says where it happened", () => {
    expect(describeFailure(new Error("x"))).toMatch(/\n\s+at .*describe\.test\.ts:\d+/);
  });

  test("never shows tokens, ids, links or long codes", () => {
    const secrets = ["eyJhbGciOiJIUzI1NiJ9.eyJqdGkiOiJhYmMifQ.c2lnbmF0dXJl", "u0123456789abcdef0123456789abcdef", "https://line.me/R/au/q/SQ0123?secret=abc", "AbC+/dEf0123456789ghIJklMNopQR=="];
    const text = describeFailure(new LibraryError("X", `bad ${secrets.join(" ")}`, { reason: secrets[0], token: secrets[1] }));
    for (const s of secrets) expect(text).not.toContain(s);
    expect(text).not.toContain("secret=abc");
  });

  test("shows only the code and reason from the error's data", () => {
    expect(describeFailure(new LibraryError("X", "m", { pincode: "123456", authToken: "short" }))).not.toMatch(/123456|short/);
  });

  test("shows LINE's code for signing in by QR as LINE meant it, beside the name the library gave it", () => {
    const reason = "本人確認が一時的にできません。\nしばらくしてからもう一度お試しください。";
    const error = new LibraryError("RequestError", `Request internal failed, qrCodeLogin(/acct/lgn/sq/v1) -> {"code":"E2EE_GROUP_TOO_MANY_MEMBERS"}`, { code: "E2EE_GROUP_TOO_MANY_MEMBERS", reason });
    const text = describeFailure(error);
    expect(text).toContain("code=INVALID_CONTEXT (read as E2EE_GROUP_TOO_MANY_MEMBERS)");
    expect(text).toContain("本人確認が一時的にできません");
  });

  test("once the library reads the QR sign-in's error right, its code and alertMessage pass through as they are", () => {
    const error = new LibraryError("RequestError", "Request internal failed, qrCodeLogin(/acct/lgn/sq/v1) -> {}", { code: "ILLEGAL_ARGUMENT", alertMessage: "x" });
    expect(describeFailure(error)).toContain("code=ILLEGAL_ARGUMENT reason=x");
  });

  test("copes with a thrown value that is not an error", () => {
    expect(describeFailure("boom")).toBe("boom");
    expect(describeFailure(undefined)).toBe("undefined");
  });
});

describe("what the library says about receiving", () => {
  test.each(["LegyPusherError", "[PUSH] parse error: bad", "CONN died on PingId=3", "noop failed", "can't use PUSH for OpenChat:1"])("passes on %s", (type) => {
    expect(describeLibraryLog(type, {})).toContain(type.slice(0, 8));
  });

  test("adds the error behind it", () => {
    expect(describeLibraryLog("LegyPusherError", { error: new Error("socket closed") })).toContain("socket closed");
  });

  test("keeps quiet about ordinary traffic, which can carry messages and tokens", () => {
    for (const type of ["request", "response", "readThrift", "writeThrift", "sync_result", "_OnPushResponse"]) {
      expect(describeLibraryLog(type, { headers: { "x-line-access": "t" } })).toBeNull();
    }
  });

  test("masks anything long in the line itself", () => {
    expect(describeLibraryLog(`[PUSH] parse error: ${"a".repeat(40)}`, {})).not.toContain("a".repeat(24));
  });
});

describe("what LINE's answer means for signing in", () => {
  const qr = (code: string, reason = "") => new LibraryError("RequestError", `Request internal failed, qrCodeLogin(/acct/lgn/sq/v1) -> {}`, { code, reason });
  const talk = (code: string, reason = "") => new LibraryError("RequestError", `Request internal failed, getProfile(/S4) -> {}`, { code, reason });

  test("LINE asking to try again later is throttled, whatever the code", () => {
    expect(refusalOf(qr("E2EE_GROUP_TOO_MANY_MEMBERS", "本人確認が一時的にできません。しばらくしてからもう一度お試しください。"))).toBe("throttled");
    expect(refusalOf(qr("NOT_FOUND"))).toBe("throttled"); // RETRY_LATER
    expect(refusalOf(talk("EXCESSIVE_ACCESS"))).toBe("throttled");
  });

  test("LINE's wait is understood whether the library reads the QR sign-in's error right or not", () => {
    const reason = "本人確認が一時的にできません。しばらくしてからもう一度お試しください。";
    const right = new LibraryError("RequestError", "Request internal failed, qrCodeLogin(/acct/lgn/sq/v1) -> {}", { code: "INVALID_CONTEXT", alertMessage: reason });
    expect(refusalOf(right)).toBe("throttled");
    expect(refusalOf(new LibraryError("RequestError", "Request internal failed, qrCodeLogin(/acct/lgn/sq/v1) -> {}", { code: "NOT_ALLOWED_QR_CODE_LOGIN", alertMessage: "" }))).toBe("not_allowed");
  });

  test("an account that does not allow signing in by QR or on another device is not_allowed", () => {
    expect(refusalOf(qr("INVALID_STATE"))).toBe("not_allowed"); // NOT_ALLOWED_QR_CODE_LOGIN
    expect(refusalOf(talk("NOT_ALLOWED_SECONDARY_DEVICE"))).toBe("not_allowed");
  });

  test("a saved sign-in the chat service refuses is rejected; the same name from the QR sign-in is not", () => {
    for (const code of ["AUTHENTICATION_FAILED", "NOT_AUTHORIZED_DEVICE", "NOT_AUTHORIZED_SESSION", "NOT_AVAILABLE_SESSION", "NOT_AUTHENTICATED"]) expect(refusalOf(talk(code))).toBe("rejected");
    expect(refusalOf(qr("AUTHENTICATION_FAILED"))).toBeNull(); // ILLEGAL_ARGUMENT
    expect(refusalOf(new LibraryError("NotAuthorized", "try login first"))).toBe("rejected");
  });

  test("LINE or the network being down means nothing", () => {
    expect(refusalOf(new Error("Request internal failed: status=502 method=getProfile bodyLength=0"))).toBeNull();
    expect(refusalOf(new Error("fetch failed"))).toBeNull();
    expect(refusalOf(talk("INTERNAL_ERROR"))).toBeNull();
    expect(refusalOf("boom")).toBeNull();
  });
});
