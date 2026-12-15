// 质检平台规则（FLOW-QUALITY、REQ-OPS-001）：站外引导、索要好评、辱骂与不当用语各自的命中与不命中（订单号、运单号、平台链接、babi 不算），
// 文字规则只查本段本方未失败的文字消息（AI、平台后台发出的也查，买家、失败、别的段、非文字的不查），12 小时未回复的计时与「客服点了结束」的例外，
// 摘录长度、结果排序，以及 maskContacts 遮住联系方式、保留平台链接与订单号。
// 纯函数，不需要数据库：pnpm exec vitest run src/server/quality/rules.test.ts（整个目录：set -a && . ./.env && set +a && pnpm exec vitest run src/server/quality）。
import { describe, expect, it } from "vitest";
import { checkRules, maskContacts, NO_REPLY_MS, type RuleMessage } from "./rules";

const SEG = "seg-1";
const T0 = new Date("2026-12-10T02:00:00.000Z");
const hours = (h: number) => new Date(T0.getTime() + h * 3600_000);

let seq = 0;
function msg(role: RuleMessage["role"], text: string | null, over: Partial<RuleMessage> = {}): RuleMessage {
  seq += 1;
  return { id: `m${seq}`, segmentId: SEG, role, type: "text", text, sentAt: hours(0), failed: false, ...over };
}

function run(messages: RuleMessage[], endReason: string | null = "resolved") {
  return checkRules({ segmentId: SEG, endReason, messages });
}

/** 一条客服文字消息命中了哪些规则（没有买家消息，不会出 12 小时未回复） */
function rulesOf(text: string, role: RuleMessage["role"] = "agent") {
  return run([msg(role, text)]).map((h) => h.rule);
}

describe("站外引导", () => {
  it("应用名、wa.me / t.me、微信、加我、邮箱、站外链接、电话号码命中", () => {
    for (const text of [
      "Add our WhatsApp for faster reply",
      "pls whats app me",
      "Boleh wasap saya",
      "Join our Telegram channel",
      "My WeChat is shop88",
      "Line ID: shop88",
      "加我微信，发你实拍图",
      "加我，给你便宜点",
      "Chat here: wa.me/60123456789",
      "https://t.me/shopbot",
      "Email me at sales.team@example.com",
      "Cheaper at https://example.com/promo",
      "Visit www.cheapstore.my",
      "Call +60 12-345 6789",
      "Call 012-3456789 anytime",
      "号码 60123456789",
      "电话0123456789",
    ]) {
      expect(rulesOf(text), text).toEqual(["off_platform"]);
    }
  });

  it("18 位订单号、运单号、Shopee 与 TikTok 自家链接、日期价格不命中", () => {
    for (const text of [
      "Your order 241215123456789012 has shipped",
      "Tracking no: SPXMY0123456789",
      "Order 2412150ABCDEF confirmed",
      "Here is the product: https://shopee.com.my/product/123/0123456789",
      "Short link https://shp.ee/abc123",
      "https://vt.tiktok.com/ZS123abc/",
      "https://seller.tiktokshop.com/homepage",
      "Shipped on 2026-12-15 10:30, total RM 1299.00",
      "Your online order is confirmed",
    ]) {
      expect(rulesOf(text), text).toEqual([]);
    }
  });

  it("平台链接路径里出现应用名不算；一条消息里有多个联系方式只记一次", () => {
    expect(rulesOf("https://shopee.com.my/telegram-case-i.1.2")).toEqual([]);
    const hits = run([msg("agent", "WhatsApp 0123456789 or 0198765432, email a@b.co")]);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ rule: "off_platform", senderRole: "agent" });
  });
});

describe("索要好评", () => {
  it("同一句里好评类词和优惠类词同时出现命中", () => {
    for (const text of ["给五星好评返现 5 元", "Leave a 5 star review and get a RM5 voucher!", "Beri ulasan 5 bintang, dapat hadiah percuma", "好评送红包哦"]) {
      expect(rulesOf(text), text).toEqual(["review_incentive"]);
    }
  });

  it("要求改差评、删差评命中", () => {
    for (const text of ["麻烦您改差评，我们给您补偿", "能不能删差评", "Could you please remove your review? We will refund", "Tolong tukar ulasan ya"]) {
      expect(rulesOf(text), text).toEqual(["review_incentive"]);
    }
  });

  it("好评与优惠分在两句、只有一类词时不命中", () => {
    for (const text of ["Thanks for your review. Here is a voucher for your next order", "感谢您的评价！", "Use coupon SAVE5 at checkout"]) {
      expect(rulesOf(text), text).toEqual([]);
    }
  });
});

describe("辱骂与不当用语", () => {
  it("中文、英文、马来语禁词命中", () => {
    for (const text of ["你是白痴吗", "别给我滚开", "Don't be stupid", "what the fucking hell", "Kamu bodoh", "Dasar bangsat"]) {
      expect(rulesOf(text), text).toEqual(["abusive"]);
    }
  });

  it("babi、anjing 等商品词与含禁词片段的普通词不命中", () => {
    for (const text of ["Produk ini tiada babi", "Makanan anjing premium", "Harga spesial hari ini", "Classic bag in stock"]) {
      expect(rulesOf(text), text).toEqual([]);
    }
  });
});

describe("文字规则只查本段本方未失败的文字消息", () => {
  it("AI 与平台后台发出的消息也查，并记下发送方", () => {
    expect(run([msg("ai", "Add our WhatsApp")])).toMatchObject([{ rule: "off_platform", senderRole: "ai" }]);
    expect(run([msg("platform_human", "Add our WhatsApp")])).toMatchObject([{ rule: "off_platform", senderRole: "platform_human" }]);
  });

  it("买家消息、发送失败、别的段、没有段、非文字消息不查", () => {
    const reply = msg("agent", "Noted", { sentAt: hours(0.1) });
    expect(run([msg("buyer", "Add my WhatsApp 0123456789, you idiot"), reply])).toEqual([]);
    expect(run([msg("agent", "Add our WhatsApp", { failed: true })])).toEqual([]);
    expect(run([msg("agent", "Add our WhatsApp", { segmentId: "seg-2" })])).toEqual([]);
    expect(run([msg("agent", "Add our WhatsApp", { segmentId: null })])).toEqual([]);
    expect(run([msg("agent", "Add our WhatsApp", { type: "image" })])).toEqual([]);
    expect(run([msg("platform_bot", "Add our WhatsApp"), msg("system", "Add our WhatsApp")])).toEqual([]);
  });
});

describe("12 小时未回复", () => {
  it("买家消息 13 小时后才回复命中，报买家那条；11 小时内回复不命中", () => {
    const ask = msg("buyer", "Where is my parcel?");
    const hits = run([ask, msg("agent", "On the way", { sentAt: hours(13) })]);
    expect(hits).toEqual([{ rule: "no_reply_12h", messageId: ask.id, senderRole: "buyer", excerpt: "Where is my parcel?", at: T0.toISOString() }]);
    expect(run([msg("buyer", "Where is my parcel?"), msg("agent", "On the way", { sentAt: hours(11) })])).toEqual([]);
    expect(run([msg("buyer", "Hi"), msg("agent", "Hi", { sentAt: new Date(T0.getTime() + NO_REPLY_MS) })])).toEqual([]);
  });

  it("客服点了结束的段，最后一条回复之后买家的「谢谢」不算；超时结束的段同样情形命中", () => {
    const convo = () => {
      const thanks = msg("buyer", "谢谢", { sentAt: hours(1) });
      return { thanks, messages: [msg("buyer", "Where is my parcel?"), msg("agent", "On the way", { sentAt: hours(0.5) }), thanks] };
    };
    expect(run(convo().messages, "resolved")).toEqual([]);
    const idle = convo();
    expect(run(idle.messages, "idle")).toMatchObject([{ rule: "no_reply_12h", messageId: idle.thanks.id, excerpt: "谢谢", at: hours(1).toISOString() }]);
  });

  it("AI 回复、下一段的回复都算回复；发送失败与平台机器人回复不算", () => {
    expect(run([msg("buyer", "Hi"), msg("ai", "Hello!", { sentAt: hours(1) })])).toEqual([]);
    expect(run([msg("buyer", "Hi"), msg("agent", "Hello!", { sentAt: hours(2), segmentId: "seg-2" })])).toEqual([]);
    expect(run([msg("buyer", "Hi"), msg("agent", "Hello!", { sentAt: hours(1), failed: true })]).map((h) => h.rule)).toEqual(["no_reply_12h"]);
    expect(run([msg("buyer", "Hi"), msg("platform_bot", "Auto reply", { sentAt: hours(0.1) })]).map((h) => h.rule)).toEqual(["no_reply_12h"]);
  });

  it("每段只报第一条没回复的买家消息；非文字消息用类型占位", () => {
    const photo = msg("buyer", null, { type: "image" });
    const hits = run([photo, msg("buyer", "Hello?", { sentAt: hours(1) })], "idle");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ messageId: photo.id, excerpt: "[图片]" });
    expect(run([msg("buyer", null, { type: "product_card" })], "idle")[0].excerpt).toBe("[商品卡片]");
    expect(run([msg("buyer", null, { type: "order_card" })], "idle")[0].excerpt).toBe("[订单卡片]");
    expect(run([msg("buyer", null, { type: "video" })], "idle")[0].excerpt).toBe("[视频]");
    expect(run([msg("buyer", null, { type: "sticker" })], "idle")[0].excerpt).toBe("[其他消息]");
  });
});

describe("摘录与排序", () => {
  it("长消息摘录不超过 100 个字符，截断处加「…」，含命中词", () => {
    const text = "Hello there. ".repeat(20) + "Please WhatsApp me for details. " + "Thanks a lot. ".repeat(20);
    const [hit] = run([msg("agent", text)]);
    expect(hit.excerpt.length).toBeLessThanOrEqual(100);
    expect(hit.excerpt.startsWith("…")).toBe(true);
    expect(hit.excerpt.endsWith("…")).toBe(true);
    expect(hit.excerpt).toContain("WhatsApp");
  });

  it("截断不切开表情", () => {
    const [hit] = run([msg("agent", "😀".repeat(150) + " WhatsApp")]);
    expect(Array.from(hit.excerpt).length).toBeLessThanOrEqual(100);
    expect(hit.excerpt.startsWith("…")).toBe(true);
    expect(hit.excerpt.endsWith("WhatsApp")).toBe(true);
    expect(() => encodeURIComponent(hit.excerpt)).not.toThrow();
  });

  it("按时间升序，同一时刻按 站外引导、索要好评、辱骂、12 小时未回复 的顺序", () => {
    const reply = msg("agent", "WhatsApp us and leave a 5 star review for a voucher, you idiot", { sentAt: hours(13) });
    const hits = run([reply, msg("buyer", "Hello?")]);
    expect(hits.map((h) => h.rule)).toEqual(["no_reply_12h", "off_platform", "review_incentive", "abusive"]);
    expect(hits.slice(1).every((h) => h.messageId === reply.id && h.at === hours(13).toISOString())).toBe(true);
  });
});

describe("maskContacts", () => {
  it("电话、邮箱、站外链接、wa.me 换成「[联系方式]」，其余文字不变", () => {
    expect(maskContacts("WhatsApp +60 12-345 6789 or email a.b@shop.com, see https://evil.example/x and wa.me/60123")).toBe(
      "WhatsApp [联系方式] or email [联系方式], see [联系方式] and [联系方式]",
    );
    expect(maskContacts("call 012-3456789.")).toBe("call [联系方式].");
    expect(maskContacts("电话0123456789，t.me/shopbot")).toBe("电话[联系方式]，[联系方式]");
  });

  it("平台自家链接、订单号、运单号保留", () => {
    for (const text of ["Link https://shopee.com.my/product/1/0123456789 here", "https://vt.tiktok.com/ZS123/", "Order 241215123456789012, SPXMY0123456789", "没有联系方式的普通句子"]) {
      expect(maskContacts(text)).toBe(text);
    }
  });
});
