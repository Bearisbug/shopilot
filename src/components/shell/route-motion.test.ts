import { describe, expect, it } from "vitest";
import { permissionsFor } from "@/lib/permissions";
import { navModules } from "./nav-modules";
import { routeMotion } from "./route-motion";

const mods = navModules({ permissions: permissionsFor("admin", true), role: "admin" });
const groups = mods.flatMap((m) => m.groups.map((g) => g.href));

describe("routeMotion：换页过渡的方向", () => {
  it("换模块按底栏从左到右：往右 forward，往左 back", () => {
    for (let i = 0; i + 1 < mods.length; i++) {
      expect(routeMotion(mods[i].href, mods[i + 1].href, groups)).toBe("forward");
      expect(routeMotion(mods[i + 1].href, mods[i].href, groups)).toBe("back");
    }
  });
  it("进出搜索页、账号页（不属于模块）交叉淡化", () => {
    expect(routeMotion("/tickets", "/search", groups)).toBe("fade");
    expect(routeMotion("/account/security", "/orders", groups)).toBe("fade");
  });
  it("同模块并列分组交叉淡化，进详情 forward、退回 back", () => {
    expect(routeMotion("/tickets", "/tickets/board", groups)).toBe("fade");
    expect(routeMotion("/orders/invoices", "/orders", groups)).toBe("fade");
    expect(routeMotion("/tickets", "/tickets/t_1", groups)).toBe("forward");
    expect(routeMotion("/tickets/t_1", "/tickets", groups)).toBe("back");
    expect(routeMotion("/shops/connect/shopee", "/shops/connect/shopee/guide", groups)).toBe("forward");
  });
  it("商户设置、接待设置的分组之间不分深浅，交叉淡化", () => {
    expect(routeMotion("/settings", "/settings/notify", groups)).toBe("fade");
    expect(routeMotion("/settings/audit", "/settings", groups)).toBe("fade");
    expect(routeMotion("/reception", "/reception/hours", groups)).toBe("fade");
  });
  it("工作台里开关会话、地址不变时不做过渡", () => {
    expect(routeMotion("/wb", "/wb/c_1", groups)).toBe("none");
    expect(routeMotion("/wb/c_1", "/wb/c_2", groups)).toBe("none");
    expect(routeMotion("/wb/c_2", "/wb", groups)).toBe("none");
    expect(routeMotion("/orders", "/orders", groups)).toBe("none");
  });
  it("进出工作台仍按模块左右滑", () => {
    expect(routeMotion("/wb/c_1", "/tickets", groups)).toBe("forward");
    expect(routeMotion("/tickets", "/wb", groups)).toBe("back");
  });
});
