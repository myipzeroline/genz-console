import { describe, expect, test } from "vitest";
import { askedAmount, BANK_TAIL_MAX } from "./rules";

// Satang: ฿1,000 = 1_000_00.
describe("what the member asked to deposit, where the site moved the amount to keep it unique", () => {
  test("a bank transfer's tail of satang on top, up to ฿9.99: what they asked", () => {
    expect(BANK_TAIL_MAX).toBe(9_99);
    expect(askedAmount(1_000_37, 1_000_00)).toBe(1_000_00);
    expect(askedAmount(1_000_00 + BANK_TAIL_MAX, 1_000_00)).toBe(1_000_00);
  });

  test("more than a tail over it, or less than asked, is what arrived: the deposit itself", () => {
    expect(askedAmount(1_000_00 + BANK_TAIL_MAX + 1, 1_000_00)).toBe(1_000_00 + BANK_TAIL_MAX + 1);
    expect(askedAmount(950_00, 1_000_00)).toBe(950_00);
  });

  test("nothing asked, or the same: the deposit", () => {
    expect(askedAmount(500_00, null)).toBe(500_00);
    expect(askedAmount(500_00, undefined)).toBe(500_00);
    expect(askedAmount(500_00, 500_00)).toBe(500_00);
    expect(askedAmount(500_00, 0)).toBe(500_00);
  });
});
