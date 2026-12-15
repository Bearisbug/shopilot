/**
 * 官网首屏工作台示例的数据（PAGE-SITE）。店铺、买家、订单全部虚构，不读取任何商户数据。
 * 买家原话保留原语言；译文、界面字样按官网语言给。英文官网里英语买家的消息不附译文，客服写英文也不再附原文。
 */
import type { Locale } from "./content";

/** 首屏可翻译的问句和工作台里的第一条消息共用同一份文案。 */
export const SHIPPING_QUESTION = {
  buyer: "aisyah.h",
  market: "MY",
  ms: "Bila barang akan dihantar ya?",
  zh: "什么时候发货呀？",
  en: "When will my order ship?",
} as const;

export type DemoView = "queue" | "mine" | "team";

export type DemoMessage =
  | { id: string; from: "buyer"; time: string; text: string; translation?: string }
  | { id: string; from: "agent"; time: string; text: string; original?: string; by: string; ai?: boolean; note?: string }
  | { id: string; from: "system"; time: string; text: string };

export type DemoDraft = { text: string; translation?: string; citations: string[]; card?: { title: string; step: number } };

export type DemoOrder = { id: string; status: string; item: string; total: string; tracking: string };

export type DemoConversation = {
  id: string;
  buyer: string;
  platform: "Shopee" | "TikTok Shop";
  market: string;
  shop: string;
  /** 回复发送前译成的语言；空串表示与客服同语言，不翻译 */
  lang: string;
  mode: string;
  view: DemoView;
  owner?: string;
  handoff?: string;
  waited?: string;
  history: string;
  /** 0 未确认、1 售前、2 售中、3 售后 */
  stage: number;
  order?: DemoOrder;
  messages: DemoMessage[];
  draft?: DemoDraft;
};

export function demoConversations(locale: Locale): DemoConversation[] {
  const zh = locale === "zh";
  const t = (a: string, b: string) => (zh ? a : b);
  const you = t("你", "You");
  return [
    {
      id: "c1",
      buyer: SHIPPING_QUESTION.buyer,
      platform: "Shopee",
      market: SHIPPING_QUESTION.market,
      shop: "Rumah Ceria",
      lang: t("马来语", "Malay"),
      mode: t("辅助", "Assist"),
      view: "mine",
      history: t("近 180 天 2 单", "2 orders in 180 days"),
      stage: 2,
      order: { id: "2512140XKQ7M", status: t("已发货", "Shipped"), item: t("亚麻枕套 50×70 cm，2 件", "Linen pillowcase 50×70 cm, 2 pcs"), total: "RM 58.00", tracking: t("12-15 09:20 已揽收", "Dec 15 09:20 picked up") },
      messages: [
        {
          id: "c1m1",
          from: "buyer",
          time: "10:38",
          text: `Hai, saya dah bayar semalam. ${SHIPPING_QUESTION.ms}`,
          translation: t(`你好，我昨天已经付款了，${SHIPPING_QUESTION.zh}`, `Hi, I paid yesterday. ${SHIPPING_QUESTION.en}`),
        },
      ],
      draft: {
        text: "Hai! Pesanan anda sudah dihantar pagi tadi dan sedang dalam perjalanan, anggaran tiba 17–18 Dis. Status penghantaran boleh disemak di halaman pesanan ya.",
        translation: t("你好！你的订单今天上午已经发出，正在运送中，预计 12 月 17–18 日送达。物流进度可以在订单页面查看。", "Hi! Your order shipped this morning and is on its way, expected Dec 17–18. You can track it on the order page."),
        citations: [t("问答「发货时间」", "Q&A “Shipping times”")],
        card: { title: t("买家催发货", "Buyer chasing shipment"), step: 2 },
      },
    },
    {
      id: "c2",
      buyer: "nicha.p",
      platform: "TikTok Shop",
      market: "TH",
      shop: "Baan Hom",
      lang: t("泰语", "Thai"),
      mode: t("自动", "Auto"),
      view: "queue",
      handoff: t("买家要求人工", "Buyer asked for a person"),
      waited: t("买家已等 6 分钟，接待时限 15 分钟", "Buyer has waited 6 min, reply target 15 min"),
      history: t("近 180 天 1 单", "1 order in 180 days"),
      stage: 3,
      order: { id: "2512120R4TPA", status: t("已签收", "Delivered"), item: t("薰衣草香薰蜡烛 200 g，1 件", "Lavender candle 200 g, 1 pc"), total: "฿329.00", tracking: t("12-14 16:05 已签收", "Dec 14 16:05 delivered") },
      messages: [
        { id: "c2m1", from: "buyer", time: "10:31", text: "สวัสดีค่ะ เทียนหอมกลิ่นลาเวนเดอร์มีขนาดใหญ่กว่านี้ไหมคะ", translation: t("你好，薰衣草香薰蜡烛有更大的尺寸吗？", "Hi, does the lavender candle come in a bigger size?") },
        { id: "c2m2", from: "agent", ai: true, by: "AI", time: "10:31", text: "มีค่ะ ขนาด 300 กรัมเลือกได้ในตัวเลือกสินค้าเลยค่ะ", original: t("有的，商品规格里可以选 300 克装。", "Yes, you can pick the 300 g size in the product options.") },
        { id: "c2m3", from: "buyer", time: "10:40", text: "ได้รับของแล้วแต่ฝาแก้วแตกค่ะ ขอคุยกับพนักงานได้ไหมคะ", translation: t("收到货了，但是玻璃盖碎了。可以和工作人员聊吗？", "It arrived but the glass lid is broken. Can I talk to someone?") },
        { id: "c2m4", from: "system", time: "10:40", text: t("AI 转人工：买家要求人工", "Handed to an agent: buyer asked for a person") },
      ],
    },
    {
      id: "c3",
      buyer: "minh.tran",
      platform: "TikTok Shop",
      market: "VN",
      shop: "Áo Mộc",
      lang: t("越南语", "Vietnamese"),
      mode: t("辅助", "Assist"),
      view: "mine",
      history: t("近 180 天没有订单", "No orders in 180 days"),
      stage: 1,
      messages: [{ id: "c3m1", from: "buyer", time: "10:22", text: "Shop ơi, áo này còn size L không ạ? Mình cao 1m68, nặng 60kg.", translation: t("店家，这件还有 L 码吗？我身高 168 厘米，体重 60 公斤。", "Hi, is this shirt still available in L? I'm 168 cm and 60 kg.") }],
      draft: {
        text: "Dạ size L vẫn còn ạ. Với chiều cao 1m68 và cân nặng 60kg, bạn mặc size L là vừa. Bạn chọn phân loại size L khi đặt hàng nhé!",
        translation: t("L 码还有货。身高 168 厘米、体重 60 公斤穿 L 码合适，下单时在规格里选 L 码就可以。", "Size L is in stock. At 168 cm and 60 kg, L will fit. Just pick size L in the options when you order!"),
        citations: [t("问答「尺码怎么选」", "Q&A “Choosing a size”"), t("《尺码表》", "“Size chart”")],
      },
    },
    {
      id: "c4",
      buyer: "rina.s",
      platform: "Shopee",
      market: "ID",
      shop: "Toko Rapi",
      lang: t("印尼语", "Indonesian"),
      mode: t("辅助", "Assist"),
      view: "team",
      owner: "Mei",
      history: t("近 180 天 3 单", "3 orders in 180 days"),
      stage: 2,
      order: { id: "2512141J8WNE", status: t("待发货", "To ship"), item: t("收纳盒三件套，1 套", "Storage box set of 3, 1 set"), total: "Rp 129.000", tracking: t("等待揽收", "Waiting for pickup") },
      messages: [
        { id: "c4m1", from: "buyer", time: "10:12", text: "Kak, bisa ganti alamat pengiriman? Saya salah tulis kecamatan.", translation: t("可以改收货地址吗？我把区写错了。", "Can I change the delivery address? I got the district wrong.") },
        { id: "c4m2", from: "agent", by: "Mei", time: "10:15", text: "Bisa kak. Mohon kirim alamat lengkap yang benar ya, kami bantu ubah sebelum paket dikirim.", original: t("可以的。请把正确的完整地址发给我们，我们在包裹发出前帮你改。", "Sure. Please send the full correct address and we'll change it before the parcel ships.") },
      ],
    },
    {
      id: "c5",
      buyer: "Daniel T.",
      platform: "TikTok Shop",
      market: "SG",
      shop: "Paper & Pine",
      lang: t("英语", ""),
      mode: t("辅助", "Assist"),
      view: "mine",
      history: t("近 180 天 1 单", "1 order in 180 days"),
      stage: 2,
      order: { id: "2512140B2HSC", status: t("已付款", "Paid"), item: t("手账本礼盒，1 套", "Journal gift box, 1 set"), total: "S$ 42.00", tracking: t("等待揽收", "Waiting for pickup") },
      messages: [
        { id: "c5m1", from: "buyer", time: "09:58", text: "Can I add a gift note to my order?", translation: zh ? "我可以给订单加一张礼物留言卡吗？" : undefined },
        { id: "c5m2", from: "agent", by: you, time: "10:02", text: "Of course! Leave your message here and we'll write it on the card before packing.", original: zh ? "当然可以！把留言发在这里，我们打包前写在卡片上。" : undefined },
      ],
    },
  ];
}
