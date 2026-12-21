// 回答里的站内链接对账：抄错的编号按链接文字找回，找不到就只留文字。
import { describe, expect, it } from "vitest";
import { fixLinks, linksIn } from "./links";

const result = {
  counts: { 待发货: 13 },
  orders: [
    { id: "a1", orderNo: "VD0000001283", buyer: "Paolo Garcia", link: "/orders?order=11111111-1111-1111-1111-111111111111" },
    { id: "a2", orderNo: "VD0000001280", buyer: "Maria Santos", link: "/orders?order=22222222-2222-2222-2222-222222222222" },
  ],
};
const known = linksIn(result);

describe("回答里的链接对账", () => {
  it("工具结果里的链接原样保留，页面、筛选链接不检查", () => {
    const t = "见 [VD0000001283](/orders?order=11111111-1111-1111-1111-111111111111)，去 [买家之声](/voc?weeks=4)";
    expect(fixLinks(t, known)).toBe(t);
  });

  it("编号抄错：按链接文字里的订单号找回原链接", () => {
    expect(fixLinks("最早的是 [VD0000001283](/orders?order=11111111-1111-1111-1111-999999999999)。", known)).toBe("最早的是 [VD0000001283](/orders?order=11111111-1111-1111-1111-111111111111)。");
  });

  it("找不回或对上多条：去掉链接只留文字", () => {
    expect(fixLinks("[订单 X](/orders?order=33333333-3333-3333-3333-333333333333) 和 [两张单](/wb/44444444-4444-4444-4444-444444444444)", known)).toBe("订单 X 和 两张单");
    expect(fixLinks("[VD0000001283 与 VD0000001280](/orders?order=0)", known)).toBe("VD0000001283 与 VD0000001280");
  });

  it("链接文字是页面名、地址却是别的页面：改成文字说的页面", () => {
    expect(fixLinks("到 [店铺与连接](/reception) 重新授权", known)).toBe("到 [店铺与连接](/shops) 重新授权");
    expect(fixLinks("去「[接待设置页](/shops)」", known)).toBe("去「[接待设置页](/reception)」");
    expect(fixLinks("[发票记录](/orders)", known)).toBe("[发票记录](/orders/invoices)");
  });

  it("页面名和地址对得上，或地址是那个页面下更深的路径：不动", () => {
    const t = "[店铺与连接](/shops)、[接待设置](/reception/hours)、[买家之声](/voc?weeks=4)、[知识库](/reception/knowledge?tab=cards)、[订单](/orders/invoices)";
    expect(fixLinks(t, known)).toBe(t);
  });

  it("链接文字不是页面名：不按页面改", () => {
    const t = "[待认领的会话](/wb?view=queue)、[店铺与连接的授权](/reception)";
    expect(fixLinks(t, known)).toBe(t);
  });
});
