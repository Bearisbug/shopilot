import { describe, expect, it } from "vitest";
import { NAV_TABS } from "./mock";
import { fromHash, type Route, SLUGS, toHash } from "./place";

describe("测试站的地址", () => {
  it("写出去再读回来是同一个地方", () => {
    const places: Route[] = [
      { tab: "dashboard", group: "数据", item: "categories", photo: undefined },
      { tab: "tickets", group: "全部", item: "T-1183", photo: undefined },
      { tab: "wb", group: "我处理中", item: "c2", photo: "h15" },
      { usage: true, tab: "wb", group: "我处理中", item: "c2", photo: undefined },
      { reception: "hours", tab: "tickets", group: "全部", item: undefined, photo: undefined },
      { tab: "wb", group: "他人处理", item: "a/b #1", photo: undefined },
    ];
    for (const p of places) expect(fromHash(toHash(p))).toEqual(p);
    expect(toHash(places[0])).toBe("#dashboard/data/categories");
  });
  it("少写几段用默认，不认识的模块返回空", () => {
    expect(fromHash("#dashboard")).toEqual({ tab: "dashboard" });
    expect(fromHash("#usage")).toEqual({ usage: true, tab: "dashboard" });
    expect(fromHash("#reception")).toEqual({ reception: "modes", tab: "dashboard" });
    expect(fromHash("#reception/types/wb")).toEqual({ reception: "types", tab: "wb" });
    expect(fromHash("#dashboard/nope")).toEqual({ tab: "dashboard" });
    for (const bad of ["", "#", "#toString", "#x/y", "#%E0%A4%A"]) expect(fromHash(bad)).toBeNull();
  });
  it("底栏每个分组都有自己的地址", () => {
    for (const t of NAV_TABS) expect(Object.keys(SLUGS[t.value]).sort()).toEqual([...t.groups].sort());
  });
});
