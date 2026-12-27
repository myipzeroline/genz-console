import { describe, expect, test } from "vitest";
import { addSigninEvent, chatsHref, lineDevice, pageNumbers, parseChatFilter, signinRecord, signinWait, waitText, type SigninRecord } from "./line";

describe("the chat list's address", () => {
  test("starts at page 1 with 25 messages", () => {
    expect(parseChatFilter({})).toEqual({ search: "", page: 1, size: 25 });
  });

  test("reads the search, the page and an offered page size", () => {
    expect(parseChatFilter({ q: " สม ", page: "3", size: "100" })).toEqual({ search: "สม", page: 3, size: 100 });
  });

  test("ignores anything else", () => {
    for (const bad of [{ page: "0" }, { page: "-1" }, { page: "x" }, { size: "26" }, { size: "100000" }, { q: ["a", "b"] }]) {
      expect(parseChatFilter(bad)).toEqual({ search: "", page: 1, size: 25 });
    }
    expect(parseChatFilter({ q: "a".repeat(200) }).search).toHaveLength(100);
  });

  test("leaves the defaults out of links", () => {
    expect(chatsHref({ search: "", page: 1, size: 25 })).toBe("/chats");
    expect(chatsHref({ search: "a b", page: 2, size: 50 })).toBe("/chats?q=a+b&size=50&page=2");
  });
});

describe("the page numbers offered", () => {
  test("are all shown when there are few", () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  test("keep the first, the last and those around the current page", () => {
    expect(pageNumbers(1, 20)).toEqual([1, 2, 3, 4, 5, null, 20]);
    expect(pageNumbers(10, 20)).toEqual([1, null, 9, 10, 11, null, 20]);
    expect(pageNumbers(20, 20)).toEqual([1, null, 16, 17, 18, 19, 20]);
  });
});

describe("signing in by QR without getting the account locked", () => {
  const H = 3_600_000;
  const none: SigninRecord = { pins: [], refusedAt: null, refusals: 0 };
  const after = (events: [string, number][]) => events.reduce((r, [e, at]) => addSigninEvent(r, e as "pin" | "refused" | "signed_in", at), none);

  test("nothing recorded means no wait", () => {
    expect(signinWait(none, 1_000)).toBeNull();
  });

  test("LINE asking to wait holds new QR sign-ins for a day from then", () => {
    const r = after([["refused", 10 * H]]);
    expect(signinWait(r, 10 * H)).toEqual({ until: 34 * H, why: "refused" });
    expect(signinWait(r, 34 * H - 1)?.until).toBe(34 * H);
    expect(signinWait(r, 34 * H)).toBeNull();
  });

  test("each refusal in a row doubles the wait, up to four days; a sign-in that works ends the row", () => {
    const twice = after([["refused", 0], ["refused", 30 * H]]);
    expect(signinWait(twice, 30 * H)?.until).toBe(30 * H + 48 * H);
    const many = after([["refused", 0], ["refused", 1], ["refused", 2], ["refused", 3], ["refused", 4]]);
    expect(signinWait(many, 4)?.until).toBe(4 + 96 * H);
    const reset = after([["refused", 0], ["refused", 30 * H], ["signed_in", 80 * H], ["refused", 90 * H]]);
    expect(signinWait(reset, 90 * H)?.until).toBe(90 * H + 24 * H);
  });

  test("three PINs within six hours hold the next QR until six hours after the first of them", () => {
    const r = after([["pin", 1 * H], ["pin", 2 * H], ["pin", 3 * H]]);
    expect(signinWait(r, 3 * H)).toEqual({ until: 7 * H, why: "pins" });
    expect(signinWait(r, 7 * H)).toBeNull();
    expect(signinWait(after([["pin", 0], ["pin", 5 * H], ["pin", 6 * H + 1]]), 6 * H + 1)).toBeNull();
  });

  test("keeps only the last few PINs and the later of two waits", () => {
    const r = after([["pin", 1], ["pin", 2], ["pin", 3], ["pin", 4], ["refused", 5]]);
    expect(r.pins).toEqual([2, 3, 4]);
    expect(signinWait(r, 5)).toEqual({ until: 5 + 24 * H, why: "refused" });
  });

  test("a stored record that cannot be read counts as nothing recorded", () => {
    for (const v of [null, "x", 5, [], { pins: "a", refusedAt: -1, refusals: 1.5 }]) expect(signinRecord(v)).toEqual(none);
    expect(signinRecord({ pins: [1, "2", 3], refusedAt: 9, refusals: 2 })).toEqual({ pins: [1, 3], refusedAt: 9, refusals: 2 });
  });

  test("the wait in words says until when, in Bangkok time", () => {
    const words = { waitRefused: "after {time}", waitPins: "{n} PINs in {hours} hours, after {time}" };
    const until = Date.UTC(2026, 11, 28, 13, 15); // 20:15 in Bangkok
    expect(waitText(words, { until, why: "refused" }, "en")).toMatch(/^after 28 .+ 26 20:15$/);
    expect(waitText(words, { until, why: "pins" }, "en")).toMatch(/^3 PINs in 6 hours, after /);
  });
});

describe("LINE_DEVICE", () => {
  test("defaults to the device whose sign-in renews by itself, and refuses others", () => {
    expect(lineDevice(undefined)).toBe("ANDROIDSECONDARY");
    expect(lineDevice("")).toBe("ANDROIDSECONDARY");
    expect(lineDevice("IOSIPAD")).toBe("IOSIPAD");
    expect(lineDevice("DESKTOPWIN")).toBeNull();
  });
});
