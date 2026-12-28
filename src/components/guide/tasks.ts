// 新手指南的清单项（REQ-GUIDE-001）：员工、组长、管理员各自的标题、一句它带来什么、「带我去」先到哪个地址、再高亮哪些元素，和按角色变的几句文案。
// 是否完成由服务端按真实数据判定（src/server/guide/service.ts），这里不判。
// 引导目标都用 data-tour 标在真实元素上，一个元素可以标几个名字（空格分开）；同名标了宽屏、窄屏两个元素时，取画出来的那个。
import type { GuideTaskId } from "@/contracts/guide";
import type { Role } from "@/lib/permissions";
import type { TourStep } from "./tour-types";

export const tour = (name: string) => `[data-tour~="${name}"]`;

/** 引导开始时的位置：当前路径、会话列表分组，和某个目标此刻是否已在屏上 */
export type Where = { pathname: string; view: string | null; has: (name: string) => boolean };

export type GuideTask = {
  id: GuideTaskId;
  title: string;
  /** 展开时标题下的一句：做了这件事能得到什么 */
  body: string;
  /** 展开时的第二句：清单按真实数据打勾，这里写做到什么才算（只走完引导不算） */
  doneWhen: string;
  /** 「带我去」：要先去的地址（已在合适的位置时不跳）和要走的几步 */
  tour: (at: Where) => { href?: string; steps: TourStep[] };
};

/** 点开列表里第一条会话 */
function openFirst(missing: string): TourStep {
  return { id: "open", target: tour("wb-first-row"), title: "点开这条会话", body: "最上面这条等得最久，先处理它。", side: "right", advance: "click", emptyWhen: tour("wb-list-empty"), missing };
}

/** 已经打开了会话且目标就在屏上时直接指它；否则先去对应分组、点开第一条 */
function inConversation(at: Where, target: string, view: string, missing: string, step: TourStep) {
  if (at.pathname.startsWith("/wb/") && at.has(target)) return { steps: [step] };
  return { href: `/wb?view=${view}`, steps: [openFirst(missing), step] };
}

const AGENT_TASK_LIST: GuideTask[] = [
  {
    id: "claim",
    title: "认领一条待处理会话",
    body: "认领后会话归你，同事不会重复回复。",
    doneWhen: "认领任意一条会话后自动打勾。",
    tour: (at) =>
      inConversation(at, "wb-claim", "queue", "现在没有待认领的会话。买家发来咨询、需要人接手时，会出现在「待认领」里。", {
        id: "claim",
        target: tour("wb-claim"),
        title: "点「认领」",
        body: "认领后就能直接回复。有 AI 草稿时，按「认领并发送」也算。",
        advance: "click",
        missing: "这条会话已经有人在处理了。回到「待认领」换一条试试。",
        nextLabel: "先不做",
      }),
  },
  {
    id: "draft",
    title: "看 AI 草稿，发出一条回复",
    body: "AI 先起草，你看一眼就能发，省得从头打字。",
    doneWhen: "发出一条 AI 草稿（直接发或改后发）后自动打勾。",
    tour: (at) =>
      inConversation(at, "wb-draft", "ai", "现在没有等你审的 AI 草稿。店铺开了草稿模式、买家来消息后就会有。", {
        id: "draft",
        target: tour("wb-draft"),
        title: "先读一遍草稿",
        body: "没问题点「发送草稿」；要改就点「改后发送」，改完再发。",
        side: "top",
        missing: "这条会话现在没有待审的草稿。到「AI 草稿」里换一条试试。",
        advance: "click",
        nextLabel: "先不做",
      }),
  },
  {
    id: "quick_reply",
    title: "用「/」插入一条快捷回复",
    body: "常用的话存成快捷回复，打个 / 就能插进来。",
    doneWhen: "用「/」插入快捷回复并发送后自动打勾。",
    tour: (at) =>
      inConversation(at, "wb-composer", "mine", "你手上还没有处理中的会话。先认领一条，再回来试。", {
        id: "composer",
        target: tour("wb-composer"),
        title: "在输入框里打 /",
        body: "弹出快捷回复后选一条，插进来可以再改，然后发送。",
        side: "top",
        missing: "这条会话现在不能回复。换一条你处理中的会话试试。",
        advance: "click",
        nextLabel: "先不做",
      }),
  },
  {
    id: "orders",
    title: "在右栏查看买家的订单",
    body: "买家问物流、退款时，订单就在旁边，不用切页面。",
    doneWhen: "跟着引导看到订单区后打勾。",
    tour: (at) => {
      // 宽屏的右栏订单区与窄屏的买家名按钮只会显示一个
      const step: TourStep = {
        id: "orders",
        target: `${tour("wb-orders")}, ${tour("wb-buyer-toggle")}`,
        title: "买家的订单在这里",
        body: "状态、物流、售后都能看，点订单号看详情。屏幕窄时点买家名打开。",
        side: "left",
        advance: "click",
      };
      if (at.pathname.startsWith("/wb/")) return { steps: [step] };
      return { href: "/wb?view=mine", steps: [openFirst("你手上还没有处理中的会话。先认领一条，再来看订单。"), step] };
    },
  },
  {
    id: "learn",
    title: "提交一段对话给 AI 学习",
    body: "处理得好的对话交给 AI，它会整理成经验卡，下次大家都能用。",
    doneWhen: "提交一段学习，或确认一张「待我确认」的卡后自动打勾。",
    tour: (at) =>
      inConversation(at, "wb-learn", "mine", "你手上还没有处理中的会话。处理完一段后再提交学习。", {
        id: "learn",
        target: tour("wb-learn"),
        title: "点「提交学习」",
        body: "勾选能说明这次怎么处理的消息，写句备注再提交。屏幕窄时在「更多操作」里。",
        advance: "click",
        nextLabel: "先不做",
      }),
  },
  {
    id: "quality",
    title: "看一眼「我的质检」",
    body: "组长每周抽查几段你的回复，结果和建议都在这里。",
    doneWhen: "有质检结果时点「我知道了」，还没有结果时走完引导就打勾。",
    tour: (at) => ({
      href: at.pathname === "/quality" ? undefined : "/quality",
      steps: [
        { id: "mine", target: tour("quality-mine"), title: "这里是你的质检结果", body: "组长复核过的会话会列在这里，答得好不好、该怎么改都有说明。" },
        { id: "read", target: tour("quality-read"), title: "看完点「我知道了」", body: "组长就知道你看过了。", advance: "click", nextLabel: "先不做", wait: 800 },
      ],
    }),
  },
];

/** 已经在这个页面（和页签）上就不跳，免得丢掉页面上的筛选 */
const goTo = (at: Where, href: string) => (at.pathname === href ? undefined : href);

const LEAD_TASK_LIST: GuideTask[] = [
  {
    id: "lead_scope",
    title: "确认你负责的店铺和组员",
    body: "会话、工单和质检都只给你看负责店铺的。店铺少了，找管理员补。",
    doneWhen: "跟着引导看完店铺和组员后打勾。",
    tour: (at) => ({
      href: at.has("board-shops") ? undefined : "/dashboard",
      steps: [
        { id: "shops", target: tour("board-shops"), title: "你负责的店铺在这里", body: "每家店今天接了多少、还有几条在等回复。少了哪家，找管理员分配。", side: "top" },
        { id: "people", target: tour("board-team"), title: "组员按人列在这里", body: "「现在」看谁手上积着没回的，「本月」看每个人的考核和表现。", side: "top" },
      ],
    }),
  },
  {
    id: "lead_assign",
    title: "把一条会话分给组员",
    body: "先认领再转交，买家不会没人管，也不会两个人同时回。",
    doneWhen: "把任意一条会话转交或改派给同事后自动打勾。",
    tour: (at) => {
      const transfer: TourStep = {
        id: "transfer",
        target: tour("wb-transfer"),
        title: "转交给组员",
        body: "点这个按钮，选一位负责这家店的同事。屏幕窄时在「更多操作」里。",
        advance: "click",
        nextLabel: "先不做",
        missing: "这条会话现在不能转交。回到「待认领」换一条试试。",
      };
      if (at.pathname.startsWith("/wb/") && at.has("wb-transfer")) return { steps: [transfer] };
      return {
        href: "/wb?view=queue",
        steps: [
          openFirst("现在没有待认领的会话。要改派组员手上的会话，到「他人处理中」点开一条，再点转交。"),
          { id: "claim", target: tour("wb-claim"), title: "先点「认领」", body: "处理中的会话才能转交，所以先认领到自己名下。", advance: "click", nextLabel: "先不做", missing: "这条会话已经有人在处理了。回到「待认领」换一条试试。" },
          transfer,
        ],
      };
    },
  },
  {
    id: "lead_review",
    title: "审核一条问答或经验卡",
    body: "AI 整理出的内容，你通过后才会用来回复买家。",
    doneWhen: "通过或驳回一条后自动打勾；现在没有要审的，看完引导就打勾。",
    tour: () => ({
      href: "/knowledge?tab=review",
      steps: [
        { id: "lanes", target: tour("kb-review-lanes"), title: "要审的都在这里", body: "先看「要你处理」；「抽查」是客服确认过、抽给你看的卡。" },
        { id: "item", target: tour("kb-review-item"), title: "处理这一条", body: "候选问答可以直接通过、改后通过或驳回；学习任务点开再定。", advance: "click", nextLabel: "先不做", wait: 1500 },
      ],
    }),
  },
  {
    id: "lead_check",
    title: "处理知识库检查里的一条",
    body: "缺外语版的问答、没人用的经验卡、重复的内容都列在「检查」里。",
    doneWhen: "补外语版、改、合并或下架一条，或提交一次修改后自动打勾；现在没有重复内容要处理的，看完引导就打勾。",
    tour: () => ({
      href: "/knowledge?tab=check",
      steps: [
        { id: "blocks", target: tour("kb-check-blocks"), title: "要检查的分三类", body: "语种覆盖、经验卡使用、重复内容，点一类看明细。" },
        { id: "gaps", target: tour("kb-check-gaps"), title: "先补用得最多的几条", body: "勾上排在前面的，让 AI 各补一版。写好后要有人看过才生效。", side: "top", advance: "click", nextLabel: "先不做", wait: 1500 },
      ],
    }),
  },
  {
    id: "lead_quality",
    title: "复核一段质检",
    body: "每周一抽上周的会话给你看，答得不对的写清楚该怎么改。",
    doneWhen: "保存一次复核后自动打勾；现在没有要复核的，看完引导就打勾。",
    tour: () => ({
      // 近 4 周都列出来：和是否还有要复核的同一个范围
      href: "/quality?weeks=4",
      steps: [
        { id: "list", target: tour("quality-review"), title: "抽到的会话在这里", body: "「待复核」是还没看的，看完一段少一段。" },
        { id: "row", target: tour("quality-review-row"), title: "点开这一段", body: "能看到会话原文和 AI 的初判。", side: "right", advance: "click", wait: 1500 },
        { id: "form", target: tour("quality-review-form"), title: "选结论，点「保存复核」", body: "答错的要写说明，被抽到的客服会看到。", side: "left", advance: "click", nextLabel: "先不做", wait: 3000 },
      ],
    }),
  },
  {
    id: "lead_dashboard",
    title: "看一眼数据",
    body: "每天花一分钟，知道回得快不快、买家在问什么。",
    doneWhen: "跟着引导看完后打勾。",
    tour: (at) => ({
      href: at.has("dash-kpis") ? undefined : "/dashboard?tab=data",
      steps: [
        { id: "kpis", target: tour("dash-kpis"), title: "先看这四个数", body: "AI 独立解决、人工首响、12 小时回复率、转人工，只算你负责的店铺。" },
        { id: "issues", target: tour("dash-issues"), title: "再看买家在问什么", body: "问得多、转人工多的问题，先补进知识库。", side: "top" },
      ],
    }),
  },
];

const ADMIN_TASK_LIST: GuideTask[] = [
  {
    id: "admin_shop",
    title: "接入第一家店铺",
    body: "接入后买家消息进工作台，后面几项才用得上。",
    doneWhen: "有一家店铺接入成功后自动打勾。",
    tour: (at) => ({
      href: goTo(at, "/shops"),
      steps: [{ id: "connect", target: tour("shops-connect"), title: "从这里接入", body: "选 Shopee 或 TikTok，按向导填应用凭证，再让店铺授权。", advance: "click", nextLabel: "先不做" }],
    }),
  },
  {
    id: "admin_team",
    title: "邀请成员，定范围和权限",
    body: "组长和员工只看得到自己负责的店铺，每个模块能做什么也能按人调。",
    doneWhen: "有组长或员工分到店铺，或发出一条带店铺的邀请后自动打勾。",
    tour: (at) => ({
      href: goTo(at, "/team"),
      steps: [
        { id: "assign", target: tour("team-member"), title: "点一个人，分给 TA 店铺", body: "按国家和平台勾选，也能单独调 TA 每个模块能做什么。" },
        { id: "invite", target: tour("team-invite"), title: "点「邀请成员」", body: "填邮箱、选角色，顺手把管哪些店勾上，对方进来就能干活。", advance: "click", nextLabel: "先不做" },
      ],
    }),
  },
  {
    id: "admin_heads",
    title: "指定主负责人",
    body: "没指定负责人、要升级的工单，自动转给这个国家和平台的主负责人。",
    doneWhen: "有店铺的国家和平台都指定了主负责人后自动打勾。",
    tour: (at) => ({
      href: goTo(at, "/team"),
      steps: [
        {
          id: "heads",
          target: tour("team-heads"),
          title: "点一格选人",
          body: "每个国家和平台一位。能选管理员，和管这一格全部店、又能管全部工单的人。",
          side: "left",
          missing: "还没有接入店铺。先做「接入第一家店铺」，再回来指定。",
        },
      ],
    }),
  },
  {
    id: "admin_products",
    title: "导入产品清单",
    body: "AI 靠它认出买家问的是哪款产品。",
    doneWhen: "清单里有产品后自动打勾。",
    tour: () => ({
      href: "/knowledge?tab=products",
      steps: [{ id: "tab", target: tour("kb-products"), title: "产品清单在这里", body: "在这个页签里导入物料编码和产品名称。" }],
    }),
  },
  {
    id: "admin_knowledge",
    title: "准备知识",
    body: "AI 只按你给的内容回答，没有知识就只能转人工。",
    doneWhen: "发布一条问答，或有一份资料解析完成后自动打勾。",
    tour: () => ({
      href: "/knowledge?tab=qa",
      steps: [
        { id: "docs", target: tour("kb-docs"), title: "有说明书就传到「资料」", body: "解析完成后 AI 就能引用，还能整理成问答。" },
        { id: "qa", target: tour("kb-new-qa"), title: "没有就先写一条问答", body: "挑买家问得最多的一句，写好回复，保存就发布。", advance: "click", nextLabel: "先不做" },
      ],
    }),
  },
  {
    id: "admin_mode",
    title: "设好店铺接待模式",
    body: "「辅助」是 AI 起草、客服确认后发；「自动」是 AI 直接发。",
    doneWhen: "有店铺开了 AI，或保存过一次接待模式后自动打勾。",
    tour: (at) => ({
      href: goTo(at, "/reception"),
      steps: [
        {
          id: "shop",
          target: tour("modes-shop"),
          title: "给这家店选模式",
          body: "先选工作时间内的，第一次用建议选「辅助」。",
          side: "top",
          advance: "click",
          emptyWhen: tour("modes-empty"),
          missing: "还没有接入店铺。先做「接入第一家店铺」，再回来设。",
        },
        { id: "save", target: tour("modes-save"), title: "点「保存」", body: "从下一条买家消息起生效。工作时间外的模式也在这一行改。", advance: "click", nextLabel: "先不做" },
      ],
    }),
  },
  {
    id: "admin_feishu",
    title: "接上飞书通知",
    body: "有会话等着认领时，飞书群里会收到卡片，点一下就能认领。",
    doneWhen: "连接飞书并设好一个群后自动打勾。",
    tour: (at) => ({
      href: goTo(at, "/settings/notify"),
      steps: [{ id: "feishu", target: tour("notify-feishu"), title: "在这里接飞书", body: "先选接法并保存，再选推送到哪个群。", side: "top", advance: "click", nextLabel: "先不做" }],
    }),
  },
];

/** 全部角色的清单项；显示哪几项、什么顺序由接口给 */
export const GUIDE_TASK_LIST: GuideTask[] = [...AGENT_TASK_LIST, ...LEAD_TASK_LIST, ...ADMIN_TASK_LIST];

/** 按角色变的文案：没有负责店铺时项上和卡片顶部的说明、祝贺卡的一句、帮助里的一句 */
export const GUIDE_COPY: Record<Role, { blocked: string; blockedNote: string; finished: string; help: string }> = {
  agent: {
    blocked: "等组长给你分配店铺",
    blockedNote: "你还没有负责的店铺。和会话有关的几项，等组长分配店铺后再做。",
    finished: "认领、发草稿、快捷回复、查订单都会了。",
    help: "认领、发草稿、快捷回复、查订单，一项项带你走一遍",
  },
  lead: {
    blocked: "等管理员给你分配店铺",
    blockedNote: "你还没有负责的店铺。和店铺有关的几项，等管理员分配店铺后再做。",
    finished: "分会话、审核、检查知识库、复核质检、看看板都会了。",
    help: "分会话、审核和检查知识库、复核质检、看看板，一项项带你走一遍",
  },
  admin: {
    blocked: "",
    blockedNote: "",
    finished: "店铺、成员、知识、接待模式和通知都过了一遍，可以开始接待了。",
    help: "接店铺、邀请成员、指定主负责人、准备知识、设接待模式、接飞书，一项项带你走一遍",
  },
};
