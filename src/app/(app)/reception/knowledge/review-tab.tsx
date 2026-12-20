"use client";

// 「待审核」页签（PAGE-RECEPTION-KB，API-KB-013、018、019）：资料整理出的候选，逐条通过或驳回；已驳回的可以回看
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronRightIcon, CircleXIcon, CopyIcon, FileTextIcon, InboxIcon, PencilIcon, UserRoundIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { QA_REJECT_REASON_MAX, QA_STATUS_LABEL, type KnowledgeQa, type KnowledgeQaList, type KnowledgeQaResult } from "@/contracts/knowledge";
import { charCount } from "@/contracts/reception";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { marketsText, useUrlParams } from "./knowledge-ui";
import { productsText, qaItemKey, qaKey, stageText } from "./qa-ui";

type ReviewView = "pending" | "rejected";

function staleRefresh(qc: ReturnType<typeof useQueryClient>, e: unknown): boolean {
  if (e instanceof ApiError && e.status === 409) {
    toast.error("这条候选的状态已经变了（可能已被别人审核），已刷新。");
    qc.invalidateQueries({ queryKey: qaKey });
    return true;
  }
  return false;
}

export function ReviewTab({ onEdit, onReject, onGoDocs }: { onEdit: (id: string) => void; onReject: (id: string) => void; onGoDocs: () => void }) {
  const { params, update } = useUrlParams();
  const view: ReviewView = params.get("review") === "rejected" ? "rejected" : "pending";
  const list = useInfiniteQuery({
    queryKey: [...qaKey, "review", view],
    queryFn: ({ pageParam }) => api.get<KnowledgeQaList>(`/api/v1/knowledge/qa?status=${view}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;

  return (
    <Panel className="flex min-w-0 flex-col gap-4" aria-labelledby="kb-review-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="kb-review-title" className="text-lg font-semibold">
            待审核
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">AI 从资料里整理出的候选问答，人工通过后才发布给 AI 出稿用</p>
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={view}
          aria-label="候选状态"
          onValueChange={(v) => v && update({ review: v === "pending" ? null : v })}
          className="data-[state=on]:*:font-semibold"
        >
          <ToggleGroupItem value="pending" className="px-3 data-[state=on]:bg-accent data-[state=on]:text-(--semantic-color-text-link)">
            待审核{counts ? ` ${counts.pending}` : ""}
          </ToggleGroupItem>
          <ToggleGroupItem value="rejected" className="px-3 data-[state=on]:bg-accent data-[state=on]:text-(--semantic-color-text-link)">
            已驳回{counts ? ` ${counts.rejected}` : ""}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={4} />
      ) : items.length === 0 ? (
        view === "pending" ? (
          <EmptyState
            icon={InboxIcon}
            title="没有待审核的候选"
            description="到「资料」页签，对已解析好的资料点「整理成问答」，AI 整理出的候选会出现在这里。"
            action={
              <Button variant="outline" onClick={onGoDocs}>
                <FileTextIcon />
                去资料页签
              </Button>
            }
          />
        ) : (
          <EmptyState icon={InboxIcon} title="没有驳回的候选" />
        )
      ) : (
        <>
          <ul role="list" className="flex flex-col shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)]">
            {items.map((qa) => (
              <CandidateRow key={qa.id} qa={qa} onEdit={() => onEdit(qa.id)} onReject={() => onReject(qa.id)} />
            ))}
          </ul>
          {list.hasNextPage && (
            <Button variant="outline" size="sm" className="self-center" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
              {list.isFetchingNextPage && <Spinner />}
              加载更多
            </Button>
          )}
        </>
      )}
    </Panel>
  );
}

/** 手机上三个操作同排平分一行：收起装饰图标、加高到 44px 触控区；容器够宽后恢复小号按钮 */
const ACTION = "@max-md:h-11 @max-md:flex-auto @max-md:px-2 @max-md:[&_svg:not([role=status])]:hidden";

/** 对比两栏各自的栏标题 */
const SIDE_LABEL = "text-xs/5 font-medium text-muted-foreground";

/**
 * 一条候选。首行左边是问题与另有问法，右边是三项操作，操作组右缘与上方状态筛选的右缘对齐；
 * 第二行回复与适用范围并排，容器再宽时来源开关排成第三栏。容器不足 36rem 时顺序堆叠，操作落到条目末尾。
 * 来源的开关和原文是两个节点：开关展开收起都不挪位置；原文在本条的 details 打开时显示，另起一行横跨整条，宽容器里分栏排。
 * 疑似重复时首行换成状态标签与处理提示，下面两条问答左右对比，候选占宽的一栏。并排时已有问答和操作组是一个吸顶单元，
 * 只在候选那一行的高度内跟着滚：长回复读到后段仍看得见短对照和操作，滚过候选就随本条离开。
 * 节点顺序固定为 内容、来源开关、操作（疑似重复时已有问答排在操作前），Tab 顺序不随布局变。
 */
function CandidateRow({ qa, onEdit, onReject }: { qa: KnowledgeQa; onEdit: () => void; onReject: () => void }) {
  const qc = useQueryClient();
  const approve = useMutation({
    mutationFn: () => api.post<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qa.id}/approve`, { version: qa.version }),
    onSuccess: () => {
      toast.success("已通过并发布");
      qc.invalidateQueries({ queryKey: qaKey });
    },
    onError: (e) => staleRefresh(qc, e) || toast.error(errorText(e)),
  });
  const pending = qa.status === "pending";
  // 驳回原因与审核人各是一项，原因长了审核人整项换行
  const rejectNote = qa.status === "rejected" && (
    <div className="col-span-full flex min-w-0 flex-wrap items-start gap-x-3 gap-y-0.5 text-sm/5">
      <p className="min-w-0 [overflow-wrap:anywhere]">
        <span className="me-1 inline-flex items-center gap-1 align-top text-xs/5 font-medium text-destructive">
          <CircleXIcon className="size-3.5" aria-hidden />
          驳回原因：
        </span>
        {qa.rejectReason || <span className="text-muted-foreground">没有填写</span>}
      </p>
      {qa.reviewedByName && (
        <span className="flex min-w-0 items-start gap-1 text-xs/5 text-muted-foreground">
          <UserRoundIcon className="mt-0.75 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">{qa.reviewedByName}</span>
        </span>
      )}
    </div>
  );
  // 开关上下各 6px 的点按留白用负外边距收回，文字行与相邻内容按栅格间距对齐
  const sourceId = `qa-source-${qa.id}`;
  const sourceToggle = qa.sourceDocument && (
    <details className={cn("group -my-1.5 min-w-0", qa.duplicateOf ? "col-span-full" : "@xl:col-span-full @7xl:col-auto")}>
      <summary
        aria-controls={sourceId}
        className="state-layer focus-ring -mx-2 flex w-fit max-w-full cursor-pointer list-none items-start gap-1.5 rounded-sm px-2 py-1.5 text-xs/5 text-muted-foreground transition-[color] group-open:text-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"
      >
        <ChevronRightIcon className="mt-0.75 size-3.5 shrink-0 group-open:rotate-90 motion-safe:transition-transform" aria-hidden />
        <span className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-(--nav-soft) text-(--nav-ink)">
          <FileTextIcon className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">来源《{qa.sourceDocument.name}》的原文片段</span>
      </summary>
    </details>
  );
  const sourceExcerpt = qa.sourceDocument && (
    <p
      id={sourceId}
      className="col-span-full hidden min-w-0 gap-x-8 ps-4 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground shadow-[inset_var(--semantic-layout-hairline)_0_0_var(--border)] [column-rule:var(--semantic-layout-hairline)_solid_var(--border)] [overflow-wrap:anywhere] group-has-[details[open]]/row:block @4xl:columns-2 @7xl:columns-3"
    >
      {qa.sourceExcerpt || "没有保存原文片段。"}
    </p>
  );
  // 疑似重复时操作组在对照栏里：并排后悬在已有问答上方 6px，右缘仍贴条目右缘，和已有问答一起吸顶
  const actions = pending && (
    <div className={cn("flex min-w-0 items-center gap-1.5 @md:gap-2 @md:justify-self-end", qa.duplicateOf ? "@xl:absolute @xl:end-0 @xl:bottom-full @xl:mb-1.5" : "@xl:col-[2] @xl:row-start-1 @xl:-my-1")}>
      {/* 一屏有多条候选：「通过」用描边样式，不用芒果主按钮（brand：每屏至多一个主按钮） */}
      <Button size="sm" variant="outline" className={ACTION} aria-disabled={approve.isPending || undefined} onClick={() => !approve.isPending && approve.mutate()}>
        {approve.isPending ? <Spinner /> : <CheckIcon />}
        通过
      </Button>
      <Button size="sm" variant="ghost" className={cn(ACTION, "@max-md:border-border")} onClick={onEdit}>
        <PencilIcon />
        改后通过
      </Button>
      <Button size="sm" variant="ghost" className={cn(ACTION, "@max-md:border-border")} onClick={onReject}>
        <XIcon />
        驳回
      </Button>
    </div>
  );
  return (
    <li className="group/row @container py-4 shadow-[inset_0_calc(var(--semantic-layout-hairline)_*_-1)_0_var(--border)] last:pb-1 last:shadow-none">
      <div
        className={cn(
          "grid grid-cols-1 items-start gap-y-2.5",
          // 对照栏最窄 17rem，放得下悬在它上方的操作组
          qa.duplicateOf ? "gap-x-8 @xl:grid-cols-[minmax(0,1.6fr)_minmax(17rem,1fr)]" : "gap-x-6",
          pending && !qa.duplicateOf && "@xl:grid-cols-[minmax(0,1fr)_auto]",
        )}
      >
        {qa.duplicateOf ? (
          <>
            {/* 待审核时提示只占候选那一栏，对照栏上方留给操作组 */}
            <p className={cn("min-w-0 text-xs/5 text-muted-foreground", pending ? "@xl:min-h-6" : "col-span-full")}>
              <Badge tone="warning" size="md" icon={<CopyIcon />} className="me-2">
                疑似重复
              </Badge>
              内容一样就驳回这条候选；有新信息就改后通过，或去「问答」页签补进已有那条。
            </p>
            {rejectNote}
            <div className="flex min-w-0 flex-col gap-2 @xl:col-start-1">
              <p className={SIDE_LABEL}>这条候选</p>
              <QaHead qa={qa} />
              <Answer text={qa.answer} />
              <ScopeFacts qa={qa} />
            </div>
            {sourceToggle}
          </>
        ) : (
          <>
            <QaHead qa={qa} />
            {rejectNote}
            <div className="col-span-full grid min-w-0 grid-cols-1 items-start gap-x-8 gap-y-2.5 @xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] @7xl:grid-cols-[minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)]">
              <Answer text={qa.answer} />
              <ScopeFacts qa={qa} />
              {sourceToggle}
            </div>
          </>
        )}
        {sourceExcerpt}
        {/* 对照栏和候选同一行（有驳回原因时往下一行），按内容定高、顶部对齐，短的不跟着长回复撑高。吸顶时上方留 50px 给操作组：按钮 32、与对照间距 6、顶部留白 12（焦点环不被滚动区上沿裁掉） */}
        {qa.duplicateOf ? (
          <div
            className={cn(
              "grid min-w-0 grid-cols-1 gap-y-2.5 @max-xl:mt-1.5 @xl:sticky @xl:col-start-2",
              rejectNote ? "@xl:row-start-3" : "@xl:row-start-2",
              pending ? "@xl:top-12.5" : "@xl:top-4",
            )}
          >
            <DuplicateBlock id={qa.duplicateOf.id} fallback={qa.duplicateOf.question} status={qa.duplicateOf.status} />
            {actions}
          </div>
        ) : (
          actions
        )}
      </div>
    </li>
  );
}

const QUESTION = "text-base/6 font-semibold [overflow-wrap:anywhere]";

/** 问题：第一条问法作标题，其余问法排在下一行 */
function QaHead({ qa }: { qa: Pick<KnowledgeQa, "questions"> }) {
  return (
    <div className="min-w-0">
      <h3 className={QUESTION}>{qa.questions[0]}</h3>
      {qa.questions.length > 1 && <p className="mt-0.5 text-xs/5 text-muted-foreground [overflow-wrap:anywhere]">另有问法：{qa.questions.slice(1).join(" / ")}</p>}
    </div>
  );
}

/** 回复：左侧一条细线，和问题、适用范围分开 */
function Answer({ text }: { text: string }) {
  return <p className="min-w-0 ps-3.5 text-sm leading-relaxed whitespace-pre-wrap shadow-[inset_var(--semantic-layout-hairline)_0_0_var(--aui-border-strong)] [overflow-wrap:anywhere]">{text}</p>;
}

/** 适用范围：产品、阶段、站点各一组，小标签在上、取值在下；一行放不下时整组换行 */
function ScopeFacts({ qa }: { qa: Pick<KnowledgeQa, "products" | "stage" | "markets"> }) {
  return (
    <dl className="flex min-w-0 flex-wrap gap-x-6 gap-y-2">
      <Fact label="产品">{productsText(qa.products)}</Fact>
      <Fact label="阶段">{stageText(qa.stage)}</Fact>
      <Fact label="站点">{marketsText(qa.markets)}</Fact>
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs/5 text-muted-foreground">{label}</dt>
      <dd className="text-sm/5 font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** 疑似重复：取已有那条的完整内容并排显示；取不到时只显示问法 */
function DuplicateBlock({ id, fallback, status }: { id: string; fallback: string; status: KnowledgeQa["status"] }) {
  const q = useQuery({ queryKey: qaItemKey(id), queryFn: () => api.get<KnowledgeQaResult>(`/api/v1/knowledge/qa/${id}`) });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className={SIDE_LABEL}>
        <span className="sr-only">疑似重复：</span>
        已有问答（{QA_STATUS_LABEL[status]}）
      </p>
      {q.data ? (
        <>
          <QaHead qa={q.data.qa} />
          <Answer text={q.data.qa.answer} />
          <ScopeFacts qa={q.data.qa} />
        </>
      ) : q.isError ? (
        <h3 className={QUESTION}>{fallback}</h3>
      ) : (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          正在取已有问答
        </div>
      )}
    </div>
  );
}

/** 驳回弹窗：?dialog=qa-reject&qa=<id>，原因选填 */
export function RejectDialog({ open, qaId, onClose }: { open: boolean; qaId: string | null; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {/* key：原因跟着这一次打开走。取消或关闭时不清空，面板退场时还是刚才填的；下次打开另一条才从空白开始 */}
        <RejectBody key={qaId ?? ""} open={open} qaId={qaId} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function RejectBody({ open, qaId, onClose }: { open: boolean; qaId: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const item = useQuery({ queryKey: qaItemKey(qaId ?? ""), queryFn: () => api.get<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qaId}`), enabled: open && Boolean(qaId) });
  const n = charCount(reason.trim());
  const tooLong = n > QA_REJECT_REASON_MAX;
  const reject = useMutation({
    mutationFn: () => api.post<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qaId}/reject`, { version: item.data!.qa.version, reason: reason.trim() || undefined }),
    onSuccess: () => {
      toast.success("已驳回，AI 不会引用这条候选");
      qc.invalidateQueries({ queryKey: qaKey });
      onClose();
    },
    onError: (e) => {
      if (staleRefresh(qc, e)) return onClose();
      toast.error(errorText(e));
    },
  });
  const ready = Boolean(item.data);
  return (
    <>
      <DialogHeader>
        <DialogTitle>驳回这条候选？</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">{item.data ? `「${item.data.qa.questions[0]}」驳回后不会发布，可以在「已驳回」里回看。` : "驳回后不会发布，可以在「已驳回」里回看。"}</DialogDescription>
      </DialogHeader>
      {item.isError ? (
        <ErrorState error={item.error} onRetry={() => item.refetch()} />
      ) : (
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready || tooLong || reject.isPending) return;
            reject.mutate();
          }}
        >
          <Field data-invalid={tooLong || undefined}>
            <div className="flex items-end justify-between gap-3">
              <FieldLabel htmlFor="qa-reject-reason">原因（选填）</FieldLabel>
              <span className={cn("text-xs tabular-nums", tooLong ? "text-destructive" : "text-muted-foreground")}>
                {n} / {QA_REJECT_REASON_MAX}
              </span>
            </div>
            <Textarea id="qa-reject-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如 与已有问答重复、资料已过期" aria-invalid={tooLong || undefined} aria-describedby={tooLong ? "qa-reject-error" : undefined} />
            {tooLong && <FieldError id="qa-reject-error">原因最多 {QA_REJECT_REASON_MAX} 个字</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" variant="destructive" aria-disabled={!ready || reject.isPending || undefined}>
              {reject.isPending && <Spinner />}
              驳回
            </Button>
          </DialogFooter>
        </form>
      )}
    </>
  );
}
