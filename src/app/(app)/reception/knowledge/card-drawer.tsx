"use client";

// 经验卡详情（PAGE-RECEPTION-KB 经验卡详情，API-KB-031、API-KB-033 至 API-KB-037）：?card=<id> 打开的弹窗。
// 阶段色带卡头（阶段、状态、AI 标记、标题、版本、近 30 天调用与成功率、操作）→ 最近一次改动（改动说明、逐句改了什么、AI 改卡的好处与复测前后回答）
// → 什么时候用 → 流程图（有上一版时可切「改前改后 / 只看当前」，步骤标改动、新增、删掉）→ 文字版步骤与话术 → 流程说明 → 效果、体检记录、版本
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, ArchiveRestoreIcon, BotIcon, CheckIcon, EyeIcon, PencilIcon, RotateCcwIcon, SearchXIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import {
  LEARNING_RESULT_LABEL,
  LEARNING_STATUS_LABEL,
  type CardContent,
  type CardDetail,
  type CardResult,
  type CardReviewItem,
  type CardVersionView,
  type ExperienceCard,
  type LearningTaskDetail,
} from "@/contracts/cards";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { MoreMenu } from "@/components/common/more-menu";
import { TagList } from "@/components/common/overflow-list";
import { Prop, PropGrid } from "@/components/common/prop-grid";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, errorText } from "@/lib/api";
import { diffCards } from "@/lib/card-form";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { diffCard, type CardDiff } from "./card-diff";
import { FlowChart, type FlowQa } from "./card-flow";
import { CardSteps } from "./card-steps";
import { AiBadge, STAGE_ICON, STAGE_NAME, STAGE_SOFT, STAGE_TONE, StateTag, cardStateOf, qaCount, successOf } from "./card-wallet";
import { ArchiveDialogs } from "./check/archive";
import { canDirect, useKbScope } from "./check/shared";
import { adoptionRate, cardItemKey, cardsKey, editRate, handoffRate, modeText, shadowSameRate, usePublishedQa, useCardParams } from "./cards-ui";
import { marketsText, useUrlParams } from "./knowledge-ui";
import { learningItemKey } from "./learning/learning-ui";
import { productsText, stageText, useProducts } from "./qa-ui";

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export function CardDrawer({ me }: { me: Me }) {
  const p = useCardParams();
  return (
    <Dialog open={p.drawerOpen} onOpenChange={(o) => !o && p.closeDrawer()}>
      <DialogContent
        // AI 改过的卡要并排两张流程图，宽屏放宽到 6xl
        className="gap-0 overflow-x-clip p-0 sm:max-w-3xl lg:has-[[data-compare]]:max-w-6xl"
        aria-describedby={undefined}
        // 打开它的那张卡已不在（删除后、或从草稿依据直接打开）时焦点落到经验卡页签的标题上
        onCloseAutoFocus={() =>
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) document.getElementById("kb-cards-title")?.focus();
          })
        }
      >
        {p.drawerOpen && p.cardId && <DetailBody key={p.cardId} me={me} cardId={p.cardId} onClose={p.closeDrawer} onEdit={() => p.openEdit(p.cardId!)} />}
      </DialogContent>
    </Dialog>
  );
}

function DetailBody({ me, cardId, onClose, onEdit }: { me: Me; cardId: string; onClose: () => void; onEdit: () => void }) {
  const valid = isUuid(cardId);
  const q = useQuery({ queryKey: cardItemKey(cardId), queryFn: () => api.get<CardDetail>(`/api/v1/knowledge/cards/${cardId}`), enabled: valid });
  const notFound = !valid || (q.error instanceof ApiError && q.error.status === 404);
  if (notFound || q.isError)
    return (
      <div className="grid gap-2 p-5 sm:p-6">
        <DialogTitle className="pr-8 text-lg">经验卡</DialogTitle>
        {notFound ? (
          <EmptyState
            icon={SearchXIcon}
            title="找不到这张经验卡"
            description="它可能已被删除；草稿里的旧链接也会落到这里。"
            action={
              <Button variant="outline" onClick={onClose}>
                回到经验卡
              </Button>
            }
          />
        ) : (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        )}
      </div>
    );
  if (!q.data)
    return (
      <div className="grid gap-4 p-5 sm:p-6">
        <DialogTitle className="pr-8 text-lg">经验卡</DialogTitle>
        <Skeleton className="h-4 w-48 bg-muted" />
        <LoadingRows rows={6} />
      </div>
    );
  return <DetailContent me={me} detail={q.data} onClose={onClose} onEdit={onEdit} />;
}

function useCardAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ card, action, body }: { card: ExperienceCard; action: "restore" | "seen" | "sample-seen" | "rollback"; body?: Record<string, unknown> }) =>
      api.post<CardResult>(`/api/v1/knowledge/cards/${card.id}/${action}`, { version: card.version, ...body }),
    onSuccess: (r, { action, body }) => {
      const text = {
        restore: "已恢复发布",
        seen: "已标为看过",
        "sample-seen": "已标为看过，没问题",
        rollback: `已回退到第 ${body?.toVersion} 版，保存为第 ${r.card.version} 版`,
      }[action];
      toast.success(text);
      qc.invalidateQueries({ queryKey: cardsKey });
      qc.invalidateQueries({ queryKey: cardItemKey(r.card.id) });
      // 抽查看过会改底栏知识库入口的待办数
      if (action === "sample-seen") qc.invalidateQueries({ queryKey: ["nav-summary"] });
    },
    onError: (e, { card }) => {
      if (e instanceof ApiError && e.status === 409) {
        toast.error("这张经验卡刚被别人改过，已刷新，请核对后再试。");
        qc.invalidateQueries({ queryKey: cardsKey });
        return qc.invalidateQueries({ queryKey: cardItemKey(card.id) });
      }
      toast.error(errorText(e));
    },
  });
}

/** 当前版本有上一版时就有改前改后可比（人改的、Agent 改的都算） */
function revisionOf(detail: CardDetail) {
  const [cur, prev] = detail.versions;
  if (!cur || !prev || cur.version !== detail.card.version) return null;
  return { cur, prev };
}

/** 上一版 → 当前版改了什么：问答、产品换成名字，删了的写「已删除」 */
function useRevisionDiff(card: ExperienceCard, prev: CardVersionView | undefined, qa: (id: string) => FlowQa | undefined): CardDiff | null {
  const products = useProducts();
  const items = products.data?.items;
  return useMemo(() => {
    if (!prev) return null;
    const current: CardContent = { ...card, productIds: card.products.map((p) => p.id), qaIds: [] };
    return diffCard(prev.snapshot, current, {
      qa: (id) => qa(id)?.question ?? "（已删除的问答）",
      product: (id) => card.products.find((p) => p.id === id)?.name ?? items?.find((p) => p.id === id)?.name ?? "（已删除的产品）",
      stage: stageText,
      markets: marketsText,
      lang: (l) => LANG_LABEL[l] ?? l,
    });
    // qa 每次渲染都是新函数，内容跟着卡与产品列表变
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, prev, items]);
}

type FlowView = "compare" | "current";

/** 问答 ID → 问法：先看这张卡关联的（带状态），再看已发布列表（旧版本里挂过、现在没挂的） */
function useQaLookup(card: ExperienceCard) {
  const published = usePublishedQa();
  return (id: string): FlowQa | undefined => {
    const own = card.qa.find((q) => q.id === id);
    if (own) return own;
    const q = published.data?.items.find((x) => x.id === id);
    return q ? { id: q.id, question: q.questions[0], status: q.status, langs: q.answerVariants.map((v) => v.lang) } : undefined;
  };
}

function DetailContent({ me, detail, onClose, onEdit }: { me: Me; detail: CardDetail; onClose: () => void; onEdit: () => void }) {
  const c = detail.card;
  const tz = me.active.timezone;
  const qc = useQueryClient();
  const { update } = useUrlParams();
  const act = useCardAction();
  const qa = useQaLookup(c);
  const direct = canDirect(useKbScope().data, c.markets);
  const [archiving, setArchiving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.delete(`/api/v1/knowledge/cards/${c.id}`),
    onSuccess: () => {
      toast.success(`已删除经验卡「${c.title}」`);
      setConfirmDelete(false);
      qc.invalidateQueries({ queryKey: cardsKey });
      onClose();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const busy = act.isPending;
  const s = c.stats;
  const success = successOf(s);
  const rev = revisionOf(detail);
  const diff = useRevisionDiff(c, rev?.prev, qa);
  // Agent 改过还没人看的卡默认看对比，其余默认只看当前
  const [view, setView] = useState<FlowView>(c.agentUnseen ? "compare" : "current");
  const comparing = Boolean(rev && diff) && view === "compare";
  const manage = me.active.permissions.includes("knowledge.manage");
  const state = cardStateOf(c);
  const Icon = STAGE_ICON[c.stage];
  const openQa = (id: string) => update({ dialog: "qa", qa: id, card: null }, "push");
  const author = c.lastAuthor === "agent" ? "Agent" : (c.updatedByName ?? c.createdByName ?? "—");
  return (
    <article className="min-w-0" data-compare={comparing ? "" : undefined}>
      <header className="grid gap-3 px-5 pt-5 pb-4 sm:px-6" style={{ background: STAGE_SOFT[c.stage] }}>
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <span className="inline-flex items-center gap-1.5 rounded-(--semantic-radius-pill) bg-(--semantic-color-surface-raised) px-2.5 py-0.5 text-xs font-semibold">
            <Icon className="size-3.5" style={{ color: STAGE_TONE[c.stage] }} aria-hidden />
            {STAGE_NAME[c.stage]}
          </span>
          <StateTag state={state} />
          {c.agentUnseen && <AiBadge />}
        </div>
        <DialogTitle className="text-xl leading-snug font-semibold [overflow-wrap:anywhere] sm:text-2xl">{c.title}</DialogTitle>
        <DialogDescription asChild>
          <p className="text-sm text-muted-foreground">
            第 {c.version} 版 · {author} · {inTz(c.updatedAt ?? c.createdAt, tz)}
          </p>
        </DialogDescription>
        <PropGrid cols={3} className="mt-1">
          <Prop label="近 30 天调用" numeric>{`${s.calls} 次`}</Prop>
          <Prop label="调用成功率" numeric hint={success.hint}>
            {success.rate === null ? `样本不足 ${s.successCount}/${s.resolvedCount}` : success.text}
          </Prop>
          <Prop label="问答" numeric>{`${qaCount(c)} 条`}</Prop>
          <Prop label="适用产品">{productsText(c.products)}</Prop>
          <Prop label="站点">{marketsText(c.markets)}</Prop>
          {c.tags.length > 0 && (
            <Prop label="标签">
              <TagList items={c.tags} max={4} />
            </Prop>
          )}
        </PropGrid>
        {state === "unseen" && <p className="text-xs text-muted-foreground">{c.confirmedByName} 确认发布，被抽查抽中，组长还没看过。</p>}
        {c.status === "published" && !c.embedded && <p className="text-xs text-(--semantic-color-feedback-warning)">检索向量生成中，最多 5 分钟后 AI 出稿才找得到这张卡</p>}
        <div className="flex flex-wrap gap-2">
          {state === "unseen" && manage && (
            <Button size="sm" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ card: c, action: "sample-seen" })}>
              {busy && act.variables?.action === "sample-seen" ? <Spinner /> : <CheckIcon />}
              看过没问题
            </Button>
          )}
          <Button size="sm" variant="outline" className="bg-(--semantic-color-surface-raised)" onClick={onEdit}>
            <PencilIcon />
            编辑
          </Button>
          {c.agentUnseen && rev?.cur.author !== "agent" && (
            <Button size="sm" variant="outline" className="bg-(--semantic-color-surface-raised)" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ card: c, action: "seen" })}>
              {busy && act.variables?.action === "seen" ? <Spinner /> : <EyeIcon />}
              标为已看
            </Button>
          )}
          {/* 下架、恢复与删除不常用，收进「更多」；删除照旧走确认框 */}
          {busy && act.variables?.action === "restore" ? (
            <span className="inline-flex size-8 items-center justify-center" role="status" aria-label="正在恢复发布">
              <Spinner />
            </span>
          ) : (
            <MoreMenu
              label={`经验卡「${c.title}」更多操作`}
              variant="outline"
              className="bg-(--semantic-color-surface-raised) pointer-coarse:size-11"
              actions={[
                c.status === "published"
                  ? { label: direct ? "下架" : "提交下架", icon: ArchiveIcon, disabled: busy, run: () => setArchiving(true) }
                  : { label: "恢复发布", icon: ArchiveRestoreIcon, disabled: busy || !direct, run: () => act.mutate({ card: c, action: "restore" }) },
                { label: "删除", icon: Trash2Icon, destructive: true, disabled: !direct, run: () => setConfirmDelete(true) },
              ]}
            />
          )}
        </div>
      </header>

      <div className="grid gap-6 px-4 py-5 sm:px-6">
        {rev && diff && <RevisionNote me={me} card={c} cur={rev.cur} prev={rev.prev} diff={diff} reviews={detail.reviews} act={act} />}
        <Conditions card={c} />
        {rev && diff && comparing ? (
          <RevisionFlows card={c} prev={rev.prev} diff={diff} qa={qa} onOpenQa={openQa} toggle={<ViewToggle value={view} onChange={setView} />} />
        ) : (
          <section aria-labelledby="card-flow-title" className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <FlowHeading id="card-flow-title" />
              {rev && diff && <ViewToggle value={view} onChange={setView} />}
            </div>
            <FlowChart steps={c.steps} qa={qa} onOpenQa={openQa} />
          </section>
        )}
        <CardSteps card={c} qa={qa} onOpenQa={openQa} readOnly={!manage} />
        {!comparing && <Notes text={c.tips} />}
        <Section title="近 30 天效果">
          {s.calls === 0 ? (
            <p className="text-sm text-muted-foreground">近 30 天 AI 出稿还没有用到这张卡。</p>
          ) : (
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <Metric label="调用" value={`${s.calls} 次`} />
              <Metric label="调用成功率" value={success.rate === null ? "样本不足" : success.text} hint={`成功 ${s.successCount} · 有结果 ${s.resolvedCount}`} />
              <Metric label="采纳率" value={adoptionRate(s)} hint={`原样 ${s.sent} · 改后 ${s.edited} · 弃用 ${s.ignored}`} />
              <Metric label="改写率" value={editRate(s)} />
              <Metric label="转人工率" value={handoffRate(s)} hint={`转人工或建工单 ${s.handoffs} 次`} />
              {s.shadowSame + s.shadowPartial + s.shadowDifferent > 0 && <Metric label="影子一致" value={shadowSameRate(s)} hint={`一致 ${s.shadowSame} · 部分 ${s.shadowPartial} · 不同 ${s.shadowDifferent}`} />}
            </dl>
          )}
        </Section>
        <Reviews me={me} reviews={detail.reviews} />
        {/* key：版本变了（编辑、回退、Agent 改卡）时对比重新默认为「上一版 → 当前版」 */}
        <Versions key={c.version} me={me} card={c} versions={detail.versions} />
      </div>
      <ArchiveDialogs target={archiving ? { kind: "card", id: c.id, version: c.version, name: c.title, markets: c.markets, hint: `近 30 天调用过 ${s.calls} 次。` } : null} onClose={() => setArchiving(false)} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`删除经验卡「${c.title}」？`}
        desc="删除后不能恢复，版本记录一起删掉；已出的草稿里仍显示当时用的卡名。只想暂时停用请用「下架」。"
        confirmText="删除"
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </article>
  );
}

export function FlowHeading({ id, children }: { id: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h3 id={id} className="font-semibold">
        {children ?? "处理流程"}
      </h3>
      <span className="text-xs text-muted-foreground">点方框看这一步的全文、分支和调取的问答</span>
    </div>
  );
}

function ViewToggle({ value, onChange }: { value: FlowView; onChange: (v: FlowView) => void }) {
  return (
    <ToggleGroup type="single" variant="segment" size="sm" value={value} onValueChange={(v) => v && onChange(v as FlowView)} aria-label="流程图看哪一版">
      <ToggleGroupItem value="compare">改前改后</ToggleGroupItem>
      <ToggleGroupItem value="current">只看当前</ToggleGroupItem>
    </ToggleGroup>
  );
}

export function Conditions({ card }: { card: Pick<CardContent, "conditions" | "conditionMode"> }) {
  return (
    <section className="grid gap-2" aria-labelledby="card-cond-title">
      <h3 id="card-cond-title" className="font-semibold">
        什么时候用这张卡
        <span className="ml-2 text-sm font-normal text-muted-foreground">{modeText(card.conditionMode)}</span>
      </h3>
      <ConditionList items={card.conditions} />
    </section>
  );
}

function ConditionList({ items, compact }: { items: string[]; compact?: boolean }) {
  return (
    <ul className={cn("grid gap-1", compact && "text-sm")}>
      {items.map((x, i) => (
        <li key={i} className="rounded-(--semantic-radius-sm) bg-(--semantic-color-surface-sunken) px-3 py-2 [overflow-wrap:anywhere]">
          {x}
        </li>
      ))}
    </ul>
  );
}

/** 流程说明：直接用沟通提示字段 */
export function Notes({ text, compact }: { text: string | null; compact?: boolean }) {
  return (
    <section className={cn("grid gap-1.5 border-t border-border pt-4", compact && "text-sm")} aria-label="流程说明">
      <h3 className={cn("font-semibold", compact && "text-sm")}>流程说明</h3>
      {text ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p> : <p className="text-muted-foreground">这张卡还没有写流程说明。</p>}
    </section>
  );
}

/**
 * 最近一次改动：第几版到第几版、谁改的、改动说明（AI 改卡是为什么改）、逐句改了什么；
 * AI 改卡另写改后的好处、出处与复测前后的回答，没看过时可标为已看或退回上一版，看过后只留一句
 */
function RevisionNote({
  me,
  card,
  cur,
  prev,
  diff,
  reviews,
  act,
}: {
  me: Me;
  card: ExperienceCard;
  cur: CardVersionView;
  prev: CardVersionView;
  diff: CardDiff;
  reviews: CardReviewItem[];
  act: ReturnType<typeof useCardAction>;
}) {
  const { update } = useUrlParams();
  const [confirmBack, setConfirmBack] = useState(false);
  const busy = act.isPending;
  const agent = cur.author === "agent";
  const fromReview = reviews.some((r) => r.version === cur.version);
  const benefits = (agent && cur.benefits) || [];
  const seenBy = cur.seenByName && cur.seenByName !== me.user.name ? `${cur.seenByName} 已看过这次优化。` : "你已看过这次优化。";
  const when = inTz(cur.createdAt, me.active.timezone);
  return (
    <section className={cn("grid gap-4 rounded-(--semantic-radius-lg) p-4 sm:p-5", agent ? "bg-(--semantic-color-surface-warm)" : "bg-(--semantic-color-surface-sunken)")} aria-labelledby="card-rev-title">
      <div className="flex flex-wrap items-start gap-3">
        {agent ? <BotIcon className="mt-0.5 size-5 shrink-0" aria-hidden /> : <PencilIcon className="mt-0.5 size-5 shrink-0" aria-hidden />}
        <div className="min-w-0 flex-1">
          <h3 id="card-rev-title" className="font-semibold">
            {agent ? "AI 优化了这张卡" : "最近一次改动"}：第 {prev.version} 版 → 第 {cur.version} 版
          </h3>
          <p className="text-sm text-muted-foreground">
            {agent ? `${fromReview ? "按卡体检" : "从客服会话学习"}，${when}` : `${cur.memberName ?? "—"} · ${when}`}
            {cur.retest && `；复测${cur.retest.passed ? "通过" : "没通过"}，回归用例 ${cur.retest.regressions} 个`}
            {cur.learningTaskId && (
              <>
                {" · "}
                <button
                  type="button"
                  className="focus-ring rounded-sm text-(--semantic-color-text-link) underline-offset-4 hover:underline"
                  onClick={() => update({ tab: "learning", task: cur.learningTaskId, card: null }, "push")}
                >
                  查看任务
                </button>
              </>
            )}
          </p>
        </div>
      </div>
      <div className={cn("grid gap-5", benefits.length > 0 && "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]")}>
        <div className="grid content-start gap-1.5">
          <h4 className="text-sm font-semibold">{agent ? "为什么改" : "改动说明"}</h4>
          <p className={cn("leading-7 [overflow-wrap:anywhere]", !cur.note && "text-muted-foreground")}>{cur.note ?? (agent ? "这次改动没有写原因。" : "这次改动没有写说明。")}</p>
        </div>
        {benefits.length > 0 && (
          <div className="grid content-start gap-2">
            <h4 className="text-sm font-semibold">改后的好处</h4>
            <ul className="grid gap-2 sm:grid-cols-2">
              {benefits.map((b, i) => (
                <li key={i} className="grid content-start gap-1 rounded-(--semantic-radius-md) bg-(--semantic-color-surface-raised) p-3">
                  <p className="font-semibold [overflow-wrap:anywhere]">{b.title}</p>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{b.detail}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="grid content-start gap-1.5">
        <h4 className="text-sm font-semibold">改了什么</h4>
        {diff.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">标题、条件、步骤、分支、问答和话术都和第 {prev.version} 版一样。</p>
        ) : (
          <ul className="grid list-disc gap-1 pl-5 text-sm marker:text-muted-foreground">
            {diff.lines.map((x, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {x}
              </li>
            ))}
          </ul>
        )}
      </div>
      {agent && cur.learningTaskId && <RetestCompare taskId={cur.learningTaskId} />}
      {agent &&
        (card.agentUnseen ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ card, action: "seen" })}>
              {busy && act.variables?.action === "seen" && <Spinner />}
              没问题，标为已看
            </Button>
            <Button variant="outline" size="sm" className="bg-(--semantic-color-surface-raised)" onClick={() => setConfirmBack(true)}>
              <RotateCcwIcon aria-hidden />
              退回第 {prev.version} 版
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{seenBy}</p>
        ))}
      <ConfirmDialog
        open={confirmBack}
        onOpenChange={setConfirmBack}
        title={`退回第 ${prev.version} 版？`}
        desc={`用第 ${prev.version} 版的内容保存为新的第 ${card.version + 1} 版并立即生效；AI 改的第 ${cur.version} 版仍留在版本记录里。`}
        confirmText="退回"
        pending={busy}
        onConfirm={() => act.mutate({ card, action: "rollback", body: { toVersion: prev.version } }, { onSettled: () => setConfirmBack(false) })}
      />
    </section>
  );
}

/** AI 改卡的复测：原问题改前改后的回答并排（改前取分析时的试跑），下面是回归用例；学习任务取不到（已清理）就不显示 */
function RetestCompare({ taskId }: { taskId: string }) {
  const q = useQuery({ queryKey: learningItemKey(taskId), queryFn: () => api.get<LearningTaskDetail>(`/api/v1/knowledge/learning/${taskId}`), retry: false });
  const t = q.data?.task;
  if (q.isPending) return <Skeleton className="h-24 w-full bg-(--semantic-color-surface-raised)" />;
  if (!t?.retest) return null;
  const rows = [
    { question: t.testQuestion ?? t.test?.question ?? "买家的原问题", before: t.test?.before.reply ?? null, after: t.retest.original.reply, tag: "原问题" },
    ...t.retest.regressions.map((r) => ({ question: r.question, before: r.before.reply, after: r.after.reply, tag: r.notWorse ? "回归用例" : "回归用例 · 变差" })),
  ];
  return (
    <div className="grid content-start gap-2">
      <h4 className="text-sm font-semibold">复测前后的回答</h4>
      <ol className="grid gap-3">
        {rows.map((r, i) => (
          <li key={i} className="grid gap-1.5">
            <p className="text-sm [overflow-wrap:anywhere]">
              <span className="mr-2 text-xs text-muted-foreground">{r.tag}</span>
              {r.question}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid content-start gap-0.5 rounded-(--semantic-radius-md) bg-(--semantic-color-surface-raised) p-3 text-sm">
                <span className="text-xs text-muted-foreground">改前</span>
                <p className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", r.before === null && "text-muted-foreground")}>{r.before === null ? "分析时没有试跑改前的回答" : r.before || "（空回复）"}</p>
              </div>
              <div className="grid content-start gap-0.5 rounded-(--semantic-radius-md) border border-(--semantic-color-text-link) bg-(--semantic-color-surface-raised) p-3 text-sm">
                <span className="text-xs text-muted-foreground">改后</span>
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{r.after || "（空回复）"}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

type Side = "before" | "after";

/** 改前、改后两版流程图并排，改过的步骤标「改动 / 新增 / 删掉」；窄屏一次看一版。调用条件也改了时，每栏另列这一版的条件 */
function RevisionFlows({
  card,
  prev,
  diff,
  qa,
  onOpenQa,
  toggle,
}: {
  card: ExperienceCard;
  prev: CardVersionView;
  diff: CardDiff;
  qa: (id: string) => FlowQa | undefined;
  onOpenQa: (id: string) => void;
  toggle: React.ReactNode;
}) {
  const [side, setSide] = useState<Side>("after");
  const before = prev.snapshot;
  const condChanged = before.conditionMode !== card.conditionMode || before.conditions.join("\n") !== card.conditions.join("\n");
  const columns: Array<{ side: Side; title: string; flow: Pick<CardContent, "steps" | "tips" | "conditions" | "conditionMode">; marks: CardDiff["before"] }> = [
    { side: "before", title: `改前 · 第 ${prev.version} 版`, flow: before, marks: diff.before },
    { side: "after", title: `改后 · 第 ${card.version} 版（当前）`, flow: card, marks: diff.after },
  ];
  return (
    <section className="grid gap-3" aria-labelledby="card-compare-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FlowHeading id="card-compare-title">改前改后对比</FlowHeading>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="segment" size="sm" value={side} onValueChange={(v) => v && setSide(v as Side)} aria-label="看哪一版" className="lg:hidden">
            <ToggleGroupItem value="before">改前</ToggleGroupItem>
            <ToggleGroupItem value="after">改后</ToggleGroupItem>
          </ToggleGroup>
          {toggle}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">改过的步骤标了「改动 / 新增 / 删掉」。</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {columns.map((v) => (
          <section
            key={v.side}
            className={cn(
              "min-w-0 flex-col gap-4 rounded-(--semantic-radius-lg) border p-3 sm:p-4 lg:flex",
              v.side === "after" ? "border-(--semantic-color-text-link)" : "border-border",
              side === v.side ? "flex" : "hidden",
            )}
            aria-label={v.title}
          >
            <h4 className="flex items-center gap-2 font-semibold">
              <span className={cn("size-2 rounded-full", v.side === "after" ? "bg-(--semantic-color-text-link)" : "bg-(--semantic-color-text-tertiary)")} aria-hidden />
              {v.title}
              <span className="text-sm font-normal text-muted-foreground tabular-nums">{v.flow.steps.length} 步</span>
            </h4>
            {condChanged && (
              <div className="grid gap-1.5">
                <p className="text-sm font-semibold">
                  调用条件<span className="ml-2 font-normal text-muted-foreground">{modeText(v.flow.conditionMode)}</span>
                </p>
                <ConditionList items={v.flow.conditions} compact />
              </div>
            )}
            <FlowChart steps={v.flow.steps} qa={qa} onOpenQa={onOpenQa} compact label={`${v.title}的处理流程图`} marks={v.marks} />
            <Notes text={v.flow.tips} compact />
          </section>
        ))}
      </div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

/** 体检记录：最近 10 次按卡体检的日期、结论与理由；改了卡的跳到版本列表里那一版 */
function Reviews({ me, reviews }: { me: Me; reviews: CardReviewItem[] }) {
  const { update } = useUrlParams();
  const toVersion = (n: number) => {
    const el = document.getElementById(`card-v-${n}`);
    el?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el?.focus({ preventScroll: true });
  };
  const verdict = (r: CardReviewItem) => (r.status === "closed" || r.status === "published") && r.result ? LEARNING_RESULT_LABEL[r.result] : LEARNING_STATUS_LABEL[r.status];
  return (
    <Section title="体检记录">
      {reviews.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没体检过。近 7 天用到这张卡的草稿有 3 份以上、其中有被改写或弃用的，Agent 每天会把它们汇总起来看要不要改这张卡。</p>
      ) : (
        <ol className="flex flex-col divide-y divide-line">
          {reviews.map((r) => (
            <li key={r.taskId} className="flex flex-col gap-0.5 py-2 text-sm">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-xs text-muted-foreground tabular-nums">{inTz(r.createdAt, me.active.timezone, "yyyy-MM-dd")}</span>
                <span className={cn("font-medium", r.status === "failed" || r.result === "retest_failed" ? "text-destructive" : r.status === "pending_review" ? "text-(--semantic-color-feedback-warning)" : undefined)}>{verdict(r)}</span>
                {r.version !== null && (
                  <button type="button" className="focus-ring rounded-sm text-xs text-(--semantic-color-text-link) hover:underline" onClick={() => toVersion(r.version!)}>
                    改成第 {r.version} 版
                  </button>
                )}
                <button type="button" className="focus-ring ml-auto rounded-sm text-xs text-(--semantic-color-text-link) hover:underline" onClick={() => update({ tab: "learning", task: r.taskId, card: null }, "push")}>
                  查看任务
                </button>
              </p>
              {r.reason && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.reason}</p>}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

/** 版本列表与逐字段对比：默认比较当前版与上一版；可选任意两版；非当前版可回退（写一个新版本） */
function Versions({ me, card, versions }: { me: Me; card: ExperienceCard; versions: CardVersionView[] }) {
  const tz = me.active.timezone;
  const products = useProducts();
  const qa = usePublishedQa();
  const act = useCardAction();
  const nums = versions.map((v) => v.version);
  const [to, setTo] = useState(nums[0]);
  const [from, setFrom] = useState(nums[1] ?? nums[0]);
  const [rollbackTo, setRollbackTo] = useState<CardVersionView | null>(null);
  const a = versions.find((v) => v.version === from);
  const b = versions.find((v) => v.version === to);
  const productName = (id: string) => products.data?.items.find((p) => p.id === id)?.name ?? "（已删除的产品）";
  const qaName = (id: string) => qa.data?.items.find((q) => q.id === id)?.questions[0] ?? "（已下架或已删除的问答）";
  const diffs = a && b && a.version !== b.version ? diffCards(a.snapshot, b.snapshot, { product: productName, qa: qaName, stage: stageText, markets: marketsText, lang: (l) => LANG_LABEL[l] ?? l }).filter((d) => d.before !== d.after) : [];
  const versionLabel = (v: CardVersionView) => `第 ${v.version} 版 · ${v.author === "agent" ? "Agent" : (v.memberName ?? "—")}`;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="card-versions-title">
      <h3 id="card-versions-title" className="text-sm font-semibold">
        版本（{versions.length}）
      </h3>
      <ol className="flex flex-col divide-y divide-line">
        {versions.map((v) => (
          <li key={v.version} id={`card-v-${v.version}`} tabIndex={-1} className="flex scroll-mt-2 flex-wrap items-start justify-between gap-2 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium tabular-nums">第 {v.version} 版</span>
                <span className="text-muted-foreground">{v.author === "agent" ? "Agent" : (v.memberName ?? "—")}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{inTz(v.createdAt, tz)}</span>
                {v.version === card.version && <span className="text-xs text-(--semantic-color-text-link)">当前</span>}
              </p>
              {v.note && <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{v.note}</p>}
              {v.retest && (
                <p className={cn("mt-0.5 text-xs", v.retest.passed ? "text-muted-foreground" : "text-destructive")}>
                  复测{v.retest.passed ? "通过" : "没通过"} · 回归用例 {v.retest.regressions} 个{v.retest.failReason ? ` · ${v.retest.failReason}` : ""}
                </p>
              )}
              {v.author === "agent" && v.seenByName && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {v.seenByName} {v.seenAt ? inTz(v.seenAt, tz) : ""} 看过
                </p>
              )}
            </div>
            {v.version !== card.version && (
              <Button type="button" variant="outline" size="sm" onClick={() => setRollbackTo(v)}>
                <RotateCcwIcon />
                回退到这一版
              </Button>
            )}
          </li>
        ))}
      </ol>
      {versions.length > 1 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">对比</span>
            <Select value={String(from)} onValueChange={(v) => setFrom(Number(v))}>
              <SelectTrigger size="sm" aria-label="对比的旧版本">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.version} value={String(v.version)}>
                    {versionLabel(v)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-muted-foreground">→</span>
            <Select value={String(to)} onValueChange={(v) => setTo(Number(v))}>
              <SelectTrigger size="sm" aria-label="对比的新版本">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.version} value={String(v.version)}>
                    {versionLabel(v)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {from === to ? (
            <p className="text-sm text-muted-foreground">选两个不同的版本看改了什么。</p>
          ) : diffs.length === 0 ? (
            <p className="text-sm text-muted-foreground">这两版内容一样。</p>
          ) : (
            <dl className="flex flex-col gap-3">
              {diffs.map((d) => (
                <div key={d.key} className="flex flex-col gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">{d.label}</dt>
                  <dd className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex flex-col gap-0.5 rounded-md bg-muted px-2 py-1.5">
                      <span className="text-xs text-muted-foreground">第 {from} 版</span>
                      <p className="text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{d.before}</p>
                    </div>
                    <div className="flex flex-col gap-0.5 rounded-md bg-accent px-2 py-1.5">
                      <span className="text-xs text-muted-foreground">第 {to} 版</span>
                      <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{d.after}</p>
                    </div>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(rollbackTo)}
        onOpenChange={(o) => !o && setRollbackTo(null)}
        title={`回退到第 ${rollbackTo?.version ?? ""} 版？`}
        desc={`用第 ${rollbackTo?.version ?? ""} 版的内容保存为新的第 ${card.version + 1} 版并立即生效；现在的第 ${card.version} 版仍留在版本记录里。`}
        confirmText="回退"
        pending={act.isPending}
        onConfirm={() => rollbackTo && act.mutate({ card, action: "rollback", body: { toVersion: rollbackTo.version } }, { onSettled: () => setRollbackTo(null) })}
      />
    </section>
  );
}
