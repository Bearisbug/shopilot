"use client";

// 「规则与抽样」页签（FLOW-QUALITY、REQ-OPS-001）：只读。列出两个平台共用的 4 条平台规则与抽样、复核口径，数字取自契约常量。
// 规则每条三项（规则名、管什么、怎么判）：面板够宽时三栏对齐、顶上一行栏名；窄了每条上下排，栏名跟在各项前面。两种排法都不需要横向滚。
import { ListChecksIcon, ShieldCheckIcon } from "lucide-react";
import {
  QUALITY_LOOKBACK_DAYS,
  QUALITY_PER_PERSON,
  QUALITY_RULES,
  QUALITY_RULE_INFO,
  QUALITY_SETTLE_HOURS,
  QUALITY_TEAM_CAP,
} from "@/contracts/quality";
import { cn } from "@/lib/utils";
import { SURFACE, SectionHeader } from "./quality-parts";

const PANEL = "grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:p-5";
// 宽排的三栏：规则名定宽，另两栏平分。每条规则是「规则名 + 两项说明」两层，两层用同一个栏距，和顶上那行栏名对得上
const HEAD = "@2xl:grid @2xl:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)] @2xl:gap-x-6";
const ROW = "@2xl:grid-cols-[9rem_minmax(0,1fr)] @2xl:gap-x-6";
const PAIR = "@2xl:grid-cols-[repeat(2,minmax(0,1fr))] @2xl:gap-x-6";
// 栏名：窄排时是每项上方的小标签，宽排时只留给读屏（顶上已有一行栏名）
const TERM = "text-xs font-medium text-muted-foreground @2xl:sr-only";

export function RulesTab() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <section className={cn(SURFACE, PANEL, "@container")}>
        <SectionHeader icon={ShieldCheckIcon} hue="orange" title="平台规则" description="Shopee、TikTok 两个平台共用这 4 条；会话段结束后由程序检查整段，不经过 AI" />
        <div>
          <div aria-hidden className={cn("hidden border-b border-border pb-2 text-sm text-muted-foreground", HEAD)}>
            <span>规则</span>
            <span>管什么</span>
            <span>怎么判</span>
          </div>
          <ul className="grid divide-y divide-border" aria-label="平台规则清单：规则、管什么、怎么判">
            {QUALITY_RULES.map((id) => {
              const r = QUALITY_RULE_INFO[id];
              return (
                <li key={id} className={cn("grid grid-cols-[minmax(0,1fr)] gap-2 py-3 text-sm leading-relaxed first:pt-0 last:pb-0 @2xl:first:pt-3", ROW)}>
                  <h3 className="font-medium">{r.name}</h3>
                  <dl className={cn("grid grid-cols-[minmax(0,1fr)] gap-2", PAIR)}>
                    <div className="grid gap-0.5">
                      <dt className={TERM}>管什么</dt>
                      <dd>{r.what}</dd>
                    </div>
                    <div className="grid gap-0.5">
                      <dt className={TERM}>怎么判</dt>
                      <dd>{r.how}</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className={cn(SURFACE, PANEL)}>
        <SectionHeader icon={ListChecksIcon} hue="green" title="抽样与复核" />
        <ul className="list-disc gap-x-10 ps-5 text-sm leading-relaxed marker:text-muted-foreground xl:columns-2 [&>li]:break-inside-avoid [&>li+li]:mt-2">
          <li>
            每人每天最多抽 {QUALITY_PER_PERSON} 段，全队每天最多 {QUALITY_TEAM_CAP} 段，按人轮流抽。
          </li>
          <li>
            某天结束满 {QUALITY_SETTLE_HOURS} 小时（第二天中午过后）才抽那天结束的会话段，给「12 小时未回复」留足时间；打开质检页时补抽最近 {QUALITY_LOOKBACK_DAYS} 天里还没抽的日子。
          </li>
          <li>只抽真实买家的会话；被抽的人是这段里回复最多的成员。</li>
          <li>平台规则命中由程序判定；事实是否答对由 AI 对照已发布的问答先初判，没有可对照的问答时 AI 不判对错。</li>
          <li>组长复核自己负责的店铺，管理员复核全商户；自己被抽到的会话由其他组长或管理员复核。</li>
          <li>客服原样发出的 AI 草稿答错了，默认记给 AI，客服只收到提示、不记在个人名下。</li>
          <li>没复核、没初判、没有依据的样本不算合格，不进正确率。首版用于辅导，不计入考核，不做申诉、不自动降档。</li>
        </ul>
      </section>
    </div>
  );
}
