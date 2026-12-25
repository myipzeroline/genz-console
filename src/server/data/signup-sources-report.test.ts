import { beforeEach, expect, test, vi } from "vitest";
import { dayStartMs } from "@/core/rules/time";
import th from "@/i18n/locales/th";

/*
 * The sign-up sources report: the database is replaced by the rows a test hands over (the members per source,
 * and their deposits), the builder runs as it does on the page. Its SQL ran read-only against the live schema.
 */
let groups: unknown[] = [];
let sums: unknown[] = [];
vi.mock("@/server/db", () => ({
  q: async (sql: string) => (sql.includes("LEFT JOIN signup_sources") ? groups : sql.includes("JOIN deposits") ? sums : []),
  tolerateMissingTable: async <T,>(read: () => Promise<T>) => read(),
  json: { parse: (v: unknown, fallback: unknown) => (typeof v === "string" ? JSON.parse(v) : fallback) },
}));

const { signupSources } = await import("./reports-more");

const period = {
  from: "2026-12-01",
  to: "2026-12-24",
  startMs: dayStartMs("2026-12-01"),
  endMs: dayStartMs("2026-12-25"),
  days: 24,
  bucket: "day" as const,
  period: "custom" as const,
  whole: true,
};

beforeEach(() => {
  groups = [
    { source_id: 1, name: "Facebook", i18n: null, signups: 4, banked: "3", deposited: "1" },
    { source_id: null, name: null, i18n: null, signups: 2, banked: "0", deposited: "0" },
    { source_id: 6, name: "เพื่อนแนะนำ", i18n: '{"en":"A friend"}', signups: 10, banked: "8", deposited: "5" },
  ];
  sums = [
    { source_id: 6, total: "250000" },
    { source_id: 1, total: "50000" },
  ];
});

test("each source the members of the period named, most sign-ups first, with what they deposited; none given has its own row", async () => {
  const t = await signupSources(period, { ...th.admin.reports, lang: "th", t: th });
  expect(t.columns.map((c) => c.key)).toEqual(["source", "signups", "banked", "deposited", "rate", "depositSum"]);
  expect(t.rows).toEqual([
    { source: "เพื่อนแนะนำ", signups: 10, banked: 8, deposited: 5, rate: 0.5, depositSum: 250_000 },
    { source: "Facebook", signups: 4, banked: 3, deposited: 1, rate: 0.25, depositSum: 50_000 },
    { source: th.admin.reports.signupsources.none, signups: 2, banked: 0, deposited: 0, rate: 0, depositSum: 0 },
  ]);
});

test("named in the viewer's language", async () => {
  const en = (await import("@/i18n/locales/en")).default;
  const t = await signupSources(period, { ...en.admin.reports, lang: "en", t: en });
  expect(t.rows[0].source).toBe("A friend");
});
