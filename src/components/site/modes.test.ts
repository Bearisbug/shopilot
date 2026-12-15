import { describe, expect, it } from "vitest";
import { SITE_COPY } from "./content";
import { demoConversations } from "./demo-data";
import { INITIAL_MODE_SHOPS, TIER_KEYS, allowedTiers, isTierAllowed, setShopTier, type ModeShop } from "./modes";

function byName(shops: readonly ModeShop[], name: string): ModeShop {
  const shop = shops.find((s) => s.name === name);
  if (!shop) throw new Error(`示例里没有店铺 ${name}`);
  return shop;
}

describe("接待档位：哪个平台能选哪几档", () => {
  it("Shopee 店铺可选档位不含自动", () => {
    expect(allowedTiers("Shopee")).toEqual(["off", "shadow", "assist"]);
    expect(isTierAllowed("Shopee", "auto")).toBe(false);
    expect(isTierAllowed("Shopee", "assist")).toBe(true);
  });

  it("TikTok Shop 店铺四档都能选，含自动", () => {
    expect(allowedTiers("TikTok Shop")).toEqual(["off", "shadow", "assist", "auto"]);
    expect(isTierAllowed("TikTok Shop", "auto")).toBe(true);
  });

  it("空值和不认识的档位在任何平台都不能选", () => {
    expect(isTierAllowed("TikTok Shop", "")).toBe(false);
    expect(isTierAllowed("TikTok Shop", "manual")).toBe(false);
    expect(isTierAllowed("Shopee", "")).toBe(false);
  });

  it("中英文案的四档与规则的档位逐个对应", () => {
    for (const locale of ["zh", "en"] as const) {
      expect(SITE_COPY[locale].modes.tiers.map((t) => t.key)).toEqual(TIER_KEYS);
    }
  });
});

describe("接待档位：示例店铺的初始数据", () => {
  it("四家店铺的初始档位：Rumah Ceria 内外辅助，Baan Hom 内辅助外自动，Áo Mộc 内辅助外影子，Toko Rapi 内外辅助", () => {
    expect(INITIAL_MODE_SHOPS.map((s) => [s.name, s.tiers.inHours, s.tiers.afterHours])).toEqual([
      ["Rumah Ceria", "assist", "assist"],
      ["Baan Hom", "assist", "auto"],
      ["Áo Mộc", "assist", "shadow"],
      ["Toko Rapi", "assist", "assist"],
    ]);
  });

  it("每家店铺的初始档位都是它的平台允许的", () => {
    for (const shop of INITIAL_MODE_SHOPS) {
      expect(isTierAllowed(shop.platform, shop.tiers.inHours), `${shop.name} 工作时间内`).toBe(true);
      expect(isTierAllowed(shop.platform, shop.tiers.afterHours), `${shop.name} 工作时间外`).toBe(true);
    }
  });

  it("店铺 id 不重复", () => {
    expect(new Set(INITIAL_MODE_SHOPS.map((s) => s.id)).size).toBe(INITIAL_MODE_SHOPS.length);
  });

  it("店铺名、平台和站点与首屏工作台示例一致（中英两版）", () => {
    for (const locale of ["zh", "en"] as const) {
      const conversations = demoConversations(locale);
      for (const shop of INITIAL_MODE_SHOPS) {
        const conversation = conversations.find((c) => c.shop === shop.name);
        expect(conversation, `${locale} 首屏示例里没有 ${shop.name}`).toBeDefined();
        expect([conversation?.platform, conversation?.market]).toEqual([shop.platform, shop.market]);
      }
    }
  });
});

describe("接待档位：切换", () => {
  it("TikTok Shop 店铺切到自动：只改这家店的这个时段，原数据不变", () => {
    const baanHom = byName(INITIAL_MODE_SHOPS, "Baan Hom");
    const next = setShopTier(INITIAL_MODE_SHOPS, baanHom.id, "inHours", "auto");
    expect(byName(next, "Baan Hom").tiers).toEqual({ inHours: "auto", afterHours: "auto" });
    expect(next.filter((s) => s.id !== baanHom.id)).toEqual(INITIAL_MODE_SHOPS.filter((s) => s.id !== baanHom.id));
    expect(baanHom.tiers).toEqual({ inHours: "assist", afterHours: "auto" });
  });

  it("Shopee 店铺切到影子与关闭都可以", () => {
    const rumah = byName(INITIAL_MODE_SHOPS, "Rumah Ceria");
    const shadow = setShopTier(INITIAL_MODE_SHOPS, rumah.id, "afterHours", "shadow");
    expect(byName(shadow, "Rumah Ceria").tiers).toEqual({ inHours: "assist", afterHours: "shadow" });
    const off = setShopTier(shadow, rumah.id, "inHours", "off");
    expect(byName(off, "Rumah Ceria").tiers).toEqual({ inHours: "off", afterHours: "shadow" });
  });

  it("Shopee 店铺设成自动被拒，保持原值", () => {
    for (const name of ["Rumah Ceria", "Toko Rapi"]) {
      const shop = byName(INITIAL_MODE_SHOPS, name);
      const next = setShopTier(INITIAL_MODE_SHOPS, shop.id, "afterHours", "auto");
      expect(next).toBe(INITIAL_MODE_SHOPS);
      expect(byName(next, name).tiers.afterHours).toBe("assist");
    }
  });

  it("空值（取消选中）和不认识的档位被拒，保持原值", () => {
    const aoMoc = byName(INITIAL_MODE_SHOPS, "Áo Mộc");
    expect(setShopTier(INITIAL_MODE_SHOPS, aoMoc.id, "afterHours", "")).toBe(INITIAL_MODE_SHOPS);
    expect(setShopTier(INITIAL_MODE_SHOPS, aoMoc.id, "afterHours", "manual")).toBe(INITIAL_MODE_SHOPS);
    expect(byName(INITIAL_MODE_SHOPS, "Áo Mộc").tiers.afterHours).toBe("shadow");
  });

  it("不存在的店铺、或档位没变时，原样返回", () => {
    expect(setShopTier(INITIAL_MODE_SHOPS, "no-such-shop", "inHours", "off")).toBe(INITIAL_MODE_SHOPS);
    const baanHom = byName(INITIAL_MODE_SHOPS, "Baan Hom");
    expect(setShopTier(INITIAL_MODE_SHOPS, baanHom.id, "afterHours", "auto")).toBe(INITIAL_MODE_SHOPS);
  });
});
