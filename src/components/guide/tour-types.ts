export type Side = "top" | "right" | "bottom" | "left";

/** 引导的一步：高亮一个元素，旁边一张说明卡 */
export type TourStep = {
  id: string;
  /** 要高亮的元素，一般写 `[data-tour="…"]`；同名多个时取第一个画出来的（窄屏、宽屏各标一个） */
  target: string;
  title: string;
  body: string;
  /** 说明卡优先放在目标的哪一侧，放不下换对侧。默认 bottom */
  side?: Side;
  /** next：点卡上的按钮往下走（默认）；click：目标保持可点，点它就往下走，适合「点一下这条会话」 */
  advance?: "next" | "click";
  /** 下一步按钮的字；最后一步默认「知道了」 */
  nextLabel?: string;
  /** 等目标出现的毫秒数，默认 8000（跳页后页面和数据要先加载）；可有可无的一步写短些 */
  wait?: number;
  /** 出现这个元素就说明目标不会来了（如列表空状态），不用等满 wait，直接显示 missing */
  emptyWhen?: string;
  /** 目标等不到时，不跳过而是居中显示这句话并结束引导，如「现在没有待认领的会话」 */
  missing?: string;
};

export type Tour = { id: string; steps: TourStep[] };

/** done：走到最后且至少有一步真的显示过；skipped：中途关掉，或一步都没显示出来 */
export type EndReason = "done" | "skipped";
