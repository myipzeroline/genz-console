import "server-only";
import type { AdjustKind } from "@/domain/adjust-lists";
import { rangeEnds, rangeFileName } from "@/domain/periods";
import type { ReportFigure } from "@/domain/report-figures";
import { FILE_ROWS } from "@/domain/reports";
import { fmt, formatNumber, formatPeriod } from "@/i18n/format";
import { serverI18n } from "@/i18n/server";
import { toCsv } from "@/server/csv";
import { getAdjustments } from "@/server/data/adjustments";
import type { ReportColumn } from "@/server/data/reports";
import { audit } from "@/server/services/audit";
import type { Employee } from "@/server/services/employee-auth";


/** Each report in the audit log, named as its address names it. */
const TARGET: Record<AdjustKind, string> = { credit: "adjustments", points: "point-adjustments" };

/**
 * CSV download of an adjustment report as filtered on screen (period, view, search), for a `viewer` the route
 * found with reports.export; every export is written to the audit log.
 */
export async function adjustCsv(kind: AdjustKind, request: Request, viewer: Pick<Employee, "id">): Promise<Response> {
  const d = await getAdjustments(kind, Object.fromEntries(new URL(request.url).searchParams), FILE_ROWS);
  const { lang, t } = await serverI18n();
  const ad = t.admin.reports.adjust;
  const amount = kind === "credit" ? "baht" : "int";
  const columns: ReportColumn[] = [
    { key: "at", label: ad.cols.time, kind: "datetime" },
    // The reference the member's history shows (credit only: points adjustments have none).
    ...(kind === "credit" ? [{ key: "ref", label: ad.csv.ref, kind: "text" } as const] : []),
    { key: "name", label: ad.cols.member, kind: "text" },
    { key: "phone", label: ad.csv.phone, kind: "text" },
    { key: "amount", label: ad.cols.amount, kind: amount },
    { key: "before", label: ad.csv.before, kind: amount },
    { key: "after", label: ad.csv.after, kind: amount },
    // Credit the guard held went to the member's held credit, not their main wallet.
    ...(kind === "credit" ? [{ key: "into", label: ad.csv.into, kind: "text" } as const] : []),
    { key: "staff", label: ad.cols.staff, kind: "text" },
    { key: "note", label: ad.cols.reason, kind: "text" },
  ];
  const wallets = t.admin.ops.ledger.wallets;
  const rows = d.rows.map((r) => ({
    at: r.at,
    ref: r.ref,
    name: r.name,
    phone: r.phone,
    amount: r.amount,
    before: r.before,
    after: r.after,
    into: r.held ? wallets.held : wallets.balance,
    staff: r.staff,
    note: r.note,
  }));
  const f = d.filter;
  await audit(viewer.id, "report.export", TARGET[kind], { ...rangeEnds(f.range), view: f.view, q: f.search || undefined, rows: rows.length });
  // The file ends as the page's tiles read, over the whole filter: credit in baht, points as points.
  const rp = t.admin.reports;
  const s = d.summary;
  const entries = (n: number) => fmt(ad.tiles.entries, { n: formatNumber(n) });
  const figures: ReportFigure[] = [
    { key: "added", label: ad.tiles.added, value: s.added, kind: amount, sub: entries(s.adds) },
    { key: "deducted", label: ad.tiles.deducted, value: s.deducted, kind: amount, sub: entries(s.deducts) },
    { key: "net", label: ad.tiles.net, value: s.net, kind: amount },
    { key: "members", label: ad.tiles.members, value: s.members, kind: "int", sub: entries(s.n) },
  ];
  // The tiles cover the whole period whatever the tab; the rows (and so their total) are the tab's own side.
  const side = f.view === "add" ? { v: s.added, n: s.adds } : f.view === "deduct" ? { v: s.deducted, n: s.deducts } : { v: s.net, n: s.n };
  const csv = toCsv(columns, rows, rp.bahtUnit, {
    totals: { amount: side.v },
    totalLabel: rp.total,
    summary: {
      word: rp.summary,
      title: ad[kind].title,
      period: formatPeriod(f.range, lang, t.admin.shell.period),
      figures,
      // Cut when the reader found more rows than the file holds, whatever a count read a moment apart says.
      cut: d.older ? fmt(rp.cut, { shown: formatNumber(rows.length), n: formatNumber(Math.max(side.n, rows.length + 1)) }) : null,
    },
  });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="adjustments-${kind}-${f.view}-${rangeFileName(f.range)}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
