"use client";

// 质检样本详情（FLOW-QUALITY、REQ-OPS-001）：头部 → 会话原文 → 平台规则（程序判定）、事实正确（AI 初判）→ 复核结论或复核表单。
// 面板够宽时原文在左、三块判断在右，原文限高自己滚，读到哪一条都能直接下结论；窄了就上下排。
// 没初判、初判失败的给「现在初判」；没有已发布问答可对照的，AI 不判对错，也不算合格。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheckIcon, InfoIcon, PencilIcon, ShieldCheckIcon, SparklesIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  ATTRIBUTION_LABEL,
  QUALITY_RULE_INFO,
  REVIEW_FACT_LABEL,
  REVIEW_RULE_LABEL,
  type QualityFact,
  type QualityRuleHit,
  type QualitySampleDetail,
} from "@/contracts/quality";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FactTag, IconChip, SURFACE, SectionHeader, TranscriptSkeleton, Transcript, qualityKey, sampleKey, skeletonBar, useSampleDetail } from "./quality-parts";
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
    <section className={cn(SURFACE, PANEL)} aria-labelledby={sampleTitleId(d.id)}>
      <header className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <PlatformBadge platform={d.shop.platform} market={d.shop.market} />
          <span className="[overflow-wrap:anywhere]">{d.shop.name}</span>
        </div>
        <h2 ref={titleRef} id={sampleTitleId(d.id)} tabIndex={-1} className="focus-ring rounded-sm text-xl font-semibold [overflow-wrap:anywhere]">
          {d.buyerName}
        </h2>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span>
            <span className="text-muted-foreground">被抽客服：</span>
            {d.memberName ?? "成员已不在团队"}
          </span>
          <span className="tabular-nums">
            <span className="text-muted-foreground">会话段 </span>
            {inTz(d.segmentStartedAt, tz, "MM-dd HH:mm")} 至 {inTz(d.segmentEndedAt, tz, "MM-dd HH:mm")}
          </span>
          {d.segmentEndReason && END_REASON[d.segmentEndReason] && <span className="text-muted-foreground">{END_REASON[d.segmentEndReason]}</span>}
        </p>
      </header>

      <div className={COLUMNS}>
        <section tabIndex={0} className={TRANSCRIPT} aria-label="会话原文">
          <Transcript messages={d.transcript} buyerName={d.buyerName} tz={tz} marks={marksOf(d)} />
          {d.transcriptTruncated && <p className="text-center text-xs text-muted-foreground">这段消息太多，只显示前 {d.transcript.length} 条。</p>}
        </section>

        <div className={JUDGEMENT}>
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
                  <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                    <PencilIcon aria-hidden />
                    改判
                  </Button>
                )}
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">事实</dt>
                <dd>{REVIEW_FACT_LABEL[d.review.fact]}</dd>
                {d.review.attribution && (
                  <>
                    <dt className="text-muted-foreground">归属</dt>
                    <dd>{ATTRIBUTION_LABEL[d.review.attribution]}</dd>
                  </>
                )}
                {d.review.rule && (
                  <>
                    <dt className="text-muted-foreground">平台规则</dt>
                    <dd>{REVIEW_RULE_LABEL[d.review.rule]}</dd>
                  </>
                )}
                {d.review.note && (
                  <>
                    <dt className="text-muted-foreground">说明</dt>
                    <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{d.review.note}</dd>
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
    </section>
  );
}

const PANEL = "@container grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:gap-5 md:p-5";
// 面板内容区满 48rem 时分两栏；右栏固定 24rem，够放单选项和说明
const COLUMNS = "grid grid-cols-[minmax(0,1fr)] items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_24rem]";
// 两栏时原文限高、自己滚，高度按「页头 + 页签 + 详情头」约 22rem 留出；滚动条外观同 .scroll-y（RESP-015）
const TRANSCRIPT =
  "focus-ring relative grid content-start gap-3 rounded-(--semantic-radius-md) bg-(--semantic-color-surface-sunken) p-3 md:p-4 @3xl:max-h-[max(16rem,calc(100dvh-22rem))] @3xl:overflow-y-auto @3xl:overscroll-contain @3xl:[scrollbar-color:var(--semantic-color-border-control)_transparent] @3xl:[scrollbar-width:thin]";
// 平台规则、AI 初判、复核三块用细线隔开，不再各套一个框
const JUDGEMENT = "grid grid-cols-[minmax(0,1fr)] divide-y divide-border *:py-4 *:first:pt-0 *:last:pb-0";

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
        <p className="text-sm">没有命中</p>
      ) : (
        <ul className="grid gap-2">
          {hits.map((h, i) => (
            <li key={`${h.messageId}-${h.rule}-${i}`} className="grid gap-1 rounded-(--semantic-radius-md) bg-(--semantic-color-feedback-error-soft) px-3 py-2">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-destructive">{QUALITY_RULE_INFO[h.rule].name}</span>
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
        <FactTag status={fact.status} verdict={fact.verdict} />
      </SectionHeader>
      {fact.status === "checked" ? (
        <>
          {fact.reason && <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{fact.reason}</p>}
          {fact.evidence.length > 0 && (
            <ul className="grid gap-2" aria-label="引用的问答">
              {fact.evidence.map((e) => (
                <li key={`${e.qaId}-${e.n}`} className="grid gap-0.5 rounded-(--semantic-radius-md) bg-muted px-3 py-2">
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
        <p className={cn("text-sm [overflow-wrap:anywhere]", fact.status === "failed" && "text-(--semantic-color-feedback-warning)")}>
          {fact.status === "failed" ? `初判没有成功：${fact.error ?? "原因未知"}` : "还没初判。抽中后会自动初判，也可以现在就判。"}
        </p>
      )}
      {canRun && (
        <div>
          <Button type="button" variant="outline" size="sm" aria-disabled={run.isPending || undefined} onClick={() => !run.isPending && run.mutate()}>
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
    <div className={cn(SURFACE, PANEL)} aria-busy="true" aria-label="正在加载会话详情">
      <div className="grid gap-1.5" aria-hidden>
        <Skeleton className={cn(skeletonBar, "h-5 w-40")} />
        <Skeleton className={cn(skeletonBar, "h-7 w-48")} />
        <Skeleton className={cn(skeletonBar, "h-5 w-72 max-w-full")} />
      </div>
      <div className={COLUMNS}>
        <div className="rounded-(--semantic-radius-md) bg-(--semantic-color-surface-sunken) p-3 md:p-4">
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
  );
}
