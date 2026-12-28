"use client";

// 「问答」页签（PAGE-RECEPTION-KB，API-KB-013、016、017、026、027）：已发布与已下架的问答，筛选存地址
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, ArchiveRestoreIcon, MessagesSquareIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import { KNOWLEDGE_MARKETS, QA_STAGES, type KnowledgeMarket, type KnowledgeQa, type KnowledgeQaList, type KnowledgeQaResult, type QaStage } from "@/contracts/knowledge";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Facts } from "@/components/common/facts";
import { MoreMenu } from "@/components/common/more-menu";
import { EmptyState, ErrorState, LoadingRows, Panel, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ArchiveDialogs } from "./check/archive";
import { canDirect, useKbScope } from "./check/shared";
import { MARKET_LABEL, marketsText, useUrlParams } from "./knowledge-ui";
import { ProductFilter, productsText, qaKey, STAGE_OPTIONS, stageText, useProducts, VariantTags } from "./qa-ui";

const LIST_STATUSES = ["published", "archived"] as const;
type ListStatus = (typeof LIST_STATUSES)[number];
const LIST_STATUS_LABEL: Record<ListStatus, string> = { published: "已发布", archived: "已下架" };

/** 打开问答弹窗：新建 ?dialog=qa；编辑或审核 ?dialog=qa&qa=<id>（工作台依据链到 ?tab=qa&qa=<id>，没有 dialog 也打开） */
export function useQaDialog() {
  const { params, update } = useUrlParams();
  const qaId = params.get("qa");
  const dialog = params.get("dialog");
  return {
    open: dialog === "qa" || (Boolean(qaId) && !dialog),
    qaId,
    openNew: () => update({ dialog: "qa", qa: null }, "push"),
    openFor: (id: string) => update({ dialog: "qa", qa: id }, "push"),
    close: () => update({ dialog: null, qa: null }),
    reject: (id: string) => update({ dialog: "qa-reject", qa: id }),
  };
}

/** 恢复发布：成功后刷新列表；版本或状态变了 409，刷新后再试 */
export function useQaStatusChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (qa: KnowledgeQa) => api.post<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qa.id}/restore`, { version: qa.version }),
    onSuccess: () => {
      toast.success("已恢复发布");
      qc.invalidateQueries({ queryKey: qaKey });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        toast.error("这条问答刚被别人改过，已刷新，请再试一次。");
        return qc.invalidateQueries({ queryKey: qaKey });
      }
      toast.error(errorText(e));
    },
  });
}

export function QaTab({ me, onNew, onOpen }: { me: Me; onNew: () => void; onOpen: (id: string) => void }) {
  const { params, update } = useUrlParams();
  const products = useProducts();
  const rawStatus = params.get("qaStatus");
  const rawStage = params.get("qaStage");
  const rawMarket = params.get("qaMarket");
  const rawProduct = params.get("qaProduct");
  const status: ListStatus = (LIST_STATUSES as readonly string[]).includes(rawStatus ?? "") ? (rawStatus as ListStatus) : "published";
  const stage = (QA_STAGES as readonly string[]).includes(rawStage ?? "") ? (rawStage as QaStage) : "all";
  const market = (KNOWLEDGE_MARKETS as readonly string[]).includes(rawMarket ?? "") ? (rawMarket as KnowledgeMarket) : "all";
  const product = rawProduct === "none" || products.data?.items.some((p) => p.id === rawProduct) ? rawProduct! : "all";
  const qParam = (params.get("qaQ") ?? "").slice(0, 100);
  const [search, setSearch] = useState(qParam);

  // 地址里不认识的筛选值清掉，不发给接口（INT-020）
  useEffect(() => {
    const bad: Record<string, null> = {};
    if (rawStatus !== null && status === "published" && rawStatus !== "published") bad.qaStatus = null;
    if (rawStage !== null && stage === "all") bad.qaStage = null;
    if (rawMarket !== null && market === "all") bad.qaMarket = null;
    if (rawProduct !== null && products.data && product === "all") bad.qaProduct = null;
    if (Object.keys(bad).length) update(bad);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在地址里的筛选或产品清单变化时校验
  }, [rawStatus, rawStage, rawMarket, rawProduct, products.data]);

  useEffect(() => {
    if (search.trim() === qParam) return;
    const t = setTimeout(() => update({ qaQ: search.trim() || null }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只跟随输入变化
  }, [search]);

  const filters = new URLSearchParams({ status });
  if (stage !== "all") filters.set("stage", stage);
  if (market !== "all") filters.set("market", market);
  if (product !== "all") filters.set("productId", product);
  if (qParam) filters.set("q", qParam);
  const qs = filters.toString();
  const waitProducts = rawProduct !== null && rawProduct !== "none" && !products.data && !products.isError;

  const list = useInfiniteQuery({
    queryKey: [...qaKey, "list", qs],
    queryFn: ({ pageParam }) => api.get<KnowledgeQaList>(`/api/v1/knowledge/qa?${qs}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !waitProducts,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = list.data?.pages[0]?.counts;
  const pending = counts?.pending ?? 0;
  const filtered = stage !== "all" || market !== "all" || product !== "all" || qParam !== "";
  const clearFilters = () => {
    setSearch("");
    update({ qaStage: null, qaMarket: null, qaProduct: null, qaQ: null });
  };

  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="kb-qa-title">
      <h2 id="kb-qa-title" className="sr-only">问答</h2>
      {/* 筛选和新建排在一行；面板的名字由上方页签写，标题只留给读屏 */}
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full @lg:w-60">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜各语言的问法或回复" aria-label="搜各语言的问法或回复" />
        </InputGroup>
        <Select value={status} onValueChange={(v) => update({ qaStatus: v === "published" ? null : v })}>
          <SelectTrigger size="sm" aria-label="按状态筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LIST_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {LIST_STATUS_LABEL[s]}
                {counts ? ` ${counts[s]}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ProductFilter value={product} onChange={(v) => update({ qaProduct: v === "all" ? null : v })} products={products.data?.items ?? []} />
        <Select value={stage} onValueChange={(v) => update({ qaStage: v === "all" ? null : v })}>
          <SelectTrigger size="sm" aria-label="按服务阶段筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部阶段</SelectItem>
            {STAGE_OPTIONS.filter((s) => s !== "any").map((s) => (
              <SelectItem key={s} value={s}>
                {stageText(s)}
              </SelectItem>
            ))}
            <SelectItem value="any">只看「全部阶段」的</SelectItem>
          </SelectContent>
        </Select>
        <Select value={market} onValueChange={(v) => update({ qaMarket: v === "all" ? null : v })}>
          <SelectTrigger size="sm" aria-label="按站点筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">不限站点</SelectItem>
            <SelectItem value="ALL">只看全部站点</SelectItem>
            {KNOWLEDGE_MARKETS.filter((m) => m !== "ALL").map((m) => (
              <SelectItem key={m} value={m}>
                {MARKET_LABEL[m]} 可用
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" data-tour="kb-new-qa" className="ml-auto max-md:min-h-11" onClick={onNew}>
          <PlusIcon />
          新建问答
        </Button>
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <SkeletonFade>
          <LoadingRows rows={5} />
        </SkeletonFade>
      ) : items.length === 0 && filtered ? (
        <EmptyState
          icon={SearchIcon}
          title="没有符合筛选条件的问答"
          description="换个产品、阶段或站点，或改一下关键词。"
          action={
            <Button variant="outline" onClick={clearFilters}>
              清除筛选
            </Button>
          }
        />
      ) : items.length === 0 ? (
        status === "archived" ? (
          <EmptyState icon={ArchiveIcon} title="没有下架的问答" description="下架的问答 AI 不会引用，可以随时恢复发布。" />
        ) : (
          <EmptyState
            icon={MessagesSquareIcon}
            title="还没有发布的问答"
            description={pending ? "已有候选问答，审核通过后会发布到这里。" : "可以手写一条，也可以在「资料」中将已上传的内容整理成问答。"}
            action={
              <Button variant="outline" onClick={() => update(pending ? { tab: "review", review: null } : { tab: "docs" }, "push")}>
                {pending ? `查看 ${pending} 条待审核问答` : "查看资料"}
              </Button>
            }
          />
        )
      ) : (
        <>
          <QaTable me={me} items={items} onOpen={onOpen} />
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span className="tabular-nums">
              已显示 {items.length} 条{filtered ? "（筛选后）" : ""}
            </span>
            {list.hasNextPage ? (
              <Button variant="outline" size="sm" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
                {list.isFetchingNextPage && <Spinner />}
                加载更多
              </Button>
            ) : (
              <span>已全部显示</span>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

function QaTable({ me, items, onOpen }: { me: Me; items: KnowledgeQa[]; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const change = useQaStatusChange();
  const scope = useKbScope().data;
  const [archiving, setArchiving] = useState<KnowledgeQa | null>(null);
  const [deleting, setDeleting] = useState<KnowledgeQa | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/knowledge/qa/${id}`),
    onSuccess: () => {
      toast.success("已删除问答");
      setDeleting(null);
      qc.invalidateQueries({ queryKey: qaKey });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const tz = me.active.timezone;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>默认问法与回复</TableHead>
            <TableHead className="hidden w-40 @3xl:table-cell">产品</TableHead>
            <TableHead className="hidden w-24 @3xl:table-cell">阶段</TableHead>
            <TableHead className="hidden w-28 @4xl:table-cell">站点</TableHead>
            <TableHead className="hidden w-28 @xl:table-cell">更新时间</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">操作</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((qa) => {
            const busy = change.isPending && change.variables?.id === qa.id;
            const more = qa.questions.length - 1;
            return (
              <TableRow key={qa.id} className="state-layer cursor-pointer align-top" onClick={() => onOpen(qa.id)}>
                <TableCell className="py-3 whitespace-normal">
                  {/* 标题放得下时「另 N 个问法」跟在同一行，放不下时整块落到标题下一行，不夹在折行中间 */}
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <button type="button" className="focus-ring min-w-0 rounded-sm text-left font-medium text-balance [overflow-wrap:anywhere]" onClick={(e) => (e.stopPropagation(), onOpen(qa.id))}>
                      {qa.questions[0]}
                    </button>
                    {more > 0 && <span className="text-xs whitespace-nowrap text-muted-foreground">另 {more} 个问法</span>}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{qa.answer}</p>
                  <VariantTags variants={qa.answerVariants} viewer={{ lead: true }} className="mt-1" />
                  <p className="mt-1 text-xs text-muted-foreground @3xl:hidden">
                    <Facts items={[productsText(qa.products), stageText(qa.stage), marketsText(qa.markets)]} />
                  </p>
                  {qa.status === "published" && !qa.embedded && <p className="mt-1 text-xs text-(--semantic-color-feedback-warning)">检索向量生成中，最多 5 分钟后 AI 才能检索到</p>}
                </TableCell>
                <TableCell className="hidden py-3 whitespace-normal [overflow-wrap:anywhere] @3xl:table-cell">{productsText(qa.products)}</TableCell>
                <TableCell className="hidden py-3 @3xl:table-cell">{stageText(qa.stage)}</TableCell>
                <TableCell className="hidden py-3 whitespace-normal @4xl:table-cell">{marketsText(qa.markets)}</TableCell>
                <TableCell className="hidden py-3 tabular-nums @xl:table-cell">{inTz(qa.updatedAt ?? qa.createdAt, tz)}</TableCell>
                <TableCell className="py-2" onClick={(e) => e.stopPropagation()}>
                  {/* 整行点开就是编辑；下架、恢复与删除收进「更多」，删除照旧走确认框 */}
                  <div className="flex justify-end">
                    {busy ? (
                      <span className="inline-flex size-8 items-center justify-center" role="status" aria-label="正在处理">
                        <Spinner />
                      </span>
                    ) : (
                      <MoreMenu
                        label={`「${qa.questions[0]}」更多操作`}
                        className="pointer-coarse:size-11"
                        actions={[
                          { label: "编辑", icon: PencilIcon, run: () => onOpen(qa.id) },
                          qa.status === "published"
                            ? { label: canDirect(scope, qa.markets) ? "下架" : "提交下架", icon: ArchiveIcon, run: () => setArchiving(qa) }
                            : { label: "恢复发布", icon: ArchiveRestoreIcon, disabled: !canDirect(scope, qa.markets), run: () => change.mutate(qa) },
                          { label: "删除", icon: Trash2Icon, destructive: true, disabled: !canDirect(scope, qa.markets), run: () => setDeleting(qa) },
                        ]}
                      />
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <ArchiveDialogs target={archiving && { kind: "qa", id: archiving.id, version: archiving.version, name: archiving.questions[0], markets: archiving.markets }} onClose={() => setArchiving(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`删除问答「${deleting?.questions[0] ?? ""}」？`}
        desc="删除后不能恢复，AI 出稿不再引用；只想暂时停用请用「下架」。已出的草稿依据会显示为已下架。"
        confirmText="删除"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}
