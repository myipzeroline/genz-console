import { describe, expect, test } from "vitest";
import { decideWallet, isWalletType } from "./wallet-notices";

const member = { id: 7, active: true, blocked: false };
const p2p = { type: "P2P", signed: true };

describe("money into a TrueMoney account", () => {
  test("a signed wallet-to-wallet transfer from a member's own number is credited to them", () => {
    expect(decideWallet(p2p, member, true)).toEqual({ action: "credit", userId: 7 });
  });

  test("unsigned (no secret key saved yet) always waits for staff, the member offered", () => {
    expect(decideWallet({ type: "P2P", signed: false }, member, true)).toEqual({ action: "review", reason: "unsigned", userId: 7 });
  });

  test("other kinds wait: their sender number is not the sender's own wallet", () => {
    expect(decideWallet({ type: "PROMPTPAY_IN", signed: true }, member, true)).toEqual({ action: "review", reason: "wallet_type", userId: 7 });
    expect(decideWallet({ type: "MONEY_LINK", signed: true }, null, true)).toEqual({ action: "review", reason: "wallet_type", userId: null });
    expect(decideWallet({ type: null, signed: true }, member, true)).toMatchObject({ reason: "wallet_type" });
  });

  test("no member with that number, an account not in use, or one on the blocklist waits", () => {
    expect(decideWallet(p2p, null, true)).toEqual({ action: "review", reason: "unknown_phone", userId: null });
    expect(decideWallet(p2p, { ...member, active: false }, true)).toEqual({ action: "review", reason: "member_off", userId: 7 });
    expect(decideWallet(p2p, { ...member, blocked: true }, true)).toEqual({ action: "review", reason: "blocked", userId: 7 });
  });

  test("automatic credit switched off: staff approve what would have been credited", () => {
    expect(decideWallet(p2p, member, false)).toEqual({ action: "review", reason: "auto_off", userId: 7 });
  });

  test("knows TrueMoney's kinds", () => {
    expect(isWalletType("P2P")).toBe(true);
    expect(isWalletType("PROMPTPAY_IN")).toBe(true);
    expect(isWalletType("p2p")).toBe(false);
    expect(isWalletType(null)).toBe(false);
  });
});
