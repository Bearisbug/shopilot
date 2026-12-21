import { describe, expect, it } from "vitest";
import type { VocTrendPoint } from "@/contracts/voc";
import { whyText } from "./detail-sheet";

const point = (start: string, count: number, rate: number, line: number | null): VocTrendPoint => ({ start, label: start.slice(5), count, rate, line, peers: null });
const measure = { basis: "rate", value: 3.2, base: 1.3, ratio: 2.5, count: 16, n: 5000, interval: null, reliability: "ok", note: null } as const;
const trend = [point("2026-12-07", 14, 2.8, 1.6), point("2026-12-14", 16, 3.2, 2.6)];

describe("whyText：为什么判成突增", () => {
  it("把平时、倍数、段数、连续几周写成一句", () => {
    const text = whyText({ trend, measure, state: "confirm" }, { baseWeeks: ["11-16", "11-23", "11-30", "12-07"].map((d, i) => ({ start: `2026-${d}`, value: [0.8, 0.8, 0.8, 2.8][i], excluded: false })), run: 2 });
    expect(text).toBe("12-14 那周 3.2‰，平时 1.3‰（前 4 周是 0.8、0.8、0.8、2.8），是平时的 2.5 倍，够 2 倍；16 段，够 10 段；连续 2 周达到，所以是「确认突增」。");
  });

  it("已判突增的周单独点出来，只达到一周写成观察中", () => {
    const text = whyText({ trend, measure, state: "observe" }, { baseWeeks: [{ start: "2026-11-30", value: 0.8, excluded: false }, { start: "2026-12-07", value: 2.8, excluded: true }], run: 1 });
    expect(text).toContain("其中 12-07 那周 2.8‰已判突增，不算进平时");
    expect(text).toContain("只有这一周达到，所以是「观察中」，下周再达到就转成确认");
  });

  it("没有突增线时不写", () => {
    expect(whyText({ trend: [point("2026-12-14", 16, 3.2, null)], measure, state: null }, { baseWeeks: [], run: 0 })).toBeNull();
  });
});
