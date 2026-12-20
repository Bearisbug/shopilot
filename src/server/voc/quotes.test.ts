// 发到店外的买家原话：遮蔽与挑选（FLOW-VOC、REQ-OPS-002）
import { describe, expect, it } from "vitest";
import { maskText, pickRepresentative } from "./quotes";

const NONE = { names: [], orders: [], phones: [], addresses: [] };

describe("原话遮蔽：已知的整串先换，再按格式兜底", () => {
  it("买家名、收件人、订单号、电话、地址原样出现时换成占位，不分大小写", () => {
    const known = { names: ["Aminah Binti Ali", "aminah88"], orders: ["ORD-SECRET-1"], phones: ["+60 12-345 6789"], addresses: ["No 5, Jalan Ampang"] };
    expect(maskText("I am AMINAH BINTI ALI (aminah88), order ord-secret-1, call +60 12-345 6789, ship to No 5, Jalan Ampang", known)).toBe(
      "I am [买家名] ([买家名]), order [订单号], call [电话], ship to [地址]",
    );
  });

  it("没有已知信息时按格式换邮箱、长订单号、8 位以上的电话、路名地址；日期和短数字不动", () => {
    expect(maskText("mail me a.b@gmail.com", NONE)).toBe("mail me [邮箱]");
    expect(maskText("单号 2412180ABCDEF1 还没到", NONE)).toBe("单号 [订单号] 还没到");
    expect(maskText("tiktok 576543210987654321", NONE)).toBe("tiktok [订单号]");
    expect(maskText("call 012-345 6789 please", NONE)).toBe("call [电话] please");
    expect(maskText("bought on 2026-12-01, 2 pcs, model C2", NONE)).toBe("bought on 2026-12-01, 2 pcs, model C2");
    expect(maskText("send to jalan bukit bintang 12", NONE)).toBe("send to [地址]");
    expect(maskText("地址：人民路88号", NONE)).toBe("地址：[地址]");
  });
});

describe("挑代表性原话：不同买家优先，其次不同平台、市场，同分取较新的", () => {
  const at = (d: number) => new Date(Date.UTC(2026, 11, d));
  const segs = [
    { id: "a", buyerName: "甲", platform: "shopee" as const, market: "MY", startedAt: at(10) },
    { id: "b", buyerName: "甲", platform: "tiktok" as const, market: "TH", startedAt: at(12) },
    { id: "c", buyerName: "乙", platform: "shopee" as const, market: "MY", startedAt: at(11) },
    { id: "d", buyerName: "丙", platform: "tiktok" as const, market: "MY", startedAt: at(9) },
  ];
  it("先取最新的，再取买家和平台都不同的", () => {
    expect(pickRepresentative(segs, 2).map((s) => s.id)).toEqual(["b", "c"]);
    expect(pickRepresentative(segs, 9).map((s) => s.id)).toHaveLength(4);
    expect(pickRepresentative(segs, 0)).toEqual([]);
  });
});
