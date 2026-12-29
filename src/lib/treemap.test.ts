import { describe, expect, it } from "vitest";
import { squarify } from "./treemap";

describe("squarify", () => {
  const box = { x: 10, y: 20, w: 600, h: 400 };
  const values = [60, 60, 40, 30, 20, 20, 10];
  const tiles = squarify(values, box);

  it("每块面积和数成正比，加起来铺满", () => {
    tiles.forEach((t, i) => expect(t.w * t.h).toBeCloseTo((values[i] / 240) * 600 * 400, 3));
  });

  it("不出界，互不重叠", () => {
    for (const t of tiles) {
      expect(t.x).toBeGreaterThanOrEqual(10 - 1e-6);
      expect(t.y).toBeGreaterThanOrEqual(20 - 1e-6);
      expect(t.x + t.w).toBeLessThanOrEqual(610 + 1e-6);
      expect(t.y + t.h).toBeLessThanOrEqual(420 + 1e-6);
    }
    tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6).toBe(false)));
  });

  it("没有数时不出错", () => {
    expect(squarify([], box)).toEqual([]);
    expect(squarify([0], box)).toEqual([{ x: 10, y: 20, w: 0, h: 0 }]);
  });
});
