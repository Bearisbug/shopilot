// 买家之声三个小图（迷你折线、哑铃、左右分叉条）渲染出的关键属性与无数据分支。只渲染成静态标记，不开浏览器。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DIVERGING, DivergingBar, DivergingLegend, divergingReach } from "./diverging-bar";
import { Dumbbell } from "./dumbbell";
import { Sparkline, type SparkPoint } from "./sparkline";

const html = (node: React.ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, node));
const rate = (v: number) => `${v.toFixed(1)}‰`;
const points = (values: Array<number | null>): SparkPoint[] => values.map((value, i) => ({ label: `12-${String(i + 1).padStart(2, "0")}`, value }));
const count = (text: string, part: string) => text.split(part).length - 1;

describe("迷你折线", () => {
  it("一条 2px 的线，最后一个点加大；逐周的数写在读屏文字里", () => {
    const out = html(createElement(Sparkline, { points: points([1, 2, 1.5, 4]), format: rate, name: "Tiny 2 的连接故障近 4 周问题率" }));
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Tiny 2 的连接故障近 4 周问题率：12-01 1.0‰，12-02 2.0‰，12-03 1.5‰，12-04 4.0‰"');
    expect(out).toContain('stroke-width="2"');
    expect(count(out, "<path")).toBe(1);
    expect(count(out, "<circle")).toBe(1);
    expect(out).toContain('r="4"');
    expect(out).not.toContain("stroke-dasharray");
    // 四个点连成一段：一个 M 三个 L
    const d = /<path d="([^"]+)"/.exec(out)?.[1] ?? "";
    expect([count(d, "M"), count(d, "L")]).toEqual([1, 3]);
  });

  it("给了突增线就多一条灰色虚线，读屏文字里带上", () => {
    const out = html(createElement(Sparkline, { points: points([1, 2, 4]), line: 2.2, format: rate, name: "问题率" }));
    expect(out).toContain('stroke-dasharray="3 3"');
    expect(out).toContain("；突增线 2.2‰");
  });

  it("中间缺数的周断开，不连成直线；最后一个点落在最后一个有数的周", () => {
    const out = html(createElement(Sparkline, { points: points([1, null, 3, 2, null]), format: rate, name: "问题率" }));
    const d = /<path d="([^"]+)"/.exec(out)?.[1] ?? "";
    expect([count(d, "M"), count(d, "L")]).toEqual([2, 1]);
    expect(out).toContain("12-02 —");
    const cx = Number(/<circle cx="([^"]+)"/.exec(out)?.[1]);
    expect(cx).toBeCloseTo(5 + (3 * 86) / 4, 1);
  });

  it("不足两个点不画图：一个点写出那个数，没有点写「没有数据」", () => {
    const one = html(createElement(Sparkline, { points: points([null, 2.5, null]), format: rate, name: "问题率" }));
    expect(one).not.toContain("<svg");
    expect(one).toContain("2.5‰");
    const none = html(createElement(Sparkline, { points: points([null, null]), format: rate, name: "问题率" }));
    expect(none).not.toContain("<svg");
    expect(none).toContain("没有数据");
    expect(html(createElement(Sparkline, { points: [], format: rate, name: "问题率" }))).toContain("没有数据");
  });

  it("全是 0 时照画一条贴底的线，不除以 0", () => {
    const out = html(createElement(Sparkline, { points: points([0, 0, 0]), format: rate, name: "问题率" }));
    expect(out).toContain("<svg");
    expect(out).not.toContain("NaN");
  });
});

describe("哑铃图", () => {
  it("平时和本周两个点按同一组的最大值定位，连线从小的那头画到大的那头", () => {
    const up = html(createElement(Dumbbell, { base: 1, now: 3, max: 4, label: "平时 1.0‰，本周 3.0‰" }));
    expect(up).toContain('role="img"');
    expect(up).toContain('aria-label="平时 1.0‰，本周 3.0‰"');
    expect(up).toContain("left:25%;width:calc(75% - 25%)");
    expect(count(up, "rounded-full")).toBe(2);
    const down = html(createElement(Dumbbell, { base: 3, now: 1, max: 4, label: "降了" }));
    expect(down).toContain("left:25%;width:calc(75% - 25%)");
    expect(down).toContain('style="left:75%"');
  });

  it("超过最大值的点停在最右；全是 0 时两个点都在最左，不除以 0", () => {
    expect(html(createElement(Dumbbell, { base: 2, now: 9, max: 4, label: "超了" }))).toContain('style="left:100%"');
    const zero = html(createElement(Dumbbell, { base: 0, now: 0, max: 0, label: "没有" }));
    expect(zero).toContain("left:0%;width:calc(0% - 0%)");
    expect(zero).not.toContain("NaN");
  });
});

describe("左右分叉条", () => {
  it("以「问」为中心：左边抱怨、右边夸，三个数写在读屏文字里", () => {
    const out = html(createElement(DivergingBar, { complain: 6, ask: 4, praise: 2, max: 8 }));
    expect(out).toContain('aria-label="抱怨 6 次，问 4 次，夸 2 次"');
    // 抱怨 6÷8、夸 2÷8，问的 4 次左右各一半（2÷8）
    expect(out).toContain("width:calc(37.5% * 2)");
    expect(count(out, "width:calc(12.5% * 2)")).toBe(3);
    expect(count(out, DIVERGING.complain)).toBe(1);
    expect(count(out, DIVERGING.praise)).toBe(1);
    expect(count(out, DIVERGING.ask)).toBe(2);
  });

  it("哪一段是 0 就不画哪一段；全是 0 只剩中线", () => {
    const noComplain = html(createElement(DivergingBar, { complain: 0, ask: 2, praise: 5, max: 6 }));
    expect(noComplain).not.toContain(DIVERGING.complain);
    expect(noComplain).toContain(DIVERGING.praise);
    const zero = html(createElement(DivergingBar, { complain: 0, ask: 0, praise: 0, max: 0 }));
    expect(zero).toContain('aria-label="抱怨 0 次，问 0 次，夸 0 次"');
    expect([DIVERGING.complain, DIVERGING.ask, DIVERGING.praise].some((c) => zero.includes(c))).toBe(false);
    expect(zero).not.toContain("width:calc");
    expect(zero).not.toContain("NaN");
  });

  it("一侧的长度是这一侧的数加上「问」的一半；图例三项", () => {
    expect(divergingReach({ complain: 6, ask: 4, praise: 2 })).toBe(8);
    expect(divergingReach({ complain: 1, ask: 0, praise: 5 })).toBe(5);
    expect(divergingReach({ complain: 0, ask: 0, praise: 0 })).toBe(0);
    const legend = renderToStaticMarkup(createElement(DivergingLegend));
    expect(["抱怨", "问有没有、怎么用", "夸"].every((x) => legend.includes(x))).toBe(true);
  });
});
