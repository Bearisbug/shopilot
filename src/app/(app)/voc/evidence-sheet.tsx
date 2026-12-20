"use client";

// 原文追溯（FLOW-VOC、REQ-OPS-002）：抽屉里先列会话段（按开始时间从新到旧，每页 VOC_SEGMENT_PAGE 段），点一段看原文与译文；
// 原文页能「标不符合」（PUT 纠错）和撤销（DELETE），保存后统计按改后标签重算；也能勾选本段消息「提交会话学习」，和工作台提交学习同一个接口（API-CONV-018）。
// 只有管理员与组长进得来这一页，原文不遮。
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, BotIcon, ExternalLinkIcon, GraduationCapIcon, QuoteIcon, ThumbsDownIcon, Undo2Icon, UserIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Facts } from "@/components/common/facts";
import { TruncateText } from "@/components/common/truncate";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { VOC_MESSAGE_LIMIT, VOC_SEGMENT_PAGE, type VocMessage, type VocOverview, type VocQuery, type VocSegmentDetail, type VocSegmentItem, type VocSegmentList } from "@/contracts/voc";
import { LEARNING_MESSAGES_MAX } from "@/contracts/cards";
import type { IssueCategoryList } from "@/contracts/issues";
import { VOC_CONCERNS, VOC_SCENES, type VocConcernCode, type VocSceneCode } from "@/contracts/voc-insights";
import { api, errorText } from "@/lib/api";
import { PLATFORM_LABEL, inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { LearningBar, useLearnedMessages } from "../wb/learning-bar";
import { CorrectionDialog } from "./correction-dialog";
import { VocEmpty } from "./voc-parts";
import { STAGE_LABEL, periodLabel, segmentsQs, type Evidence, type VocNames, type VocParams } from "./voc-lib";

const ROLE_LABEL: Record<VocMessage["role"], string> = { buyer: "买家", agent: "客服", ai: "AI", platform_human: "平台后台客服" };
const TYPE_LABEL: Record<string, string> = {
  image: "图片",
  video: "视频",
  sticker: "表情",
  order_card: "订单卡",
  product_card: "商品卡",
  return_card: "退货退款卡",
  logistics_card: "物流卡",
  coupon_card: "优惠券卡",
};

type Ctx = { d: VocOverview; names: VocNames; tz: string };

export function EvidenceSheet({ params, ...ctx }: { params: VocParams } & Ctx) {
  const e = params.evidence;
  return (
    <Sheet open={e !== null} onOpenChange={(o) => !o && params.closeEvidence()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-xl">
        {e &&
          (params.segment ? (
            <SegmentDetail key={params.segment} id={params.segment} onBack={params.closeSegment} {...ctx} />
          ) : (
            <SegmentList key={segmentsQs(params.query, e)} q={params.query} e={e} onOpen={params.openSegment} {...ctx} />
          ))}
      </SheetContent>
    </Sheet>
  );
}

/** 抽屉标题：限定了什么就写什么；什么都没限定是这段时间的全部原文 */
function scopeTitle(e: Evidence, d: VocOverview, names: VocNames): string {
  const week = e.week !== undefined ? d.weeks[e.week] : undefined;
  const parts = [
    e.productCategory === undefined ? undefined : e.productCategory || "未填类目的产品",
    e.scene && VOC_SCENES[e.scene as VocSceneCode],
    e.concern && VOC_CONCERNS[e.concern as VocConcernCode]?.name,
    e.categoryId && names.category(e.categoryId),
    e.productId && names.product(e.productId),
    week && periodLabel([week]),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "全部原文";
}

/** 二级名：和纠错弹窗共用同一份问题类别清单；没有二级（未细分）时为 null */
function useSubcategoryName(id: string | null | undefined): string | null {
  const cats = useQuery({ queryKey: ["voc", "issue-categories"], queryFn: () => api.get<IssueCategoryList>("/api/v1/issue-categories"), enabled: Boolean(id) });
  return (id && cats.data?.items.flatMap((c) => c.subcategories).find((s) => s.id === id)?.name) || null;
}

/** 当前标签与纠错状态：类别后面带二级；剔除的段仍列在原来那一格，方便撤销 */
function Labels({ it, names }: { it: VocSegmentItem; names: VocNames }) {
  const sub = useSubcategoryName(it.subcategoryId);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge className="max-w-full bg-(--semantic-color-dashboard-pink-soft) text-(--semantic-color-dashboard-pink-text)">
        <TruncateText text={`${names.category(it.categoryId)}${sub ? ` / ${sub}` : ""}`} />
      </Badge>
      <Badge variant="secondary" className="max-w-full">
        <TruncateText text={names.product(it.productId)} />
      </Badge>
      {it.correction?.notBuyer ? (
        <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--semantic-color-feedback-warning)">已剔除</Badge>
      ) : (
        it.correction && <Badge variant="secondary">已纠错</Badge>
      )}
    </span>
  );
}

function SegmentList({ q, e, d, names, tz, onOpen }: { q: VocQuery; e: Evidence; onOpen: (id: string) => void } & Ctx) {
  const qs = segmentsQs(q, e);
  const list = useInfiniteQuery({
    queryKey: ["voc", "segments", qs],
    queryFn: ({ pageParam }) => api.get<VocSegmentList>(`/api/v1/voc/segments?${qs}${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const scope = [periodLabel(d.weeks), !e.productId && q.productId && names.product(q.productId), q.market && names.market(q.market)].filter(Boolean).join(" · ");

  return (
    <>
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle className="[overflow-wrap:anywhere]">{scopeTitle(e, d, names)}</SheetTitle>
        <SheetDescription>
          {scope}。{e.scene || e.concern ? "下方是匹配的买家原话，点开查看完整对话。" : `按开始时间从新到旧，每次加载 ${VOC_SEGMENT_PAGE} 段。原标签下也能找到已纠错和已剔除的段。`}
        </SheetDescription>
      </SheetHeader>
      {list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <div className="p-4">
          <LoadingRows rows={5} />
        </div>
      ) : items.length === 0 ? (
        <VocEmpty className="p-4" icon={QuoteIcon} title="这里没有会话段" description="可能刚被纠错挪到了别的格子，或这段时间里还没有提取出问题的段。" />
      ) : (
        <div className="scroll-y min-h-0 flex-1">
          <p className="px-4 pt-3 text-xs text-muted-foreground tabular-nums">
            共 {num(total)} 段{total > items.length ? `，已显示 ${num(items.length)} 段` : ""}
          </p>
          <ul className="flex flex-col px-2 pb-4" aria-label="会话段">
            {items.map((it) => (
              <li key={it.segmentId} className="border-b border-border last:border-0">
                <button type="button" onClick={() => onOpen(it.segmentId)} className="state-layer focus-ring flex w-full flex-col gap-1.5 rounded-md px-2 py-3 text-left">
                  {it.buyerQuote ? (
                    <>
                      <span dir="auto" className="text-sm leading-5 whitespace-pre-line [overflow-wrap:anywhere]">{it.buyerQuote.text}</span>
                      {it.buyerQuote.translation && it.buyerQuote.translation !== it.buyerQuote.text && (
                        <span className="text-sm whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">译文　{it.buyerQuote.translation}</span>
                      )}
                      {it.summary && it.summary !== it.buyerQuote.text && <span className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">需求　{it.summary}</span>}
                    </>
                  ) : (
                    <span className="text-sm text-pretty [overflow-wrap:anywhere]">{it.summary ?? <span className="text-muted-foreground">（没有一句话总结）</span>}</span>
                  )}
                  <span className="text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                    <Facts items={[inTz(it.startedAt, tz), it.shopName, it.buyerName, STAGE_LABEL[it.stage]]} />
                  </span>
                  <Labels it={it} names={names} />
                </button>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div className="flex justify-center px-4 pb-6">
              <Button variant="outline" size="sm" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
                {list.isFetchingNextPage && <Spinner />}
                加载更多
              </Button>
            </div>
          )}
          {list.isFetchNextPageError && <p className="px-4 pb-6 text-center text-xs text-destructive">{errorText(list.error)}</p>}
        </div>
      )}
    </>
  );
}

function SegmentDetail({ id, d, names, tz, onBack }: { id: string; onBack: () => void } & Ctx) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["voc", "segment", id], queryFn: () => api.get<VocSegmentDetail>(`/api/v1/voc/segments/${id}`) });
  const [fixing, setFixing] = useState(false);
  /** 提交会话学习的勾选模式：null 是没在勾选 */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const undo = useMutation({
    mutationFn: () => api.delete<VocSegmentItem>(`/api/v1/voc/segments/${id}/correction`),
    onSuccess: () => {
      toast.success("已撤销纠错", { description: "这一段回到 AI 原来的标签，统计已重算。" });
      qc.invalidateQueries({ queryKey: ["voc"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const s = q.data;

  return (
    <>
      <SheetHeader className="gap-2 border-b border-border pr-12">
        <Button variant="ghost" size="sm" className="-ml-2 w-fit" onClick={onBack}>
          <ArrowLeftIcon />
          返回列表
        </Button>
        <SheetTitle>会话原文</SheetTitle>
        <SheetDescription className="tabular-nums [overflow-wrap:anywhere]">
          {s ? `${inTz(s.startedAt, tz, "yyyy-MM-dd HH:mm")} · ${s.shopName}（${PLATFORM_LABEL[s.platform]} ${names.market(s.market)}）· ${s.buyerName}` : "正在读取这段会话"}
        </SheetDescription>
      </SheetHeader>
      {q.isError && !s ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !s ? (
        <div className="p-4">
          <LoadingRows rows={4} />
        </div>
      ) : (
        <div className="scroll-y flex min-h-0 flex-1 flex-col gap-5 p-4">
          <section className="flex flex-col gap-2" aria-label="标签">
            <p className="text-sm [overflow-wrap:anywhere]">{s.summary ?? <span className="text-muted-foreground">（没有一句话总结）</span>}</p>
            <Labels it={s} names={names} />
            <p className="text-xs text-pretty text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
              {STAGE_LABEL[s.stage]}
              {s.correction
                ? ` · AI 原标签「${names.category(s.auto.categoryId)} · ${names.product(s.auto.productId)}」，${s.correction.by ?? "已移除的成员"} 于 ${inTz(s.correction.at, tz)} 纠错${s.correction.notBuyer ? "，标为不是买家的问题，已从统计里剔除" : ""}`
                : " · AI 与自动认产品给的标签"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setFixing(true)}>
                <ThumbsDownIcon />
                标不符合
              </Button>
              {!picked && s.messages.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => setPicked(new Set())}>
                  <GraduationCapIcon />
                  提交会话学习
                </Button>
              )}
              {s.correction && (
                <Button variant="ghost" size="sm" aria-disabled={undo.isPending || undefined} onClick={() => !undo.isPending && undo.mutate()}>
                  {undo.isPending ? <Spinner /> : <Undo2Icon />}
                  撤销纠错
                </Button>
              )}
              <Button asChild variant="ghost" size="sm">
                <Link href={`/wb/${s.conversationId}`} target="_blank" rel="noopener">
                  <ExternalLinkIcon />
                  在工作台打开
                </Link>
              </Button>
            </div>
          </section>
          <section className="flex flex-col gap-2" aria-label="原文">
            <h3 className="text-sm font-semibold">原文</h3>
            {s.messages.length >= VOC_MESSAGE_LIMIT && <p className="text-xs text-muted-foreground">只显示这一段最近 {VOC_MESSAGE_LIMIT} 条消息，完整会话在工作台看。</p>}
            {s.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">这一段没有可显示的消息。</p>
            ) : (
              <Transcript s={s} tz={tz} picked={picked} onPick={setPicked} />
            )}
          </section>
          <CorrectionDialog seg={s} d={d} names={names} open={fixing} onOpenChange={setFixing} />
        </div>
      )}
      {s && picked && <LearningBar conversationId={s.conversationId} picked={picked} onCancel={() => setPicked(null)} onDone={() => setPicked(null)} />}
    </>
  );
}

/** 消息列表；picked 不为 null 时每条前面有复选框（最多选 LEARNING_MESSAGES_MAX 条）。提交过学习的消息下方写进度或结论 */
function Transcript({ s, tz, picked, onPick }: { s: VocSegmentDetail; tz: string; picked: ReadonlySet<string> | null; onPick: (next: ReadonlySet<string>) => void }) {
  const learned = useLearnedMessages(s.conversationId);
  const full = (picked?.size ?? 0) >= LEARNING_MESSAGES_MAX;
  const toggle = (id: string) => {
    if (!picked) return;
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else if (!full) next.add(id);
    onPick(next);
  };
  return (
    <ol className="flex flex-col gap-3 rounded-(--semantic-radius-md) bg-(--semantic-color-surface-sunken) p-3">
      {s.messages.map((m) => (
        <Message key={m.id} m={m} tz={tz} learned={learned.get(m.id)} select={picked ? { checked: picked.has(m.id), disabled: !picked.has(m.id) && full, toggle: () => toggle(m.id) } : undefined} />
      ))}
    </ol>
  );
}

function Message({ m, tz, learned, select }: { m: VocMessage; tz: string; learned?: string; select?: { checked: boolean; disabled: boolean; toggle: () => void } }) {
  const ours = m.role !== "buyer";
  return (
    <li className="flex min-w-0 items-start gap-2">
      {select && (
        <Checkbox
          checked={select.checked}
          disabled={select.disabled}
          onCheckedChange={select.toggle}
          aria-label={`选择消息：${ROLE_LABEL[m.role]} ${inTz(m.at, tz)}${m.text ? `「${[...m.text].slice(0, 20).join("")}」` : ""}`}
        />
      )}
      <div className={cn("flex min-w-0 flex-1 flex-col gap-1", ours ? "items-end" : "items-start")}>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          {m.role === "ai" ? <BotIcon className="size-3" aria-hidden /> : ours && <UserIcon className="size-3" aria-hidden />}
          {ROLE_LABEL[m.role]}
          <span>{inTz(m.at, tz)}</span>
        </span>
        <div className={cn("max-w-[min(32rem,90%)] min-w-0 rounded-lg px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]", ours ? "rounded-tr-sm bg-accent" : "rounded-tl-sm bg-card")}>
          <p className="whitespace-pre-wrap">{m.text ?? <span className="text-muted-foreground">[{TYPE_LABEL[m.type] ?? "非文字消息"}]</span>}</p>
          {m.translation && <p className="mt-1 border-t border-border pt-1 whitespace-pre-wrap text-muted-foreground">{m.translation}</p>}
        </div>
        {learned && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <GraduationCapIcon className="size-3.5" aria-hidden />
            已提交学习 · {learned}
          </span>
        )}
      </div>
    </li>
  );
}
