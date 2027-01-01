import { expect, test } from "vitest";
import { chartPick, chartRamp, inkOn, mix } from "./chart-ramp";

const luma = (hex: string) => [1, 3, 5].reduce((n, i, k) => n + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0);

test("只有一类时就是主色", () => expect(chartRamp("#bb4d00", 1)).toEqual(["#bb4d00"]));

test.each(["#bb4d00", "#155dfc", "#008236", "#000", "#e6e8ec"])("%s：从深到浅，每一级都分得开", (base) => {
  for (const n of [2, 3, 5, 6]) {
    const ramp = chartRamp(base, n);
    expect(ramp).toHaveLength(n);
    ramp.forEach((c) => expect(c).toMatch(/^#[0-9a-f]{6}$/));
    for (let i = 1; i < n; i++) expect(luma(ramp[i]) - luma(ramp[i - 1])).toBeGreaterThan(12);
  }
});

test.each(["#bb4d00", "#155dfc", "#008236", "#000", "#e6e8ec"])("%s：暗色从亮到暗，最暗的一级也不会沉进深底", (base) => {
  for (const n of [2, 3, 5, 6]) {
    const ramp = chartRamp(base, n, true);
    for (let i = 1; i < n; i++) expect(luma(ramp[i - 1]) - luma(ramp[i])).toBeGreaterThan(12);
    expect(luma(ramp[n - 1])).toBeGreaterThan(luma("#1e1f22") + 20);
  }
});

test("指定的一组颜色：4 类起按顺序取，3 类以内挑分得开的", () => {
  const six = ["a", "b", "c", "d", "e", "f"];
  expect(chartPick(six, 1)).toEqual(["d"]);
  expect(chartPick(six, 2)).toEqual(["a", "b"]);
  expect(chartPick(six, 3)).toEqual(["a", "d", "f"]);
  expect(chartPick(six, 4)).toEqual(["a", "b", "c", "d"]);
  expect(chartPick(six, 7)).toEqual([...six, "a"]);
});

test("缩写的颜色也能混色、选字色", () => {
  expect(mix("#000", "#ffffff", 0.24)).toBe("#3d3d3d");
  expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
  expect(inkOn("#000")).toBe("#ffffff");
  expect(inkOn("#7bf1a8")).toBe("#000000");
});
