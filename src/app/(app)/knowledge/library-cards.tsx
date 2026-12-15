"use client";

// 知识库只读视图的经验卡页签与详情（REQ-OPS-003）：点一行或地址带 ?card=<id> 打开详情，看调用条件、处理流程图与流程说明；
// 流程图里点问答跳到问答页签打开那一条
import { LibraryBigIcon, SearchIcon, StoreIcon } from "lucide-react";
import type { LibraryCard } from "@/contracts/knowledge-library";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FlowChart, type FlowQa } from "../reception/knowledge/card-flow";
import { Conditions, Fact, FlowHeading, Notes } from "../reception/knowledge/card-drawer";
import { STAGE_ICON, STAGE_NAME, STAGE_SOFT, STAGE_TONE } from "../reception/knowledge/card-wallet";
import { marketsText, useUrlParams } from "../reception/knowledge/knowledge-ui";
import { stageText } from "../reception/knowledge/qa-ui";
import { LibraryFilters, LoadMore, Meta, productsText, scopeText, useLibraryFilters, useLibraryItem, useLibraryList } from "./library-ui";

export function LibraryCardsTab() {
  const { update } = useUrlParams();
  const filters = useLibraryFilters();
  const list = useLibraryList("cards", filters);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const first = list.data?.pages[0];
  const markets = first?.markets;
  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="lib-cards-title">
      <div className="min-w-0">
        <h2 id="lib-cards-title" className="text-lg font-semibold">
          经验卡
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{markets === undefined ? "条件成立时 AI 按卡上的步骤回复" : `条件成立时 AI 按卡上的步骤回复；${scopeText(markets)}`}，点一行看处理流程</p>
      </div>
      <LibraryFilters placeholder="搜标题或调用条件" />
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={5} />
      ) : first?.hasShops === false ? (
        <EmptyState icon={StoreIcon} title="你还没有负责的店铺" description="管理员给你分配店铺后，这里列出适用这些店铺站点的经验卡。" />
      ) : items.length === 0 && filters.filtered ? (
        <EmptyState
          icon={SearchIcon}
          title="没有符合条件的经验卡"
          description="换个关键词或阶段再试。"
          action={
            <Button variant="outline" onClick={filters.clear}>
              清除筛选
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState icon={LibraryBigIcon} title="还没有适用你负责站点的经验卡" description="组长或管理员发布后会出现在这里。" />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>经验卡</TableHead>
                <TableHead className="hidden w-40 @3xl:table-cell">产品</TableHead>
                <TableHead className="hidden w-24 @3xl:table-cell">阶段</TableHead>
                <TableHead className="hidden w-28 @4xl:table-cell">站点</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => {
                const open = () => update({ card: c.id }, "push");
                return (
                  <TableRow key={c.id} className="state-layer cursor-pointer align-top" onClick={open}>
                    <TableCell className="py-3 whitespace-normal">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <button type="button" className="focus-ring min-w-0 rounded-sm text-left font-medium text-balance [overflow-wrap:anywhere]" onClick={(e) => (e.stopPropagation(), open())}>
                          {c.title}
                        </button>
                        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{c.steps.length} 步</span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{c.conditions.join("；")}</p>
                      <Meta className="mt-1 text-xs @3xl:hidden" items={[productsText(c.products), stageText(c.stage), marketsText(c.markets)]} />
                    </TableCell>
                    <TableCell className="hidden py-3 whitespace-normal [overflow-wrap:anywhere] @3xl:table-cell">{productsText(c.products)}</TableCell>
                    <TableCell className="hidden py-3 @3xl:table-cell">{stageText(c.stage)}</TableCell>
                    <TableCell className="hidden py-3 whitespace-normal @4xl:table-cell">{marketsText(c.markets)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <LoadMore shown={items.length} hasNext={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} />
        </>
      )}
    </Panel>
  );
}

/** ?card=<id> 打开；工作台、学习抽屉里的旧链接 /reception/knowledge?tab=cards&card=<id> 转到这里同样打开 */
export function LibraryCardDialog() {
  const { params, update } = useUrlParams();
  const raw = params.get("card");
  const item = useLibraryItem("cards", raw);
  return (
    <Dialog open={raw !== null} onOpenChange={(o) => !o && update({ card: null }, "replace")}>
      <DialogContent className="gap-0 overflow-x-clip p-0 sm:max-w-3xl">
        {item.isError ? (
          <div className="p-6">
            <DialogTitle className="sr-only">经验卡详情</DialogTitle>
            <ErrorState error={item.error} onRetry={() => item.refetch()} />
          </div>
        ) : item.data === undefined ? (
          <div className="p-6">
            <DialogTitle className="sr-only">正在打开经验卡</DialogTitle>
            <LoadingRows rows={5} />
          </div>
        ) : item.data === null ? (
          <DialogHeader className="p-6">
            <DialogTitle>找不到这张经验卡</DialogTitle>
            <DialogDescription>它可能已下架或删除，或者不适用你负责店铺的站点。</DialogDescription>
          </DialogHeader>
        ) : (
          <CardDetail key={item.data.id} card={item.data} onOpenQa={(id) => update({ tab: null, card: null, qa: id }, "push")} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CardDetail({ card: c, onOpenQa }: { card: LibraryCard; onOpenQa: (id: string) => void }) {
  const Icon = STAGE_ICON[c.stage];
  const qaOf = new Map(c.qa.map((q) => [q.id, q]));
  const qa = (id: string): FlowQa | undefined => {
    const q = qaOf.get(id);
    return q && { ...q, status: "published" };
  };
  return (
    <article className="min-w-0">
      <header className="grid gap-3 px-5 pt-5 pb-4 sm:px-6" style={{ background: STAGE_SOFT[c.stage] }}>
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <span className="inline-flex items-center gap-1.5 rounded-(--semantic-radius-pill) bg-(--semantic-color-surface-raised) px-2.5 py-0.5 text-xs font-semibold">
            <Icon className="size-3.5" style={{ color: STAGE_TONE[c.stage] }} aria-hidden />
            {STAGE_NAME[c.stage]}
          </span>
        </div>
        <DialogTitle className="text-xl leading-snug font-semibold [overflow-wrap:anywhere] sm:text-2xl">{c.title}</DialogTitle>
        <DialogDescription className="sr-only">只能查看，内容由组长和管理员维护</DialogDescription>
        <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          <Fact label="适用产品" value={productsText(c.products)} />
          <Fact label="站点" value={marketsText(c.markets)} />
          <Fact label="问答" value={`${c.qa.length} 条`} />
        </dl>
        {c.tags.length > 0 && <p className="text-xs text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">标签：{c.tags.join("，")}</p>}
      </header>
      <div className="grid gap-6 px-4 py-5 sm:px-6">
        <Conditions card={c} />
        <section aria-labelledby="lib-card-flow-title" className="grid gap-3">
          <FlowHeading id="lib-card-flow-title" />
          <FlowChart steps={c.steps} qa={qa} onOpenQa={onOpenQa} />
        </section>
        <Notes text={c.tips} />
      </div>
    </article>
  );
}
