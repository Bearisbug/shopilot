/**
 * 官网文案（REQ-SITE-001）。中文是来源，英文按同一结构翻译，类型保证两边字段一致。
 * 不写客户名称、生产数字与价格。标题里的 \n 是断行的位置，两版行数可以不同。方括号圈出要点亮的几个字。
 */

export type Locale = "zh" | "en";

export const SITE_URL = "https://shopilot.live";
export const LOCALE_PATH: Record<Locale, string> = { zh: "/", en: "/en" };

/** 六个站点各一句买家原话，中英两版共用；译文在 voices.reads，顺序相同 */
export const VOICES = [
  { market: "MY", lang: "ms", said: "Bila barang akan dihantar ya?" },
  { market: "TH", lang: "th", said: "สีนี้ยังมีของอยู่ไหมคะ" },
  { market: "VN", lang: "vi", said: "Shop ơi, áo này còn size L không?" },
  { market: "PH", lang: "fil", said: "Pwede pa po bang palitan ang kulay?" },
  { market: "SG", lang: "en-SG", said: "Can still change address or not ah?" },
  { market: "ID", lang: "id", said: "Kak, paketnya rusak pas sampai." },
] as const;

const zh = {
  htmlLang: "zh-CN",
  meta: {
    title: "Shopilot — Shopee 与 TikTok Shop 多店铺客服工作台",
    description: "Shopilot 把 Shopee 与 TikTok Shop 多店铺、多站点的买家会话汇到一个工作台：买家消息附译文，AI 按店铺设置起草回复并写明依据，客服确认后发出，买家要求真人或 AI 没把握时转给客服。",
    ogLocale: "zh_CN",
    ogImageAlt: "Shopilot：Shopee 与 TikTok Shop 多店铺客服工作台",
  },
  nav: {
    label: "页面导航",
    skip: "跳到正文",
    features: "功能",
    languages: "语言",
    modes: "接待档位",
    knowledge: "知识库",
    orders: "订单售后",
    security: "团队与安全",
    faq: "常见问题",
    login: "登录",
    signup: "注册",
    switch: "切换语言",
  },
  hero: {
    title: "多家店铺，\n一个收件箱。",
    lead: "Shopee 和 TikTok Shop 六个站点的买家消息，汇到一处。",
    signup: "注册商户",
  },
  statement: ["买家不管", "你开了几家店、", "说哪种语言、", "现在是几点。", "他们只想", "有人回。"],
  queue: {
    title: "等得最久的，\n排在最前。",
    body: "所有店铺的待认领会话排成一队，谁等得久先接谁。飞书群里也能直接认领。",
    claim: "认领",
    claimed: "已接走 {n} 位",
    first: "等得最久",
    last: "刚来",
  },
  voices: {
    title: "六种语言，\n读成一种。",
    body: "买家的原话旁边就是中文译文。你写中文，发出去是他们的语言。",
    said: "买家写的",
    read: "你读到的",
    places: ["马来西亚", "泰国", "越南", "菲律宾", "新加坡", "印度尼西亚"],
    tongues: ["马来语", "泰语", "越南语", "菲律宾语", "英语", "印尼语"],
    reads: ["什么时候发货呀？", "这个颜色还有货吗？", "店家，这件还有 L 码吗？", "还能换颜色吗？", "还能改收货地址吗？", "你好，包裹到的时候坏了。"],
  },
  modes: {
    title: "让 AI\n帮到哪一步？",
    body: "每家店单独定。从全靠客服，到 AI 直接回，一共四档。",
    legend: "接待档位",
    nodes: ["AI", "客服", "买家"],
    links: { compare: "对照", draft: "草稿", reply: "回复" },
    tiers: [
      { name: "不接待", ai: "AI 不参与。", you: "客服全部手动回复。" },
      { name: "影子", ai: "AI 在后台写回复，不发给买家。", you: "管理员和组长拿它和客服的回复对照。" },
      { name: "辅助", ai: "AI 写好草稿。", you: "客服采纳或修改后发出。" },
      { name: "自动", ai: "AI 直接回复买家。", you: "遇到转人工条件，客服接手。" },
    ],
    note: "Shopee 店铺最高到辅助，自动只对 TikTok Shop 开放。",
  },
  hours: {
    title: "你下班了，\n灯还亮着。",
    body: "每家店的工作时间内外，各设一档。白天客服接，夜里可以交给\u00a0AI。",
    dial: "一天里的时刻",
    day: { when: "工作时间内", mode: "辅助", who: "AI 写草稿，客服发出。" },
    night: { when: "工作时间外", mode: "自动", who: "AI 直接回复买家。" },
    note: "这里以 9:00 到 18:00 为例，每家店自己定。自动档仅限 TikTok Shop 店铺。",
  },
  knowledge: {
    title: "每一句，\n都有出处。",
    body: "AI 出稿前先查你的资料，依据写在草稿下方。",
    ask: "M 码小了，能换 L 吗？",
    reply: [
      { say: "可以换。", title: "多语言问答", body: "按买家的语言维护。" },
      { say: "L 码宽四厘米。", title: "产品清单", body: "按型号查商品资料。" },
      { say: "我先查一下订单，", title: "经验卡", body: "写明何时查单、转人工或建工单。" },
      { say: "有结果马上告诉你。", title: "会话学习", body: "从好回复中提取，审核后启用。" },
    ],
  },
  handoff: {
    title: "没把握，就交给人。",
    body: "出现下面任何一种情况，AI\u00a0停下，会话回到待认领。",
    triggers: [
      { say: "有[真人]吗？", title: "买家要找真人" },
      { say: "我要[投诉]。", title: "碰到你设的关键词" },
      { say: "大概[可以吧……]", title: "AI 没把握" },
      { say: "破损件，[转人工]。", title: "经验卡写明要转" },
    ],
  },
  orders: {
    title: "订单跟着对话走。",
    body: "买家问到哪一步，就翻到哪一层。",
    layers: [
      { title: "订单与物流", body: "商品、金额和包裹进度。" },
      { title: "取消与退款", body: "申请和平台的截止时间。" },
      { title: "开票", body: "从订单开发票或收据，发给买家。" },
      { title: "售后工单", body: "申请自动建单，到期前提醒。" },
    ],
  },
  security: {
    title: "谁回的，\n查得到。",
    items: [
      { title: "团队角色", body: "区分管理员、组长和员工。" },
      { title: "店铺权限", body: "只处理分到的店铺。" },
      { title: "两步验证", body: "可要求全员开启，登录记录可查。" },
      { title: "操作记录", body: "查到谁认领、转交或回复了会话。" },
      { title: "服务看板", body: "查看首响时间、回复率和转人工原因。" },
      { title: "数据管理", body: "设置保存期限，按买家导出或删除。" },
    ],
    marks: [
      { at: "09:02", what: "买家来信" },
      { at: "09:02", what: "AI 起草" },
      { at: "09:04", what: "认领" },
      { at: "09:05", what: "改后发送" },
      { at: "09:20", what: "转交" },
    ],
  },
  faq: {
    title: "常见问题",
    items: [
      { q: "接入店铺需要准备什么？", a: "在 Shopee 开放平台或 TikTok Shop 开发者平台创建你自己的应用，注册商户后按向导填写应用信息并授权店铺。消息、订单和售后都经平台开放接口收发。" },
      { q: "支持哪些平台和站点？", a: "Shopee 与 TikTok Shop，覆盖马来西亚、泰国、越南、菲律宾、新加坡、印度尼西亚站点。" },
      { q: "Shopee 店铺能让 AI 自动回复吗？", a: "不能。Shopee 平台规则不允许聊天机器人自动回复，Shopee 店铺最高用到辅助档：AI 写草稿，客服确认后发出。自动档目前只对 TikTok Shop 店铺开放。" },
      { q: "AI 什么时候把会话交给客服？", a: "买家要求真人、命中你设置的转人工关键词、AI 没把握，或经验卡写明要转人工时，AI 停下，会话进入待认领。" },
      { q: "工作台是什么语言？", a: "工作台和注册页目前是中文界面。马来语、泰语、越南语、印尼语等买家消息附中文译文，客服的回复发送前译成买家的语言。" },
    ],
  },
  closing: {
    title: "从第一家店开始。",
    lead: "授权店铺，邀请同事一起接待。",
    signup: "注册商户",
    login: "已有账号？登录",
    langNote: "",
  },
  footer: {
    tagline: "Shopee 与 TikTok Shop 多店铺客服工作台",
    copyright: "© 2026 Shopilot",
  },
};

export type SiteCopy = typeof zh;

const en: SiteCopy = {
  htmlLang: "en",
  meta: {
    title: "Shopilot — Customer service workbench for Shopee & TikTok Shop sellers",
    description: "Shopilot brings buyer chats from all your Shopee and TikTok Shop stores and markets into one workbench: buyer messages come with a translation, AI drafts replies under each shop's settings and shows its sources, agents review and send, and chats go to an agent when the buyer asks for a person or the AI isn't sure.",
    ogLocale: "en_US",
    ogImageAlt: "Shopilot: customer service workbench for Shopee & TikTok Shop sellers",
  },
  nav: {
    label: "Page navigation",
    skip: "Skip to content",
    features: "Features",
    languages: "Languages",
    modes: "AI modes",
    knowledge: "Knowledge",
    orders: "Orders",
    security: "Security",
    faq: "FAQ",
    login: "Sign in",
    signup: "Sign up",
    switch: "Change language",
  },
  hero: {
    title: "Every shop.\nOne inbox.",
    lead: "Buyer messages from Shopee and TikTok\u00a0Shop, across six markets, in one place.",
    signup: "Sign up",
  },
  statement: ["Buyers don’t care", "how many shops you run,", "what language you speak,", "or what time it is.", "They just want", "an answer."],
  queue: {
    title: "Longest wait,\nfirst in line.",
    body: "Unclaimed chats from every shop line up by how long the buyer has waited. Your team can claim them from a Feishu group too.",
    claim: "Claim",
    claimed: "{n} claimed",
    first: "Longest wait",
    last: "Just in",
  },
  voices: {
    title: "Six languages,\nread as one.",
    body: "Each message comes with a translation, into Chinese for now. Your reply goes out in the buyer’s language.",
    said: "What they wrote",
    read: "What it says",
    places: ["Malaysia", "Thailand", "Vietnam", "Philippines", "Singapore", "Indonesia"],
    tongues: ["Malay", "Thai", "Vietnamese", "Filipino", "English", "Indonesian"],
    reads: ["When will you ship it?", "Is this color still in stock?", "Hi, do you have this in L?", "Can I still switch colors?", "Can I still change the address?", "Hi, the parcel arrived damaged."],
  },
  modes: {
    title: "How far\nshould AI go?",
    body: "Set it per shop. Four steps, from agents only to AI on its own.",
    legend: "AI mode",
    nodes: ["AI", "Agent", "Buyer"],
    links: { compare: "compare", draft: "draft", reply: "reply" },
    tiers: [
      { name: "Off", ai: "AI stays out.", you: "Agents reply to everything." },
      { name: "Shadow", ai: "AI writes replies in the background and never sends them.", you: "Admins and leads compare them with what agents sent." },
      { name: "Assist", ai: "AI prepares a draft.", you: "Agents accept or edit it, then send." },
      { name: "Auto", ai: "AI replies to the buyer.", you: "An agent takes over when a handoff rule fires." },
    ],
    note: "Shopee shops go up to Assist. Auto is for TikTok Shop only.",
  },
  hours: {
    title: "You clock out.\nThe light stays on.",
    body: "Set each shop twice, for working hours and for after. Agents by day, AI by night if you like.",
    dial: "Time of day",
    day: { when: "Working hours", mode: "Assist", who: "AI drafts, an agent sends." },
    night: { when: "After hours", mode: "Auto", who: "AI replies to the buyer." },
    note: "9:00 to 18:00 is just an example; each shop sets its own. Auto is for TikTok Shop shops only.",
  },
  knowledge: {
    title: "Every answer\nhas a source.",
    body: "AI checks your own material before it writes, and lists what it used under the draft.",
    ask: "The M is too small. Can I swap it for an L?",
    reply: [
      { say: "Yes, you can.", title: "Q&A", body: "Kept in each buyer’s language." },
      { say: "L is 4 cm wider than M.", title: "Products", body: "Looked up by model." },
      { say: "Let me check your order,", title: "Playbook cards", body: "When to check, hand off or open a ticket." },
      { say: "and I’ll get right back to you.", title: "Past chats", body: "Drawn from good replies, reviewed before use." },
    ],
  },
  handoff: {
    title: "Not sure? It hands over.",
    body: "When any of these happens, AI stops and the chat goes back to the queue.",
    triggers: [
      { say: "Is there [a person] here?", title: "The buyer asks for a person" },
      { say: "I want [a refund].", title: "A keyword you set comes up" },
      { say: "It should be fine[, I think…]", title: "AI isn’t sure" },
      { say: "Damaged item: [hand off].", title: "A playbook card says so" },
    ],
  },
  orders: {
    title: "The order comes with the chat.",
    body: "Whatever the buyer asks about is one layer down.",
    layers: [
      { title: "Orders and tracking", body: "Items, totals and where the parcel is." },
      { title: "Cancellations and refunds", body: "Requests with the platform’s deadline." },
      { title: "Invoices", body: "Issued from the order, sent to the buyer." },
      { title: "After-sales tickets", body: "Opened for you, with a reminder before they’re due." },
    ],
  },
  security: {
    title: "Who replied?\nIt’s on record.",
    items: [
      { title: "Roles", body: "Separate admin, lead and agent permissions." },
      { title: "Shop access", body: "Agents only see the shops assigned to them." },
      { title: "Two-step verification", body: "Require it for everyone and review sign-ins." },
      { title: "Audit log", body: "See who claimed, transferred or replied." },
      { title: "Service metrics", body: "Response times, reply rates and handoff reasons." },
      { title: "Data controls", body: "Set retention, export or delete a buyer’s data." },
    ],
    marks: [
      { at: "09:02", what: "Buyer writes" },
      { at: "09:02", what: "AI drafts" },
      { at: "09:04", what: "Claimed" },
      { at: "09:05", what: "Edited and sent" },
      { at: "09:20", what: "Transferred" },
    ],
  },
  faq: {
    title: "Questions",
    items: [
      { q: "What do I need to connect a shop?", a: "Create your own app on the Shopee or TikTok Shop developer platform. After you create a merchant account, a setup guide walks you through entering the app details and authorizing your shops. Messages, orders and after-sales go through the platforms' open APIs." },
      { q: "Which platforms and markets are supported?", a: "Shopee and TikTok Shop, in Malaysia, Thailand, Vietnam, the Philippines, Singapore and Indonesia." },
      { q: "Can AI reply automatically in Shopee shops?", a: "No. Shopee's platform rules don't allow chatbot replies, so Shopee shops go up to Assist: AI writes a draft and an agent sends it. Auto is currently available for TikTok Shop shops only." },
      { q: "When does AI hand a chat to an agent?", a: "When the buyer asks for a person, a handoff keyword you set matches, the AI isn't sure, or a playbook card says to hand off. The AI stops and the chat moves to Unclaimed." },
      { q: "What language is the workbench in?", a: "The workbench and sign-up form are in Chinese for now. Buyer messages in Malay, Thai, Vietnamese, Indonesian and more come with a Chinese translation, and agents' replies are translated into the buyer's language before sending." },
    ],
  },
  closing: {
    title: "Start with one shop.",
    lead: "Connect it, then invite your team.",
    signup: "Create account",
    login: "Sign in",
    langNote: "Sign-up and the workspace are in Chinese.",
  },
  footer: {
    tagline: "Customer service workbench for Shopee & TikTok Shop sellers",
    copyright: "© 2026 Shopilot",
  },
};

export const SITE_COPY: Record<Locale, SiteCopy> = { zh, en };
