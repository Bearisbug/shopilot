// 「其他」的聚类建议与突增的归属团队（FLOW-VOC、REQ-OPS-002）：纯计算
import { describe, expect, it } from "vitest";
import { clusterSummaries, similarity, tokens } from "./clusters";
import { defaultTeam } from "./teams";

describe("「其他」的聚类建议：字面相似的总结归一组，结果确定", () => {
  const items = [
    "买家问能不能开发票",
    "买家问可以开发票吗",
    "买家问能不能开发票",
    "买家问能不能退货",
    "买家询问能否开发票",
    "买家问能不能开增值税发票",
    "想换个颜色",
    "问店铺营业时间",
  ].map((summary, i) => ({ id: `s${i}`, summary }));

  it("比字与相邻两字的 Jaccard；标点、空白、大小写、开头的「买家」和问句虚字不算", () => {
    expect(similarity(tokens("Need Invoice!"), tokens("need invoice"))).toBe(1);
    expect(similarity(tokens("买家问能不能开发票"), tokens("开发票"))).toBe(1);
    expect(similarity(tokens("买家问能不能开发票"), tokens("买家问能不能退货"))).toBe(0);
  });

  it("够 3 段才成组；建议名取组里出现最多的一句，一样多取短的；同一输入两次结果一样", () => {
    const r = clusterSummaries(items);
    expect(r).toHaveLength(1);
    expect(r[0].segmentIds).toEqual(["s0", "s1", "s2", "s4", "s5"]);
    expect(r[0]).toMatchObject({ name: "买家问能不能开发票", count: 5 });
    expect(r[0].samples).toEqual(["买家问能不能开发票", "买家问可以开发票吗", "买家询问能否开发票"]);
    expect(clusterSummaries(items)).toEqual(r);
    expect(clusterSummaries(items.slice(6))).toEqual([]);
  });
});

describe("突增交给哪个团队：管理员没改过时按类别名给默认值", () => {
  it("故障、质量、保修给产品；活动、优惠给市场；投诉、纠纷与内置「其他」给客服组长；其余给运营", () => {
    expect(["产品故障", "使用与技术支持", "质量问题", "保修与维修"].map((n) => defaultTeam(n, false))).toEqual(["product", "product", "product", "product"]);
    expect(["活动与优惠咨询", "促销"].map((n) => defaultTeam(n, false))).toEqual(["market", "market"]);
    expect(["投诉", "平台纠纷"].map((n) => defaultTeam(n, false))).toEqual(["cs", "cs"]);
    expect(defaultTeam("其他", true)).toBe("cs");
    expect(["物流查询", "退换货与退款"].map((n) => defaultTeam(n, false))).toEqual(["ops", "ops"]);
  });
});
