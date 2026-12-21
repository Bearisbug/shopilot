// 今日看板「买家之声这周的变化」：接口带了事项时显示待认领数和最该处理的几件事，没带时照旧列突增。只渲染成静态标记。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TodayVoc } from "@/contracts/today";
import { VocChangePanel } from "./today-voc";

const base: TodayVoc = {
  week: { start: "2026-12-07", end: "2026-12-13" },
  judgedToday: true,
  spikes: [{ key: "c:p", name: "Tiny 2 的连接故障", team: "产品", state: "confirm", rate: 3.2, baseRate: 1.1, ratio: 2.9, count: 16, base: 5.5, href: "/voc?tab=product&spike=c:p" }],
  structure: [{ name: "连接故障", from: 0.08, to: 0.12 }],
  other: { share: 0.08, baseShare: 0.05 },
  href: "/voc",
};
const html = (voc: TodayVoc) => renderToStaticMarkup(createElement(VocChangePanel, { voc }));

describe("今日看板的买家之声", () => {
  it("没带事项：照旧列突增，不出现待认领", () => {
    const out = html(base);
    expect(out).toContain(">突增</h3>");
    expect(out).toContain("Tiny 2 的连接故障");
    expect(out).toContain("3.2‰，前 4 周 1.1‰，×2.9");
    expect(out).toContain('href="/voc?tab=product&amp;spike=c:p"');
    expect(out).not.toContain("待认领");
    expect(out).not.toContain("最该处理的事");
  });

  it("带了事项：待认领数、最多三件事的标题、交给谁、状态，每件链接到事项，「去跟进」到跟进视图", () => {
    const top = [
      { title: "Tiny 2 的连接故障", team: "product", status: "new" as const, href: "/voc?view=follow&item=i1" },
      { title: "全部产品的优惠与活动", team: "market", status: "doing" as const, href: "/voc?view=follow&item=i2" },
      { title: "泰国站的物流查询", team: "运营（阿明）", status: "new" as const, href: "/voc?view=follow&item=i3" },
      { title: "第四件不显示", team: "cs", status: "new" as const, href: "/voc?view=follow&item=i4" },
    ];
    const out = html({ ...base, items: { open: 6, unclaimed: 2 }, top });
    expect(out).toContain(">最该处理的事</h3>");
    expect(out).toContain("待认领 2 件");
    expect(out).toContain("未关闭 6 件");
    expect(out).toContain('href="/voc?view=follow"');
    for (const t of top.slice(0, 3)) {
      expect(out).toContain(t.title);
      expect(out).toContain(`href="${t.href.replace("&", "&amp;")}"`);
    }
    expect(out).toContain("交给产品");
    expect(out).toContain("交给市场");
    expect(out).toContain("交给运营（阿明）");
    expect(out).toContain("待认领</span>");
    expect(out).toContain("处理中");
    expect(out).not.toContain("第四件不显示");
    // 三件事占了突增的位置，突增那一行的倍数不再出现
    expect(out).not.toContain("×2.9");
  });

  it("只带了件数、没有三件事：件数照显示，下面还是突增", () => {
    const out = html({ ...base, items: { open: 1, unclaimed: 0 }, top: [] });
    expect(out).toContain("待认领 0 件");
    expect(out).toContain(">突增</h3>");
    expect(out).toContain("×2.9");
  });
});
