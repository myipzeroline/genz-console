import { expect, test } from "vitest";
import type { ReportColumn } from "@/server/data/reports";
import { toCsv } from "./csv";

/*
 * The CSV every report downloads: the rows, then (when asked) a "รวม" line under the totalled columns and a
 * "สรุป" block with the screen's headline figures, so a file can be checked against the screen.
 * Stored amounts are satang: ฿1 = 100.
 */
const columns: ReportColumn[] = [
  { key: "at", label: "เวลา", kind: "datetime" },
  { key: "name", label: "สมาชิก", kind: "text" },
  { key: "amount", label: "จำนวน", kind: "baht", total: true },
];
const at = Date.UTC(2026, 11, 26, 3, 0); // 10:00 Bangkok
const rows = [
  { at, name: "Dara", amount: 15_000 },
  { at, name: "Sok", amount: 10_000 },
];
const lines = (csv: string) => {
  expect(csv.startsWith("﻿")).toBe(true);
  expect(csv.endsWith("\r\n")).toBe(true);
  return csv.slice(1, -2).split("\r\n");
};

test("without an ending, the file is the header and the rows, as before", () => {
  expect(lines(toCsv(columns, rows, "บาท"))).toEqual(["เวลา,สมาชิก,จำนวน (บาท)", "2026-12-26 10:00:00,Dara,150.00", "2026-12-26 10:00:00,Sok,100.00"]);
});

test("after the rows: a blank line, the totals under their columns, a blank line, then the summary with the period, each figure and why the file was cut", () => {
  const csv = toCsv(columns, rows, "บาท", {
    totals: { amount: 25_000 },
    totalLabel: "รวม",
    summary: {
      word: "สรุป",
      title: "รายการฝากและถอน",
      period: "วันนี้",
      figures: [
        { key: "deposits", label: "ฝากสำเร็จ", value: 12_500, kind: "baht", sub: "58 รายการ" },
        { key: "margin", label: "อัตรากำไร", value: 0.125, kind: "pct", signed: true },
        { key: "pending", label: "รอตรวจ", value: 3, kind: "int", sub: "ฝาก 2 · ถอน 1" },
        { key: "average", label: "เฉลี่ยต่อคน", value: null, kind: "baht" },
      ],
      cut: "ไฟล์นี้มี 2 แถวแรกจากทั้งหมด 9 แถว",
    },
  });
  expect(lines(csv).slice(3)).toEqual([
    "",
    "รวม,,250.00",
    "",
    "สรุป,รายการฝากและถอน,วันนี้",
    "ฝากสำเร็จ (บาท),125.00,58 รายการ",
    "อัตรากำไร (%),12.50,",
    "รอตรวจ,3,ฝาก 2 · ถอน 1",
    "เฉลี่ยต่อคน (บาท),,",
    "ไฟล์นี้มี 2 แถวแรกจากทั้งหมด 9 แถว",
  ]);
});

test("the totals' word goes in the first column without a total", () => {
  const cols: ReportColumn[] = [
    { key: "n", label: "ครั้ง", kind: "int", total: true },
    { key: "who", label: "สมาชิก", kind: "text" },
  ];
  const csv = toCsv(cols, [{ n: 2, who: "Dara" }], "บาท", { totals: { n: 2 }, totalLabel: "รวม" });
  expect(lines(csv)).toEqual(["ครั้ง,สมาชิก", "2,Dara", "", "2,รวม"]);
});

test("no rows: no totals line; the summary stays", () => {
  const csv = toCsv(columns, [], "บาท", {
    totals: { amount: 0 },
    totalLabel: "รวม",
    summary: { word: "สรุป", title: "รายการฝากและถอน", period: "วันนี้", figures: [{ key: "n", label: "จำนวนรายการ", value: 0, kind: "int" }] },
  });
  expect(lines(csv)).toEqual(["เวลา,สมาชิก,จำนวน (บาท)", "", "สรุป,รายการฝากและถอน,วันนี้", "จำนวนรายการ,0,"]);
});

test("labels, periods and sub-lines that start like a formula never run in a spreadsheet", () => {
  const csv = toCsv(columns, [], "บาท", {
    summary: { word: "สรุป", title: "=HYPERLINK(1)", period: "+1", figures: [{ key: "x", label: "@x", value: 1, kind: "int", sub: "-2" }], cut: "=cmd" },
  });
  expect(lines(csv).slice(1)).toEqual(["", "สรุป,'=HYPERLINK(1),'+1", "'@x,1,'-2", "'=cmd"]);
});

test("numbers carry commas between their thousands, as the screens show them (and are quoted for it), in the rows, the totals and the summary", () => {
  const cols: ReportColumn[] = [
    { key: "amount", label: "จำนวน", kind: "baht", total: true },
    { key: "n", label: "ครั้ง", kind: "int", total: true },
  ];
  const csv = toCsv(cols, [{ amount: 123_456_750, n: 12_345 }, { amount: -150_000, n: 999 }], "บาท", {
    totals: { amount: 123_306_750, n: 13_344 },
    totalLabel: "รวม",
    summary: { word: "สรุป", title: "t", period: "p", figures: [{ key: "x", label: "ฝาก", value: 250_000, kind: "baht" }] },
  });
  expect(lines(csv)).toEqual([
    "จำนวน (บาท),ครั้ง",
    '"1,234,567.50","12,345"',
    '"-1,500.00",999',
    "",
    '"1,233,067.50","13,344"',
    "",
    "สรุป,t,p",
    'ฝาก (บาท),"2,500.00",',
  ]);
});

test("a further table follows the main one and its totals, before the summary: its title, heading and rows, and a line when cut", () => {
  const csv = toCsv(columns, rows, "บาท", {
    totals: { amount: 25_000 },
    totalLabel: "รวม",
    parts: [
      {
        title: "รายการทั้งหมด",
        columns: [
          { key: "name", label: "สมาชิก", kind: "text" },
          { key: "amount", label: "ยอด", kind: "baht" },
        ],
        rows: [{ name: "Dara", amount: -2_500 }],
        cut: "ไฟล์นี้มี 1 แถวแรกจากทั้งหมด 3 แถว",
      },
    ],
    summary: { word: "สรุป", title: "สรุปยอดฝากถอน", period: "วันนี้", figures: [{ key: "n", label: "จำนวนรายการ", value: 3, kind: "int" }] },
  });
  expect(lines(csv).slice(3)).toEqual([
    "",
    "รวม,,250.00",
    "",
    "รายการทั้งหมด",
    "สมาชิก,ยอด (บาท)",
    "Dara,-25.00",
    "ไฟล์นี้มี 1 แถวแรกจากทั้งหมด 3 แถว",
    "",
    "สรุป,สรุปยอดฝากถอน,วันนี้",
    "จำนวนรายการ,3,",
  ]);
});
