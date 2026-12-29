import { beforeEach, expect, test, vi } from "vitest";
import th from "@/i18n/locales/th";

/*
 * Staff take credit off a member by hand ("ลด", adjustBalanceAction). The database, the wallet and the credit guard are
 * stood in for: what is checked is the order the action does things in, since the guard (whose own release is tested
 * on MariaDB in services/credit-guard.test.ts) can only see credit that fell under its line once it is gone.
 */
const steps: string[] = [];
/** The reference each step was given (the ledger row, the points, the audit), in order. */
const refs: unknown[] = [];
// The action's own gate (in admin.ts here): a signed-in employee who may adjust, Thai words, no address.
vi.mock("@/server/session", () => ({ employeeFor: async () => ({ id: 7 }), getEmployee: async () => null, needsTotpSetup: async () => false }));
vi.mock("@/i18n/server", () => ({ serverI18n: async () => ({ t: th }), serverLocale: async () => "th" }));
vi.mock("@/server/request", () => ({ clientInfo: async () => ({ ip: null }) }));
vi.mock("@/server/services/ratelimit", () => ({ limitLocal: () => ({ ok: true }) }));
// A saved change refreshes the page (only inside a real server action).
vi.mock("next/cache", async (actual) => ({ ...(await actual<typeof import("next/cache")>()), refresh: () => undefined }));
vi.mock("@/server/db", () => ({
  q1: async () => ({ role: "member", status: "active" }),
  tx: async (work: () => Promise<unknown>) => work(),
  run: async () => ({ lastId: 0, affected: 0 }),
  q: async () => [],
  json: { parse: (_v: unknown, fallback: unknown) => fallback, str: (v: unknown) => JSON.stringify(v) },
  tolerateMissingColumn: async <T,>(read: () => Promise<T>) => read(),
}));
vi.mock("@/server/services/settings", () => ({
  getSettings: async () => ({ wallet: { adjustMin: 1, adjustMax: 1_000_000_00 } }),
  getSetting: async () => null,
  setSetting: async () => undefined,
}));
vi.mock("@/server/services/wallet", () => ({
  InsufficientFundsError: class extends Error {},
  move: async (_userId: number, wallet: string, amount: number, _type: string, o: { ref?: string } = {}) => {
    steps.push(`move ${wallet} ${amount}`);
    refs.push(o.ref);
  },
}));
vi.mock("@/server/services/audit", () => ({
  audit: async (_actor: number, _action: string, _target: string, detail: { ref?: string } = {}) => {
    steps.push("audit");
    refs.push(detail.ref);
  },
  changes: () => ({}),
}));
vi.mock("@/server/services/credit-guard", () => ({
  guarded: async <T,>(_userId: number, work: (g: { bound: boolean; credit: number; now: number }) => Promise<T>) => (steps.push("guard"), work({ bound: false, credit: 0, now: 1 })),
  giveCredit: async (_guard: unknown, _userId: number, amount: number, _type: string, o: { ref?: string } = {}) => {
    steps.push(`give ${amount}`);
    refs.push(o.ref);
    return "balance";
  },
}));
vi.mock("@/server/services/points", () => ({
  awardPoints: async (_userId: number, _amount: number, _kind: string, o: { ref?: string } = {}) => {
    steps.push("points");
    refs.push(o.ref);
    return 5;
  },
}));

const { adjustBalanceAction } = await import("./admin");

beforeEach(() => {
  steps.length = 0;
  refs.length = 0;
});

test("credit taken off by hand settles the member's condition after it is gone, so credit under the line frees them at once", async () => {
  const r = await adjustBalanceAction(5, -30, "ตัดเครดิตทดสอบ");
  expect(r).toMatchObject({ ok: true });
  expect(steps).toEqual(["move balance -3000", "audit", "guard"]);
});

test("each adjustment has one reference of its own: its ledger row, the points it earns and the audit share it", async () => {
  const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  expect(await adjustBalanceAction(5, -30, "ตัดเครดิตทดสอบ")).toMatchObject({ ok: true });
  const [taken] = refs;
  expect(taken).toMatch(UUID7);
  expect(refs).toEqual([taken, taken]);
  refs.length = 0;
  expect(await adjustBalanceAction(5, 50, "ฝากไม่เข้า")).toMatchObject({ ok: true });
  expect(steps.slice(-4)).toEqual(["guard", "give 5000", "points", "audit"]);
  const [given] = refs;
  expect(given).toMatch(UUID7);
  expect(refs).toEqual([given, given, given]);
  expect(given).not.toBe(taken);
});
