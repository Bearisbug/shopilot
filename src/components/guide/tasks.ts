// 员工新手指南的清单项（REQ-GUIDE-001）：标题、一句它带来什么、「带我去」先到哪个地址、再高亮哪些元素。
// 是否完成由服务端按真实数据判定（src/server/guide/service.ts），这里不判。
// 引导目标都用 data-tour 标在真实元素上；同名标了宽屏、窄屏两个元素时，取画出来的那个。
import type { GuideTaskId } from "@/contracts/guide";
import type { TourStep } from "./tour-types";

const tour = (name: string) => `[data-tour="${name}"]`;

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

export const GUIDE_TASK_LIST: GuideTask[] = [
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
