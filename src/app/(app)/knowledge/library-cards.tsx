"use client";

// 知识库只读视图的经验卡页签与详情（REQ-OPS-003、REQ-KB-016）：和组长同一个卡包（只读、不带效果数据）；点一张或地址带 ?card=<id> 打开详情，
// 看调用条件、处理流程图、文字版步骤与各语言话术（能加成自己的快捷回复）和流程说明；流程图里点问答跳到问答页签打开那一条
import { LibraryBigIcon, SearchIcon, StoreIcon } from "lucide-react";
import type { LibraryCard } from "@/contracts/knowledge-library";
import { TagList } from "@/components/common/overflow-list";
import { Prop, PropGrid } from "@/components/common/prop-grid";
import { EmptyState, ErrorState, LoadingRows, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FlowChart, type FlowQa } from "../reception/knowledge/card-flow";
import { Conditions, FlowHeading, Notes } from "../reception/knowledge/card-drawer";
import { CardSteps } from "../reception/knowledge/card-steps";
import { STAGE_ICON, STAGE_NAME, STAGE_SOFT, STAGE_TONE, StateTag, WalletDeck } from "../reception/knowledge/card-wallet";
import { marketsText, useUrlParams } from "../reception/knowledge/knowledge-ui";
import { LibraryFilters, LoadMore, productsText, scopeText, useLibraryFilters, useLibraryItem, useLibraryList } from "./library-ui";

export function LibraryCardsTab() {
  const { update } = useUrlParams();
  const filters = useLibraryFilters();
  const list = useLibraryList("cards", filters);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const first = list.data?.pages[0];
  const markets = first?.markets;
  return (
    // 卡片各自带框、能点开，外面不再套面板
    <section className="@container flex min-w-0 flex-col gap-4" aria-labelledby="lib-cards-title">
      <div className="min-w-0">
        <h2 id="lib-cards-title" className="type-section-title">
          经验卡
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{markets === undefined ? "条件成立时 AI 按卡上的步骤回复" : `条件成立时 AI 按卡上的步骤回复；${scopeText(markets)}`}，点一张看处理流程和话术</p>
      </div>
      <LibraryFilters placeholder="搜标题、调用条件或步骤" />
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <SkeletonFade>
          <LoadingRows rows={5} />
        </SkeletonFade>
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
          <WalletDeck cards={items} onOpen={(id) => update({ card: id }, "push")} />
          <LoadMore shown={items.length} hasNext={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} />
        </>
      )}
    </section>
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
          <CardDetail key={item.data.id} card={item.data} onOpenQa={(id) => update({ tab: "qa", card: null, qa: id }, "push")} />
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
          <StateTag state="live" />
        </div>
        <DialogTitle className="text-xl leading-snug font-semibold [overflow-wrap:anywhere] sm:text-2xl">{c.title}</DialogTitle>
        <DialogDescription className="sr-only">只能查看，内容由组长和管理员维护</DialogDescription>
        <PropGrid cols={3} className="mt-1">
          <Prop label="问答" numeric>{`${c.qa.length} 条`}</Prop>
          <Prop label="适用产品">{productsText(c.products)}</Prop>
          <Prop label="站点">{marketsText(c.markets)}</Prop>
          {c.tags.length > 0 && (
            <Prop label="标签">
              <TagList items={c.tags} max={4} />
            </Prop>
          )}
        </PropGrid>
      </header>
      <div className="grid gap-6 px-4 py-5 sm:px-6">
        <Conditions card={c} />
        <section aria-labelledby="lib-card-flow-title" className="grid gap-3">
          <FlowHeading id="lib-card-flow-title" />
          <FlowChart steps={c.steps} qa={qa} onOpenQa={onOpenQa} />
        </section>
        <CardSteps card={c} qa={qa} onOpenQa={onOpenQa} readOnly />
        <Notes text={c.tips} />
      </div>
    </article>
  );
}
