import type { WallEntry } from "./lens";

/** 资料墙上的字：六种语言的问答和商品资料，全部虚构。三条依据按页面语言换，顺序和「出处」一章的前三类资料一致 */
const EVIDENCE = {
  zh: ["17:00 前付款，当天发出", "超 3 天没发货，建工单", "A12，65 W，保修 12 个月"],
  en: ["Paid before 17:00, ships today", "No parcel after 3 days, open a ticket", "A12, 65 W, 12-month warranty"],
};

const NOTES: WallEntry[] = [
  { text: "什么时候发货？", strong: true }, { text: "下单后 24 小时内发出。" },
  { text: "Bila barang akan dihantar?", strong: true }, { text: "Bayar sebelum 5 petang, dihantar hari yang sama." },
  { text: "ส่งของวันไหนคะ", strong: true }, { text: "ชำระก่อน 17:00 น. จัดส่งวันเดียวกันค่ะ" },
  { text: "Khi nào shop gửi hàng?", strong: true }, { text: "Thanh toán trước 17:00, gửi ngay trong ngày." },
  { text: "尺码 L", strong: true }, { text: "胸围 104 cm，衣长 70 cm，适合 65–75 kg。" },
  { text: "Kapan dikirim, kak?", strong: true }, { text: "Bayar sebelum jam 17.00, dikirim hari itu juga." },
  { text: "面料", strong: true }, { text: "95% 棉，5% 氨纶，30 ℃ 以下手洗。" },
  { text: "Kailan ipapadala?", strong: true }, { text: "Kapag nabayaran bago mag-5 PM, ipapadala sa araw ding iyon." },
  { text: "Can I change the size?", strong: true }, { text: "Yes, before the parcel ships." },
  { text: "买家情绪激动", strong: true }, { text: "先道歉，再转人工。" },
];

export const wallEntries = (lang: string): WallEntry[] => [
  ...NOTES,
  ...EVIDENCE[lang.startsWith("en") ? "en" : "zh"].map((text, i): WallEntry => ({ text, key: i as 0 | 1 | 2 })),
];
