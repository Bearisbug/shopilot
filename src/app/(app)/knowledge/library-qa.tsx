"use client";

// 知识库只读视图的问答页签与详情（REQ-OPS-003）：点一行或地址带 ?qa=<id> 打开详情，按语言查看问法与回复
import { CopyIcon, MessagesSquareIcon, SearchIcon, StoreIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { LibraryQa } from "@/contracts/knowledge-library";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../wb/wb-shared";
import { LANG_DIALOG_ANCHOR } from "../reception/lang-versions";
import { marketsText, useUrlParams } from "../reception/knowledge/knowledge-ui";
import { stageText } from "../reception/knowledge/qa-ui";
import { LibraryFilters, LoadMore, Meta, productsText, scopeText, useLibraryFilters, useLibraryItem, useLibraryList } from "./library-ui";

export function LibraryQaTab() {
  const { update } = useUrlParams();
  const filters = useLibraryFilters();
  const list = useLibraryList("qa", filters);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const first = list.data?.pages[0];
  const markets = first?.markets;
  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="lib-qa-title">
      <div className="min-w-0">
        <h2 id="lib-qa-title" className="text-lg font-semibold">
          问答
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{markets !== undefined && `${scopeText(markets)}。`}点击一条问答，查看各语言的问法与回复。</p>
      </div>
      <LibraryFilters placeholder="搜各语言的问法或回复" />
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={5} />
      ) : first?.hasShops === false ? (
        <EmptyState icon={StoreIcon} title="你还没有负责的店铺" description="管理员给你分配店铺后，这里列出适用这些店铺站点的问答。" />
      ) : items.length === 0 && filters.filtered ? (
        <EmptyState
          icon={SearchIcon}
          title="没有符合条件的问答"
          description="换个关键词或阶段再试。"
          action={
            <Button variant="outline" onClick={filters.clear}>
              清除筛选
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState icon={MessagesSquareIcon} title="还没有适用你负责站点的问答" description="组长或管理员发布后会出现在这里。" />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>默认问法与回复</TableHead>
                <TableHead className="hidden w-40 @3xl:table-cell">产品</TableHead>
                <TableHead className="hidden w-24 @3xl:table-cell">阶段</TableHead>
                <TableHead className="hidden w-28 @4xl:table-cell">站点</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((qa) => {
                const more = qa.questions.length - 1;
                const open = () => update({ qa: qa.id }, "push");
                return (
                  <TableRow key={qa.id} className="state-layer cursor-pointer align-top" onClick={open}>
                    <TableCell className="py-3 whitespace-normal">
                      {/* 标题放得下时「另 N 个问法」跟在同一行，放不下时整块落到标题下一行，不夹在折行中间 */}
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <button type="button" className="focus-ring min-w-0 rounded-sm text-left font-medium text-balance [overflow-wrap:anywhere]" onClick={(e) => (e.stopPropagation(), open())}>
                          {qa.questions[0]}
                        </button>
                        {more > 0 && <span className="text-xs whitespace-nowrap text-muted-foreground">另 {more} 个问法</span>}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{qa.answer}</p>
                      {qa.answerVariants.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">另有{qa.answerVariants.map((v) => LANG_LABEL[v.lang]).join("、")}版回复</p>}
                      <Meta className="mt-1 text-xs @3xl:hidden" items={[productsText(qa.products), stageText(qa.stage), marketsText(qa.markets)]} />
                    </TableCell>
                    <TableCell className="hidden py-3 whitespace-normal [overflow-wrap:anywhere] @3xl:table-cell">{productsText(qa.products)}</TableCell>
                    <TableCell className="hidden py-3 @3xl:table-cell">{stageText(qa.stage)}</TableCell>
                    <TableCell className="hidden py-3 whitespace-normal @4xl:table-cell">{marketsText(qa.markets)}</TableCell>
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

/** ?qa=<id> 打开；工作台草稿依据的旧链接 /reception/knowledge?tab=qa&qa=<id> 转到这里同样打开 */
export function LibraryQaDialog() {
  const { params, update } = useUrlParams();
  const raw = params.get("qa");
  const item = useLibraryItem("qa", raw);
  return (
    <Dialog open={raw !== null} onOpenChange={(o) => !o && update({ qa: null }, "replace")}>
      <DialogContent className={cn("sm:max-w-2xl", LANG_DIALOG_ANCHOR)}>
        {item.isError ? (
          <>
            <DialogTitle className="sr-only">问答详情</DialogTitle>
            <ErrorState error={item.error} onRetry={() => item.refetch()} />
          </>
        ) : item.data === undefined ? (
          <>
            <DialogTitle className="sr-only">正在打开问答</DialogTitle>
            <LoadingRows rows={4} />
          </>
        ) : item.data === null ? (
          <DialogHeader>
            <DialogTitle>找不到这条问答</DialogTitle>
            <DialogDescription>它可能已下架或删除，或者不适用你负责店铺的站点。</DialogDescription>
          </DialogHeader>
        ) : (
          <QaDetail key={item.data.id} qa={item.data} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function QaDetail({ qa }: { qa: LibraryQa }) {
  const [lang, setLang] = useState("default");
  const variant = qa.answerVariants.find((v) => v.lang === lang);
  const questions = variant?.questions?.length ? variant.questions : qa.questions;
  const questionLang = variant?.questions?.length ? variant.lang : undefined;
  const text = variant?.text ?? qa.answer;
  const copyAnswer = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已复制回复");
    } catch {
      toast.error("无法自动复制，请手动选中回复后复制");
    }
  };
  return (
    <div className="grid min-w-0 gap-4">
      {qa.answerVariants.length > 0 && (
        <ToggleGroup type="single" value={variant?.lang ?? "default"} onValueChange={(v) => v && setLang(v)} variant="outline" size="sm" aria-label="问答语言版本" className="max-w-full flex-wrap pr-8">
          <ToggleGroupItem value="default">默认</ToggleGroupItem>
          {qa.answerVariants.map((v) => (
            <ToggleGroupItem key={v.lang} value={v.lang}>
              {LANG_LABEL[v.lang]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <DialogHeader className="pr-8">
        <DialogTitle lang={questionLang} className="text-balance [overflow-wrap:anywhere]">{questions[0]}</DialogTitle>
        <DialogDescription asChild>
          <Meta items={[productsText(qa.products), stageText(qa.stage), marketsText(qa.markets), ...(variant && !questionLang ? ["沿用默认问法"] : [])]} />
        </DialogDescription>
      </DialogHeader>
      {questions.length > 1 && (
        <section className="grid gap-1.5" aria-labelledby="lib-qa-asks">
          <h3 id="lib-qa-asks" className="text-sm font-semibold">
            其他问法
          </h3>
          <ul lang={questionLang} className="grid gap-1 text-sm">
            {questions.slice(1).map((x, i) => (
              <li key={i} className="rounded-(--semantic-radius-sm) bg-(--semantic-color-surface-sunken) px-3 py-2 [overflow-wrap:anywhere]">
                {x}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="grid gap-2" aria-labelledby="lib-qa-answer">
        <div className="flex items-center justify-between gap-2">
          <h3 id="lib-qa-answer" className="text-sm font-semibold">
            {variant ? LANG_LABEL[variant.lang] : ""}回复
          </h3>
          <Button type="button" variant="outline" size="sm" aria-describedby="lib-qa-answer" onClick={copyAnswer}>
            <CopyIcon aria-hidden />
            复制回复
          </Button>
        </div>
        <p lang={variant?.lang} className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
      </section>
      {qa.tags.length > 0 && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">标签：{qa.tags.join("，")}</p>}
    </div>
  );
}
