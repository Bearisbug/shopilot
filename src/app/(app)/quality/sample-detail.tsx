"use client";

// 质检样本详情（FLOW-QUALITY、REQ-OPS-001）：头部 → 会话原文 → 平台规则（程序判定）、事实正确（AI 初判）→ 复核结论或复核表单。
// 面板够宽时原文在左、三块判断在右，两栏等高、各自滚动，读到哪一条都能直接下结论；窄了就上下排，跟着页面滚。
// 没初判、初判失败的给「现在初判」；没有已发布问答可对照的，AI 不判对错，也不算合格。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, CircleAlertIcon, CircleCheckIcon, ClipboardCheckIcon, InfoIcon, PencilIcon, ShieldCheckIcon, SparklesIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import {
  ATTRIBUTION_LABEL,
  QUALITY_RULE_INFO,
  REPLY_SOURCE_LABEL,
  REVIEW_FACT_LABEL,
  REVIEW_RULE_LABEL,
  type QualityFact,
  type QualityFollowUp,
  type QualityRuleHit,
  type QualitySampleDetail,
} from "@/contracts/quality";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ErrorState } from "@/components/shell/page";
import { Avatar } from "@/components/ui/avatar-clean";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FactTag, IconChip, SURFACE, SectionHeader, SourceTag, Tag, TranscriptSkeleton, Transcript, qualityKey, sampleKey, skeletonBar, subjectName, useSampleDetail } from "./quality-parts";
import { ReviewForm } from "./review-form";

const END_REASON: Record<string, string> = {
  resolved: "客服点了结束",
  idle: "长时间没有新消息，自动结束",
  shop_disconnected: "店铺断开",
};

/** 会话原文里要加框的消息：规则命中的那几条与初判指出的那条 */
function marksOf(d: QualitySampleDetail) {
  const marks = new Map<string, string>();
  for (const h of d.rules) marks.set(h.messageId, `规则命中：${QUALITY_RULE_INFO[h.rule].name}`);
  if (d.factDetail.messageId) {
    const prev = marks.get(d.factDetail.messageId);
    marks.set(d.factDetail.messageId, prev ? `${prev}，AI 初判指出` : "AI 初判指出");
  }
  return marks;
}

/**
 * 把元素在所在滚动容器里还能占的高度写成它自己的 --fill-h：容器的可见高度，减去元素上方的内容（页头、页签、返回按钮）和容器的下内边距。
 * 直接当 ref 用，容器尺寸变了重算。上方有什么都按实际量，不按某个页面的页头高度写死。
 */
export function fillHeightRef(el: HTMLElement | null): (() => void) | undefined {
  let port = el?.parentElement;
  while (port && !/auto|scroll/.test(getComputedStyle(port).overflowY)) port = port.parentElement;
  if (!el || !port) return undefined;
  const box = port;
  const update = () => {
    const above = el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop + box.scrollTop;
    const padBottom = parseFloat(getComputedStyle(box).paddingBottom) || 0;
    el.style.setProperty("--fill-h", `${Math.floor(box.clientHeight - above - padBottom)}px`);
  };
  update();
  const ro = new ResizeObserver(update);
  ro.observe(box);
  return () => ro.disconnect();
}

/** 详情标题的 id：列表据此把焦点移到新打开的详情 */
export const sampleTitleId = (id: string) => `qs-${id}`;

/** onSaved 返回 true 表示列表已切到别的样本；留在原条时，保存后焦点移到「复核结论」标题，不掉到页面顶端 */
export function SampleDetail({
  id,
  tz,
  onSaved,
  titleRef,
}: {
  id: string;
  tz: string;
  onSaved: (id: string) => boolean;
  titleRef?: React.Ref<HTMLHeadingElement>;
}) {
  const q = useSampleDetail(id);
  const [editing, setEditing] = useState(false);
  const focusConclusion = useRef(false);
  if (q.isError && !q.data) {
    return (
      <div className={cn(SURFACE, "p-4 md:p-5")}>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </div>
    );
  }
  if (!q.data) return <DetailSkeleton />;
  const d = q.data;
  const showForm = d.canReview && (!d.review || editing);

  return (
    <section ref={fillHeightRef} className={cn(SURFACE, "@container")} aria-labelledby={sampleTitleId(d.id)}>
      <div className={BODY}>
        <SampleHead key={d.id} d={d} tz={tz} titleRef={titleRef} />

        <div className={COLUMNS}>
          <section tabIndex={0} className={TRANSCRIPT} aria-label="会话原文">
            <Transcript messages={d.transcript} buyerName={d.buyerName} tz={tz} marks={marksOf(d)} roleForLongNames />
            {d.transcriptTruncated && <p className="text-center text-xs text-muted-foreground">这段消息太多，只显示前 {d.transcript.length} 条。</p>}
          </section>

          <div role="region" tabIndex={0} className={JUDGEMENT} aria-label="判断与复核">
            <RulesBlock hits={d.rules} tz={tz} />
            <FactBlock id={d.id} fact={d.factDetail} />
            {showForm ? (
              <ReviewForm
                detail={d}
                onCancel={d.review ? () => setEditing(false) : undefined}
                onDone={(saved) => {
                  setEditing(false);
                  if (!onSaved(saved.id)) focusConclusion.current = true;
                }}
                onConflict={() => setEditing(false)}
              />
            ) : d.review ? (
              <section className="grid gap-3" aria-label="复核结论">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <IconChip icon={ClipboardCheckIcon} hue="green" />
                    <h3
                      ref={(el) => {
                        if (el && focusConclusion.current) {
                          focusConclusion.current = false;
                          el.focus();
                        }
                      }}
                      tabIndex={-1}
                      className="focus-ring rounded-sm text-base leading-6 font-semibold"
                    >
                      复核结论
                    </h3>
                  </div>
                  {d.canReview && (
                    <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={() => setEditing(true)}>
                      <PencilIcon aria-hidden />
                      改判
                    </Button>
                  )}
                </div>
                {/* 事实和平台规则两项的结论用标签，色调与列表里的复核标签一致：答错、确认违规是红，答对是绿，其余中性 */}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">事实</dt>
                  <dd>
                    <Tag tone={d.review.fact === "incorrect" ? "error" : d.review.fact === "correct" ? "success" : "neutral"}>{REVIEW_FACT_LABEL[d.review.fact]}</Tag>
                  </dd>
                  {d.review.attribution && (
                    <>
                      <dt className="text-muted-foreground">归属</dt>
                      <dd>{ATTRIBUTION_LABEL[d.review.attribution]}</dd>
                    </>
                  )}
                  {d.review.rule && (
                    <>
                      <dt className="text-muted-foreground">平台规则</dt>
                      <dd>
                        <Tag tone={d.review.rule === "confirmed" ? "error" : "neutral"}>{REVIEW_RULE_LABEL[d.review.rule]}</Tag>
                      </dd>
                    </>
                  )}
                  {d.review.note && (
                    <>
                      <dt className="text-muted-foreground">说明</dt>
                      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{d.review.note}</dd>
                    </>
                  )}
                  {d.followUp && d.review.attribution === d.followUp.attribution && (
                    <>
                      <dt className="text-muted-foreground">改进动作</dt>
                      <dd>
                        <FollowUpText f={d.followUp} />
                      </dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">复核人</dt>
                  <dd className="flex flex-wrap gap-x-3">
                    <span>{d.review.reviewerName}</span>
                    <span className="text-muted-foreground tabular-nums">{inTz(d.review.reviewedAt, tz, "yyyy-MM-dd HH:mm")}</span>
                  </dd>
                </dl>
                {!d.canReview && d.cannotReviewReason && <CannotReview>{d.cannotReviewReason}</CannotReview>}
              </section>
            ) : (
              <CannotReview>{d.cannotReviewReason ?? "这段会话现在不能复核。"}</CannotReview>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// 分两栏时面板占满滚动容器里剩下的高度（--fill-h，见 fillHeightRef），视口很矮时不低于 24rem；头部一行，其余归两栏。
// 头部和两栏各带自己的内边距，一直铺到面板边缘
const BODY = "grid grid-cols-[minmax(0,1fr)] @3xl:h-[max(24rem,var(--fill-h))] @3xl:grid-rows-[auto_minmax(0,1fr)]";
// 头部：头像占左边两行，右边是店铺和买家名，下缘一条细线。面板不到 32rem 宽时，客服和会话段那一行从左缘排起，不跟着头像缩进
const HEAD =
  "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 px-4 py-3 shadow-[inset_0_calc(var(--semantic-layout-hairline)_*_-1)_0_var(--border)] md:px-5 md:py-4";
// 面板满 48rem 时分两栏，排在同一行里等高；右栏 24rem 起，随面板加宽到 32rem
const COLUMNS = "grid grid-cols-[minmax(0,1fr)] @3xl:min-h-0 @3xl:grid-cols-[minmax(0,1fr)_clamp(24rem,38cqi,32rem)] @3xl:grid-rows-[minmax(0,1fr)]";
// 两栏时每栏自己滚，滚到头不带动页面；滚动条外观同 .scroll-y（RESP-015）。滚动容器是定位元素，里面的 sr-only 文字才跟着它滚
const PANE_SCROLL =
  "relative @3xl:min-h-0 @3xl:overflow-y-auto @3xl:overscroll-contain @3xl:[scrollbar-color:var(--semantic-color-border-control)_transparent] @3xl:[scrollbar-gutter:stable] @3xl:[scrollbar-width:thin]";
// 原文铺满左栏，底色比面板低一档，内容靠上、气泡按自己的高度排；这一栏的焦点环画在栏内，不伸到面板外。
// 强制配色下底色没了，补一圈系统色轮廓当边界
const TRANSCRIPT = cn(
  "focus-ring grid content-start gap-3 bg-background p-4 [--focus-ring-offset:-2px] md:p-5 forced-colors:outline forced-colors:-outline-offset-1 @3xl:rounded-bl-(--semantic-radius-lg)",
  PANE_SCROLL,
);
// 平台规则、AI 初判、复核三块之间各一条细线，和原文之间也是一条细线：上下排时在上，两栏时在左。
// 这一栏的焦点环同样画在栏内；--focus-ring-offset 会往下继承，所以在每一块上还原成默认值，里面的按钮和单选不受影响
const JUDGEMENT = cn(
  "focus-ring grid grid-cols-[minmax(0,1fr)] content-start p-4 shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] [--focus-ring-offset:-2px] *:py-5 *:shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] *:[--focus-ring-offset:var(--semantic-state-focus-ring-offset)] *:first:pt-0 *:first:shadow-none *:last:pb-0 md:p-5 @3xl:rounded-br-(--semantic-radius-lg) @3xl:shadow-[inset_var(--semantic-layout-hairline)_0_0_var(--border)]",
  PANE_SCROLL,
);

// 单栏时店铺名、买家名超过两行就先收成两行，原文留在首屏；两栏时头部排得开，不收。两处的行数要一起改。
// 行数经 --name-lines 给：useLongName 量全高时把它临时设成 none
const NAME_LINES = 2;
const NAME_CLAMP = "@max-3xl:line-clamp-[var(--name-lines,2)]";

/** 名字在现在的宽度下超过 NAME_LINES 行时为 true，宽度或名字变了重量。
 *  量之前先撤掉行数限制、量完还原：收没收起量到的都是全部行的高度，开合前后结果一样，按钮不会在点下后消失 */
function useLongName(text: string) {
  const ref = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      el.style.setProperty("--name-lines", "none");
      const full = el.scrollHeight;
      el.style.removeProperty("--name-lines");
      setLong(full > NAME_LINES * parseFloat(getComputedStyle(el).lineHeight) + 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return { ref, long };
}

/** 详情头部。只收超过两行的那个名字，收拢只是 CSS，读屏读到的始终是全名；两个名字都不超过两行时没有「完整名称」按钮 */
function SampleHead({ d, tz, titleRef }: { d: QualitySampleDetail; tz: string; titleRef?: React.Ref<HTMLHeadingElement> }) {
  const [open, setOpen] = useState(false);
  const { ref: shopRef, long: shopLong } = useLongName(d.shop.name);
  const { ref: buyerRef, long: buyerLong } = useLongName(d.buyerName);
  const foldable = shopLong || buyerLong;

  return (
    <header className={HEAD}>
      {/* 头像是按买家名取的色块和首字，和列表里那一行同色；名字就在右边，读屏不重复读 */}
      <Avatar name={d.buyerName} size={40} aria-hidden className="row-span-2" />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <PlatformBadge platform={d.shop.platform} market={d.shop.market} />
        {/* 按钮的名字不随开合变，开合由 aria-expanded 和箭头方向表示；它排在平台标记那一行的右端，店铺名另起一行 */}
        {foldable && (
          <Button type="button" variant="ghost" size="xs" className="ms-auto -me-2 pointer-coarse:min-h-11 @3xl:hidden" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <ChevronDownIcon className={cn("transition-transform duration-(--semantic-motion-duration-fast) motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
            完整名称
          </Button>
        )}
        <span ref={shopRef} className={cn("[overflow-wrap:anywhere]", foldable && "@max-3xl:basis-full", shopLong && !open && NAME_CLAMP)}>
          {d.shop.name}
        </span>
      </div>
      <h2 ref={titleRef} id={sampleTitleId(d.id)} tabIndex={-1} className="focus-ring col-start-2 rounded-sm text-xl font-semibold [overflow-wrap:anywhere]">
        <span ref={buyerRef} className={cn("block", buyerLong && !open && NAME_CLAMP)}>
          {d.buyerName}
        </span>
      </h2>
      <p className="col-span-full flex flex-wrap gap-x-4 gap-y-1 pt-1.5 text-sm @lg:col-span-1 @lg:col-start-2">
        <span className="font-medium">
          <span className="font-normal text-muted-foreground">{d.subject === "ai" ? "被抽对象：" : "被抽客服："}</span>
          {subjectName(d)}
        </span>
        {d.replySource && (
          <span className="font-medium">
            <span className="font-normal text-muted-foreground">被检查的回复：</span>
            {REPLY_SOURCE_LABEL[d.replySource]}
          </span>
        )}
        <span className="font-medium tabular-nums">
          <span className="font-normal text-muted-foreground">会话段 </span>
          {inTz(d.segmentStartedAt, tz, "MM-dd HH:mm")} 至 {inTz(d.segmentEndedAt, tz, "MM-dd HH:mm")}
        </span>
        {d.segmentEndReason && END_REASON[d.segmentEndReason] && <span className="text-muted-foreground">{END_REASON[d.segmentEndReason]}</span>}
      </p>
      {d.source === "focus" && (
        <p className="col-span-full flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-sm text-muted-foreground @lg:col-span-1 @lg:col-start-2">
          <SourceTag item={d} />
          <span className="[overflow-wrap:anywhere]">{d.focusDetail ? `${d.focusDetail}。` : ""}重点抽查只用来找问题，不算进合格率。</span>
        </p>
      )}
    </header>
  );
}

/** 改进动作：按归属写清已经做了什么，学习任务给链接 */
function FollowUpText({ f }: { f: QualityFollowUp }) {
  switch (f.attribution) {
    case "knowledge":
      return f.learningTaskId ? (
        <span>
          已生成一条学习任务进知识库审核。
          <Link className="text-(--semantic-color-text-link) underline-offset-2 hover:underline" href={`/reception/knowledge?tab=learning&task=${encodeURIComponent(f.learningTaskId)}`}>
            看学习任务
          </Link>
        </span>
      ) : (
        <span className="text-(--console-text-warning)">学习任务没有生成：{f.learningError ?? "原因未知"}。可以到工作台这段会话里手动提交学习。</span>
      );
    case "ai":
      return <span>已记进 AI 问题清单并通知管理员{f.notifiedMember ? "；客服只收到一条提示，不记在个人名下" : ""}。</span>;
    case "person":
      return <span>{f.notifiedMember ? "已通知这位客服，附上了说明。" : "记在这位客服名下。"}</span>;
    case "team":
      return <span>记成团队问题，不记在个人名下；由你决定发通知还是改问答。</span>;
  }
}

function CannotReview({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="[overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

function RulesBlock({ hits, tz }: { hits: QualityRuleHit[]; tz: string }) {
  return (
    <section className="grid content-start gap-3" aria-label="平台规则（程序判定）">
      <SectionHeader level={3} icon={ShieldCheckIcon} hue="orange" title="平台规则（程序判定）" description="程序按 4 条规则检查整段会话，不经过 AI" />
      {hits.length === 0 ? (
        <p className="flex items-center gap-1.5 text-sm">
          <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-(--console-text-success)" />
          没有命中
        </p>
      ) : (
        <ul className="grid gap-2">
          {hits.map((h, i) => (
            <li key={`${h.messageId}-${h.rule}-${i}`} className="grid gap-1 rounded-(--semantic-radius-md) bg-(--semantic-color-feedback-error-soft) px-3 py-2.5">
              <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-destructive">
                  <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
                  {QUALITY_RULE_INFO[h.rule].name}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{inTz(h.at, tz, "MM-dd HH:mm")}</span>
              </span>
              <span className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{h.excerpt}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FactBlock({ id, fact }: { id: string; fact: QualityFact }) {
  const qc = useQueryClient();
  const run = useMutation({
    // AI 初判要调模型，给足 90 秒
    mutationFn: () => api.post<QualitySampleDetail>(`/api/v1/quality/samples/${encodeURIComponent(id)}/fact-check`, {}, newKey(), 90_000),
    onSuccess: (d) => {
      qc.setQueryData(sampleKey(id), d);
      qc.invalidateQueries({ queryKey: qualityKey });
      const s = d.factDetail.status;
      if (s === "checked") toast.success("AI 初判完成");
      else if (s === "no_basis") toast("没有可对照的已发布问答，AI 不判对错");
      else toast.error("AI 初判没有成功", { description: d.factDetail.error ?? "稍后再试一次。" });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        toast(errorText(e));
        qc.invalidateQueries({ queryKey: qualityKey });
        return;
      }
      toast.error("AI 初判没有成功", { description: errorText(e) });
    },
  });
  const canRun = fact.status === "pending" || fact.status === "failed";

  return (
    <section className="grid content-start gap-3" aria-label="事实正确（AI 初判）">
      <SectionHeader level={3} icon={SparklesIcon} hue="purple" title="事实正确（AI 初判）" description="AI 对照已发布的问答判断，结论以复核为准">
        <FactTag status={fact.status} verdict={fact.verdict} confidence={fact.confidence} />
      </SectionHeader>
      {fact.status === "checked" ? (
        <>
          {fact.reason && <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{fact.reason}</p>}
          {fact.evidence.length > 0 && (
            // 引用的问答按引文排：每条左边一条细线
            <ul className="grid gap-3" aria-label="引用的问答">
              {fact.evidence.map((e) => (
                <li key={`${e.qaId}-${e.n}`} className="grid gap-0.5 ps-3 shadow-[inset_var(--semantic-layout-hairline)_0_0_var(--aui-border-strong)]">
                  <span className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">问法：{e.question}</span>
                  <span className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{e.answer}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : fact.status === "no_basis" ? (
        <p className="text-sm">没有可对照的已发布问答，AI 不判对错。</p>
      ) : (
        <p className={cn("text-sm [overflow-wrap:anywhere]", fact.status === "failed" && "text-(--console-text-warning)")}>
          {fact.status === "failed" ? `初判没有成功：${fact.error ?? "原因未知"}` : "还没初判。抽中后会自动初判，也可以现在就判。"}
        </p>
      )}
      {canRun && (
        <div>
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-11" aria-disabled={run.isPending || undefined} onClick={() => !run.isPending && run.mutate()}>
            {run.isPending ? <Spinner /> : <SparklesIcon aria-hidden />}
            {run.isPending ? "正在初判" : "现在初判"}
          </Button>
        </div>
      )}
    </section>
  );
}

/** 详情加载态：头部、原文气泡、右栏三块，栏数和真实版面一致 */
function DetailSkeleton() {
  return (
    <div ref={fillHeightRef} className={cn(SURFACE, "@container")} aria-busy="true" aria-label="正在加载会话详情">
      <div className={BODY}>
        <div className={HEAD} aria-hidden>
          <Skeleton className={cn(skeletonBar, "row-span-2 size-10 rounded-full")} />
          <Skeleton className={cn(skeletonBar, "h-5 w-40 max-w-full")} />
          <Skeleton className={cn(skeletonBar, "col-start-2 h-7 w-48 max-w-full")} />
          <Skeleton className={cn(skeletonBar, "col-span-full mt-1.5 h-5 w-72 max-w-full @lg:col-span-1 @lg:col-start-2")} />
        </div>
        <div className={COLUMNS}>
          <div className={TRANSCRIPT} aria-hidden>
            <TranscriptSkeleton />
          </div>
          <div className={JUDGEMENT} aria-hidden>
            {[0, 1, 2].map((i) => (
              <div key={i} className="grid gap-3">
                <Skeleton className={cn(skeletonBar, "h-6 w-44")} />
                <Skeleton className={cn(skeletonBar, i === 2 ? "h-28 w-full" : "h-10 w-full")} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
