/**
 * 官网「接待档位」示例（PAGE-SITE）的规则与初始数据。店铺与首屏工作台示例同名，全部虚构；
 * 店铺名、平台与站点是数据不是文案，两种语言共用。档位的名称与说明在 content.ts 的 modes.tiers，按 key 对应。
 */
import type { DemoConversation } from "./demo-data";

export type TierKey = "off" | "shadow" | "assist" | "auto";
export type ModeSlot = "inHours" | "afterHours";
export type ModePlatform = DemoConversation["platform"];

export type ModeShop = {
  id: string;
  name: string;
  platform: ModePlatform;
  market: string;
  tiers: Record<ModeSlot, TierKey>;
};

/** 从全人工到全自动的四档，顺序与 content.ts 的 modes.tiers 一致 */
export const TIER_KEYS: readonly TierKey[] = ["off", "shadow", "assist", "auto"];

/** Shopee 平台规则不允许聊天机器人自动回复，Shopee 店铺最高用到辅助档；TikTok Shop 店铺四档都能选 */
export function allowedTiers(platform: ModePlatform): readonly TierKey[] {
  return platform === "Shopee" ? TIER_KEYS.filter((t) => t !== "auto") : TIER_KEYS;
}

export function isTierAllowed(platform: ModePlatform, tier: string): boolean {
  return allowedTiers(platform).some((t) => t === tier);
}

export const INITIAL_MODE_SHOPS: readonly ModeShop[] = [
  { id: "rumah-ceria", name: "Rumah Ceria", platform: "Shopee", market: "MY", tiers: { inHours: "assist", afterHours: "assist" } },
  { id: "baan-hom", name: "Baan Hom", platform: "TikTok Shop", market: "TH", tiers: { inHours: "assist", afterHours: "auto" } },
  { id: "ao-moc", name: "Áo Mộc", platform: "TikTok Shop", market: "VN", tiers: { inHours: "assist", afterHours: "shadow" } },
  { id: "toko-rapi", name: "Toko Rapi", platform: "Shopee", market: "ID", tiers: { inHours: "assist", afterHours: "assist" } },
];

/**
 * 把一家店铺某个时段的档位改成 tier，返回新的店铺列表。
 * 店铺不存在、档位不认识或该平台不能选、档位没变时，原样返回传入的列表。
 */
export function setShopTier(shops: readonly ModeShop[], shopId: string, slot: ModeSlot, tier: string): readonly ModeShop[] {
  const shop = shops.find((s) => s.id === shopId);
  const next = shop && allowedTiers(shop.platform).find((t) => t === tier);
  if (!shop || !next || shop.tiers[slot] === next) return shops;
  const tiers: Record<ModeSlot, TierKey> = { ...shop.tiers, [slot]: next };
  return shops.map((s) => (s.id === shopId ? { ...s, tiers } : s));
}
