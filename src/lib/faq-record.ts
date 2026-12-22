import type { FaqRecordItem } from "@/contracts/conversations";

// 常见问题记录里不是文字的成员：按平台类型给中文名（类型取自线上近两个月的记录）
const CARD_LABEL: Record<string, string> = {
  item: "商品卡片",
  product: "商品卡片",
  product_new: "商品卡片",
  item_list: "商品卡片",
  variation_card: "商品卡片",
  faq_bot_select_product: "商品卡片",
  item_watch_set_up: "商品卡片",
  order: "订单卡片",
  voucher: "优惠券",
  bot_voucher_product: "优惠券",
  sticker: "表情",
  video: "视频",
  faq_bot_item_video_card: "商品视频",
  faq_bot_authentic_card: "正品说明",
};

/** 一条成员显示成一行文字；productName 查得到时商品卡带上名称 */
export function faqItemText(x: FaqRecordItem, productName?: string | null): string {
  if (x.kind === "product_rcmd") return `[推荐了 ${x.count ?? 0} 个商品]`;
  if (x.kind === "image") return "[图片]";
  if (x.text) return x.text;
  const label = CARD_LABEL[x.rawType ?? ""] ?? "Shopee 卡片消息";
  const detail = x.orderId || productName || x.productId;
  return `[${label}]${detail ? ` ${detail}` : ""}`;
}
