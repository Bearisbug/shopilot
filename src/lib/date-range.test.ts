import { expect, test } from "vitest";
import { daysIn, monthGrid, monthOf, presetSpan, rowsOf } from "./date-range";

const today = "2026-12-30"; // 星期三

test("预设范围和看板口径一致", () => {
  expect(presetSpan("today", today)).toEqual({ from: today, to: today });
  expect(presetSpan("yesterday", today)).toEqual({ from: "2026-12-29", to: "2026-12-29" });
  expect(presetSpan("7d", today)).toEqual({ from: "2026-12-24", to: today });
  expect(presetSpan("this_week", today)).toEqual({ from: "2026-12-28", to: today });
  expect(presetSpan("this_month", today)).toEqual({ from: "2026-12-01", to: today });
  expect(presetSpan("last_month", "2027-01-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(daysIn(presetSpan("28d", today))).toBe(28);
  expect(daysIn(presetSpan("90d", today))).toBe(90);
});

test("日历从周一排起，跨年的月份连号", () => {
  const dec = monthGrid(monthOf(today));
  expect([dec.year, dec.month, dec.lead, dec.days.length]).toEqual([2026, 12, 1, 31]);
  expect(monthOf("2027-01-01") - monthOf("2026-12-31")).toBe(1);
  expect(monthGrid(monthOf("2026-11-01")).lead).toBe(6);
});

test("范围按行切段，只算落在本月的", () => {
  const dec = monthGrid(monthOf(today));
  expect(rowsOf({ from: "2026-11-20", to: "2026-12-08" }, dec)).toEqual([
    { row: 0, start: 1, end: 6 },
    { row: 1, start: 0, end: 1 },
  ]);
  expect(rowsOf({ from: "2026-10-01", to: "2026-10-05" }, dec)).toEqual([]);
});
