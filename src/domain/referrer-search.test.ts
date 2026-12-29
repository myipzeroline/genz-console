import { expect, test } from "vitest";
import { referrerSearch } from "./referrer-search";

test("a whole phone in any writing is the phone as members' are kept; part of one is searched as digits", () => {
  for (const typed of ["0812345678", "081-234-5678", "081 234 5678", "+66 81 234 5678", "(081) 234-5678"]) expect(referrerSearch(typed, "gz")?.phone).toBe("0812345678");
  expect(referrerSearch("5678", "gz")).toEqual({ phoneDigits: "5678", id: 5678 });
  expect(referrerSearch("081-234", "gz")).toEqual({ phoneDigits: "081234" });
});

test("the member number, with # or without; the game username names its member", () => {
  expect(referrerSearch("#42", "gz")).toEqual({ id: 42 });
  expect(referrerSearch("42", "gz")).toEqual({ id: 42 });
  expect(referrerSearch("gz000042", "gz")).toMatchObject({ id: 42 });
  expect(referrerSearch("GZ000042", "gz")).toMatchObject({ id: 42 });
  // Not the exact form the games know: nobody's.
  expect(referrerSearch("gz0000042", "gz")?.id).toBeUndefined();
});

test("an invite code is read in capitals; words are a name", () => {
  expect(referrerSearch("ab12cd", "gz")).toMatchObject({ code: "AB12CD", name: "ab12cd" });
  expect(referrerSearch("สมชาย", "gz")).toEqual({ name: "สมชาย" });
  expect(referrerSearch("  สม   ชาย ", "gz")).toEqual({ name: "สม ชาย" });
});

test("nothing to look for", () => {
  expect(referrerSearch("", "gz")).toBeNull();
  expect(referrerSearch("   ", "gz")).toBeNull();
  expect(referrerSearch("12-", "gz")).toEqual({ id: 12 });
  expect(referrerSearch("-", "gz")).toBeNull();
});
