"use client";

// 知识库只读视图的问答页签与详情（REQ-OPS-003）：点一行或地址带 ?qa=<id> 打开详情，按语言查看问法与回复。
// 主回复不全时可以「给回复补一句」，提交给有权限的人审（REQ-KB-022）。
// 员工能给问答补自己负责站点语言的版本（REQ-KB-017）：列表按「缺<语言>」筛（?missing=<语言>），详情里写一版交 AI 比对后提交
import { useInfiniteQuery } from "@tanstack/react-query";
import { CopyIcon, MessagesSquareIcon, PencilIcon, PlusIcon, SearchIcon, StoreIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { LibraryQa, LibraryQaPage } from "@/contracts/knowledge-library";
import { appendAnswer, answerFits, KB_APPEND_MAX } from "@/contracts/kb-check";
import { liveVariant } from "@/contracts/knowledge";
import { TRANSLATE_TARGETS } from "@/contracts/conversations";
import { charCount, ownLangs, type QuickReplyLang } from "@/contracts/reception";
import { EmptyState, ErrorState, LoadingRows, Panel, SkeletonFade } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../wb/wb-shared";
import { LANG_DIALOG_ANCHOR } from "../reception/lang-versions";
import { useChanges } from "../reception/knowledge/check/changes";
import { ChangedLines } from "../reception/knowledge/check/lines";
import { short } from "../reception/knowledge/check/shared";
import { SubmitDialog, type Ask } from "../reception/knowledge/check/submit-dialog";
import { marketsText, useUrlParams } from "../reception/knowledge/knowledge-ui";
import { stageText, VariantTags } from "../reception/knowledge/qa-ui";
import { canContribute, missingLangs, visibleVariants } from "../reception/knowledge/qa-variant-state";
import { VariantEditor } from "../reception/knowledge/qa-variant-ui";
import { LibraryFilters, LoadMore, Meta, productsText, scopeText, useLibraryFilters, useLibraryItem } from "./library-ui";
import { QuickFromQa } from "../reception/knowledge/quick-from-qa";

/** 问答列表：关键词、阶段之外再按缺哪种语言筛；查询键与 library-ui 同一前缀，补完版本后一起刷新 */
function useQaList(filters: { q: string; stage: string | null }, missing: QuickReplyLang | null) {
  const base = new URLSearchParams();
  if (filters.q) base.set("q", filters.q);
  if (filters.stage) base.set("stage", filters.stage);
  if (missing) base.set("missing", missing);
  const qs = base.toString();
  return useInfiniteQuery({
    queryKey: ["knowledge-library", "qa", qs],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams(qs);
      if (pageParam) p.set("cursor", pageParam);
      return api.get<LibraryQaPage>(`/api/v1/knowledge/library/qa?${p.toString()}`);
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function LibraryQaTab() {
  const { params, update } = useUrlParams();
  const me = useMe();
  const meId = me.data?.active.membershipId ?? "";
  const filters = useLibraryFilters();
  const rawMissing = params.get("missing");
  const missing = (TRANSLATE_TARGETS as readonly string[]).includes(rawMissing ?? "") ? (rawMissing as QuickReplyLang) : null;
  const list = useQaList(filters, missing);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  // 第一页（不带游标）带着全部与缺各语言的数量
  const first = list.data?.pages[0];
  const markets = first?.markets;
  const counts = first?.counts;
  // 本人能补的语言：负责店铺站点的本地语言
  const langs = markets === undefined ? null : ownLangs(markets ?? []);
  // 地址里的语言不是本人能补的就清掉（INT-020）
  useEffect(() => {
    if (rawMissing !== null && langs !== null && !langs.includes(rawMissing as QuickReplyLang)) update({ missing: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在地址里的语言或本人站点变化时校验
  }, [rawMissing, langs?.join()]);
  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="lib-qa-title">
      <div className="min-w-0">
        <h2 id="lib-qa-title" className="type-section-title">
          问答
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{markets !== undefined && `${scopeText(markets)}。`}
          点击一条问答，查看各语言的问法与回复{langs?.length ? `，也可以补${langs.map((l) => LANG_LABEL[l]).join("、")}版本` : ""}。
        </p>
      </div>
      <LibraryFilters placeholder="搜各语言的问法或回复" />
      {langs && langs.length > 0 && counts && (
        <ToggleGroup type="single" value={missing ?? "all"} onValueChange={(v) => v && update({ missing: v === "all" ? null : v })} variant="outline" size="sm" aria-label="按缺的语言版本筛选" className="flex-wrap self-start">
          <ToggleGroupItem value="all" className="px-3 tabular-nums">
            全部 {counts.all}
          </ToggleGroupItem>
          {langs.map((l) => (
            <ToggleGroupItem key={l} value={l} className="px-3 tabular-nums">
              缺{LANG_LABEL[l]} {counts.missing[l] ?? 0}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <SkeletonFade>
          <LoadingRows rows={5} />
        </SkeletonFade>
      ) : first?.hasShops === false ? (
        <EmptyState icon={StoreIcon} title="你还没有负责的店铺" description="管理员给你分配店铺后，这里列出适用这些店铺站点的问答。" />
      ) : items.length === 0 && missing ? (
        <EmptyState icon={MessagesSquareIcon} title={`没有缺${LANG_LABEL[missing]}版本的问答`} description="适用你负责站点的问答都有这种语言的版本了。" action={<Button variant="outline" onClick={() => update({ missing: null })}>看全部问答</Button>} />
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
                      <VariantTags variants={qa.answerVariants} viewer={{ lead: false, me: meId }} missing={missingLangs(qa.answerVariants, langs ?? [])} className="mt-1" />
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
  const me = useMe();
  const meId = me.data?.active.membershipId ?? "";
  const [lang, setLang] = useState("default");
  // 别的客服还没生效的版本不给看；自己补的等审、退回的也能切过去看
  const shown = visibleVariants(qa.answerVariants, meId);
  const variant = shown.find((v) => v.lang === lang);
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
      {shown.length > 0 && (
        <ToggleGroup type="single" value={variant?.lang ?? "default"} onValueChange={(v) => v && setLang(v)} variant="outline" size="sm" aria-label="问答语言版本" className="max-w-full flex-wrap pr-8">
          <ToggleGroupItem value="default">默认</ToggleGroupItem>
          {shown.map((v) => (
            <ToggleGroupItem key={v.lang} value={v.lang}>
              {LANG_LABEL[v.lang]}
              {!liveVariant(v) && (v.status === "review" ? " 待审" : " 已退回")}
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
          <div className="flex flex-wrap gap-2">
            <QuickFromQa qa={qa} />
            <Button type="button" variant="outline" size="sm" aria-describedby="lib-qa-answer" onClick={copyAnswer}>
              <CopyIcon aria-hidden />
              复制回复
            </Button>
          </div>
        </div>
        <p lang={variant?.lang} className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
        {!variant && <AppendForm qa={qa} />}
      </section>
      {qa.tags.length > 0 && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">标签：{qa.tags.join("，")}</p>}
      <MyVersions qa={qa} meId={meId} />
    </div>
  );
}

/** 本人能补的语言各一行：没有就补，自己补的能改（等审的、被退回的带着原文改了再提交）；组长写的、同事已生效的不能动 */
function MyVersions({ qa, meId }: { qa: LibraryQa; meId: string }) {
  const me = useMe();
  const langs = ownLangs(me.data?.active.shops.map((s) => s.market) ?? []);
  const [editing, setEditing] = useState<QuickReplyLang | null>(null);
  if (langs.length === 0) return null;
  return (
    <section className="grid gap-2 border-t border-border pt-4" aria-labelledby="lib-qa-mine">
      <div>
        <h3 id="lib-qa-mine" className="text-sm font-semibold">
          补语言版本
        </h3>
        <p className="text-xs text-muted-foreground">没有买家语言的版本时 AI 把主回复翻过去用；补上版本措辞更地道。主回复和问法由组长维护。</p>
      </div>
      <ul className="grid gap-2">
        {langs.map((l) => {
          const v = qa.answerVariants.find((x) => x.lang === l);
          const mine = Boolean(v?.by && v.by === meId);
          const can = canContribute(qa.answerVariants, l, meId);
          const label = LANG_LABEL[l];
          if (editing === l)
            return (
              <li key={l}>
                <VariantEditor qaId={qa.id} lang={l} existing={mine ? v : undefined} onDone={() => setEditing(null)} />
              </li>
            );
          return (
            <li key={l} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{label}</span>
                {!v || (!mine && v.status === "returned") ? (
                  <Badge tone="warning">还没有</Badge>
                ) : mine ? (
                  <Badge tone={v.status === "review" ? "warning" : v.status === "returned" ? "neutral" : "success"} dot>
                    {v.status === "review" ? "你补的，等组长审" : v.status === "returned" ? "你补的，组长退回了" : "你补的，已生效"}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">{v.by ? `同事 ${v.byName ?? ""} 补的${liveVariant(v) ? "" : "，等组长审"}` : v.from && !liveVariant(v) ? "AI 补了一版，等组长看" : "组长写的"}</span>
                )}
              </span>
              {can && (
                <Button type="button" size="sm" variant="outline" onClick={() => setEditing(l)}>
                  {mine ? <PencilIcon /> : <PlusIcon />}
                  {mine ? (v?.status === "returned" ? "改了再提交" : "修改") : `补${label}版本`}
                </Button>
              )}
              {mine && v?.status === "returned" && v.returnReason && <p className="w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">退回原因：{v.returnReason}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 主回复缺一句时提一条补充：交给有权限的人审，通过才生效；自己有一条在等审时不再收 */
function AppendForm({ qa }: { qa: LibraryQa }) {
  const mine = useChanges("mine");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const waiting = mine.data?.items.some((c) => c.status === "open" && c.t === "append" && qa.id in c.versions);
  const add = text.trim();
  const error = charCount(add) > KB_APPEND_MAX ? `最多 ${KB_APPEND_MAX} 个字` : add && !answerFits(appendAnswer(qa.answer, add)) ? "补上之后整条回复太长了，请写短一点" : null;
  if (waiting) return <Badge tone="warning" className="w-fit">你的补充等人审</Badge>;
  if (!open)
    return (
      <Button type="button" variant="outline" size="sm" className="w-fit pointer-coarse:h-11" onClick={() => setOpen(true)}>
        <PlusIcon />
        给回复补一句
      </Button>
    );
  return (
    <div className="grid gap-2 rounded-md bg-muted p-3">
      <Field data-invalid={!!error || undefined}>
        <FieldLabel htmlFor="lib-qa-append">加在回复末尾的话</FieldLabel>
        <Textarea id="lib-qa-append" rows={3} className="bg-card" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!error || undefined} />
        {error && <FieldError>{error}</FieldError>}
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => setOpen(false)}>
          取消
        </Button>
        <Button
          type="button"
          size="sm"
          className="pointer-coarse:h-11"
          disabled={!add || !!error}
          onClick={() => setAsk({ change: { t: "append", id: qa.id, text: add }, versions: { [qa.id]: qa.version }, title: `给问答「${short(qa.questions[0])}」补一句`, markets: qa.markets, detail: <ChangedLines label="加在末尾" before="" after={add} /> })}
        >
          下一步：提交
        </Button>
      </div>
      <SubmitDialog ask={ask} onClose={() => setAsk(null)} onSubmitted={() => (setOpen(false), setText(""))} />
    </div>
  );
}
