import { describe, expect, it } from "vitest";
import { STATUS_GROUP_LABEL, STATUS_GROUPS } from "@/contracts/orders";
import { filterScope } from "./filter-scope";

describe("filterScope", () => {
  it("没选任何筛选时为空", () => {
    expect(filterScope({ platform: "all", status: "all", shopName: null, q: "" })).toEqual([]);
  });

  it("按平台、状态、店铺、搜索词的顺序列出已选条件", () => {
    const g = STATUS_GROUPS[0];
    expect(filterScope({ platform: "tiktok", status: g, shopName: "OBSBOT TH", q: "2611" })).toEqual(["TikTok Shop", STATUS_GROUP_LABEL[g], "OBSBOT TH", "搜索「2611」"]);
  });

  it("只选了部分条件时跳过没选的", () => {
    expect(filterScope({ platform: "shopee", status: "all", shopName: null, q: "Ali" })).toEqual(["Shopee", "搜索「Ali」"]);
  });
});
