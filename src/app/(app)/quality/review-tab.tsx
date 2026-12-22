"use client";

// 「复核」页签（FLOW-QUALITY、REQ-OPS-001）：宽屏左边是抽到的会话段，右边是原文、平台规则、AI 初判与复核表单。
// 窄屏一次只看一栏：没点开样本时是列表，点开后是详情，详情顶上有「回到列表」；打开的样本在地址栏里，浏览器后退同样回到列表。
// 列表按待复核 / 已复核与近 1 / 4 周（按抽样时间）切换，都进地址栏；在待复核里保存后自动打开下一条。
// 整页只有一个主滚动：宽屏列表按自己的长度排在页面里、跟着页面滚，表头吸顶；右边的详情吸顶、占满剩下的高度，原文和复核栏超出时才各自滚。
// 用户点开一条或保存后跳到下一条时，焦点移到新详情的标题，后台刷新与首次自动选中不移焦（A11Y-048）。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeftIcon, ChevronRightIcon, CircleCheckIcon, ClipboardListIcon, CrosshairIcon, Music2Icon, ShoppingBagIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { FOCUS_REASON_LABEL, type QualitySampleItem, type QualitySampleList } from "@/contracts/quality";
import { EmptyState, ErrorState, SkeletonFade } from "@/components/shell/page";
import { PersonAvatar } from "@/components/common/person-avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FactTag, ReviewTags, SURFACE, TOUCH_TOGGLE, Tag, WeeksToggle, skeletonBar, subjectName, useQualityParams } from "./quality-parts";
import { SampleDetail, sampleTitleId } from "./sample-detail";

const NARROW = "(width < 64rem)";

function subscribeNarrow(notify: () => void) {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);

/** 窄屏换了一栏，把页面滚到详情顶端；宽屏详情吸顶，一直在眼前，不用滚 */
function revealDetail(detail: HTMLElement | null) {
  if (detail && window.matchMedia(NARROW).matches) detail.scrollIntoView({ block: "start" });
}

const rowIn = (box: HTMLElement | null, id: string | null) => (box && id ? box.querySelector<HTMLElement>(`[data-sample="${CSS.escape(id)}"]`) : null);

/** 这一行不在眼前时把页面滚到它（行的 scroll-margin 让开吸顶的表头）；不移焦 */
function revealRow(row: HTMLElement) {
  row.scrollIntoView({ block: "nearest" });
}

/** 焦点回到列表：有那一行就落在那一行上，没有就落在列表面板上 */
function focusList(panel: HTMLElement, box: HTMLElement | null, rowId: string | null) {
  const row = rowIn(box, rowId);
  if (row) {
    row.scrollIntoView({ block: "nearest" });
    row.focus({ preventScroll: true });
  } else {
    panel.scrollIntoView({ block: "nearest" });
    panel.focus({ preventScroll: true });
  }
}

export function ReviewTab({ tz, meId }: { tz: string; meId: string }) {
  const { view, weeks, sample, update } = useQualityParams();
  const narrow = useNarrow();
  const list = useQuery({
    queryKey: ["quality", "samples", view, weeks],
    queryFn: () => api.get<QualitySampleList>(`/api/v1/quality/samples?view=${view}&weeks=${weeks}`),
    placeholderData: keepPreviousData,
  });
  const titleId = useId();
  const listRef = useRef<HTMLElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // 只有用户动作（点开一条、保存后跳到下一条）才登记要聚焦的详情标题；用掉即清，后台刷新不会再触发
  const focusIntent = useRef<string | null>(null);
  // 窄屏换栏后才做得了的事：目标那一栏渲染出来再滚动、移焦。"detail" 是滚到详情，{ row } 是焦点回列表
  const afterSwap = useRef<"detail" | { row: string | null } | null>(null);
  const items = list.data?.items ?? [];
  // 宽屏没点开时默认看第一条；窄屏没点开就是列表，不替用户选
  const selected = sample ?? (narrow ? null : (items[0]?.id ?? null));
  const showList = !narrow || !sample;
  const hasItems = items.length > 0;
  // 新手指南圈的那一条：自己被抽到的由别人复核，跳过
  const tourId = view === "todo" ? items.find((it) => it.memberId !== meId)?.id : undefined;

  // 当前那条在列表里滚出视野时（地址栏带进来、保存后跳到下一条）把列表滚到它
  useEffect(() => {
    const row = rowIn(listScrollRef.current, selected);
    if (row) revealRow(row);
  }, [selected, hasItems]);

  useEffect(() => {
    const todo = afterSwap.current;
    if (!todo) return;
    if (todo === "detail") {
      if (!detailRef.current) return;
      revealDetail(detailRef.current);
    } else {
      if (!listRef.current) return;
      focusList(listRef.current, listScrollRef.current, todo.row);
    }
    afterSwap.current = null;
  }, [showList, selected]);

  const titleRef = useCallback((h: HTMLHeadingElement | null) => {
    if (!h || focusIntent.current !== h.id) return;
    focusIntent.current = null;
    revealDetail(detailRef.current);
    h.focus({ preventScroll: true });
  }, []);

  /** 详情已经在页面上就马上滚；窄屏还在列表那一栏时，等详情渲染出来再滚 */
  const toDetail = () => {
    if (detailRef.current) revealDetail(detailRef.current);
    else afterSwap.current = "detail";
  };
  const toList = (row: string | null) => {
    if (listRef.current) focusList(listRef.current, listScrollRef.current, row);
    else afterSwap.current = { row };
  };

  const pick = (id: string) => {
    if (id === selected) {
      revealDetail(detailRef.current);
      document.getElementById(sampleTitleId(id))?.focus({ preventScroll: true });
      return;
    }
    focusIntent.current = sampleTitleId(id);
    update({ sample: id }, "push");
    toDetail();
  };

  // 待复核里保存后打开下一条，没有下一条时焦点回到列表；已复核里改判后留在原条。返回 true 表示离开了这一条
  const onSaved = (id: string) => {
    if (view !== "todo") return false;
    const i = items.findIndex((x) => x.id === id);
    const next = items[i + 1] ?? items[i - 1];
    if (next && next.id !== id) {
      focusIntent.current = sampleTitleId(next.id);
      update({ sample: next.id });
      toDetail();
    } else {
      focusIntent.current = null;
      update({ sample: null });
      toList(null);
    }
    return true;
  };

  // 窄屏：回到列表，焦点落在刚才那一行上
  const backToList = () => {
    update({ sample: null }, "push");
    toList(selected);
  };

  const switchList = (patch: Record<string, string | null>) => update({ ...patch, sample: null });

  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-4", (selected || hasItems) && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
      {showList && (
        <section
          ref={listRef}
          tabIndex={-1}
          aria-labelledby={titleId}
          className={cn(SURFACE, "focus-ring flex min-w-0 scroll-mt-4 flex-col")}
        >
          {/* 表头吸在页面滚动区顶上：列表滚走时标题、时间范围和待复核 / 已复核一直在 */}
          {/* 手机上标题只给读屏，两组切换并成一行（待复核 / 已复核在左、周数在右），表头少占一行 */}
          <div data-tour="quality-review" className="sticky top-0 z-10 grid shrink-0 gap-3 rounded-t-(--semantic-radius-lg) bg-card p-3 shadow-[inset_0_calc(var(--semantic-layout-hairline)_*_-1)_0_var(--border)] max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-2 max-md:gap-y-2 md:p-4 md:pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2 max-md:contents">
              <h2 id={titleId} className="text-base font-semibold max-md:sr-only">
                抽到的会话
              </h2>
              <div className="max-md:order-2">
                <WeeksToggle weeks={weeks} onChange={(w) => switchList({ weeks: w === 1 ? null : String(w) })} />
              </div>
            </div>
            <ToggleGroup
              type="single"
              variant="segment"
              size="sm"
              value={view}
              onValueChange={(v) => v && switchList({ view: v === "todo" ? null : v })}
              aria-label="待复核或已复核"
              className="w-full max-md:order-1"
            >
              <ToggleGroupItem value="todo" className={cn(SEGMENT, TOUCH_TOGGLE)}>
                待复核{list.data && <span className={SEGMENT_COUNT}>{list.data.counts.todo}</span>}
              </ToggleGroupItem>
              <ToggleGroupItem value="done" className={cn(SEGMENT, TOUCH_TOGGLE)}>
                已复核{list.data && <span className={SEGMENT_COUNT}>{list.data.counts.done}</span>}
              </ToggleGroupItem>
            </ToggleGroup>
            <div className="empty:hidden max-md:order-3 max-md:col-span-2">
              <FocusLegend items={items} />
            </div>
          </div>
          {/* 列表铺在比面板低一档的底上，四周留出的空隙容得下选中行的投影；空态、错误态再缩进一档，左缘对齐上面的标题 */}
          <div ref={listScrollRef} className="rounded-b-(--semantic-radius-lg) bg-background p-1 md:p-2">
            {list.isError && !list.data ? (
              <div className="px-2">
                <ErrorState error={list.error} onRetry={() => list.refetch()} />
              </div>
            ) : !list.data ? (
              <SkeletonFade>
                <ListSkeleton />
              </SkeletonFade>
            ) : !hasItems ? (
              <div className="px-2">
                {view === "todo" ? (
                  <EmptyState
                    icon={CircleCheckIcon}
                    title={list.data.counts.done ? "这段时间抽到的会话都复核完了" : "这段时间还没有抽到会话"}
                    description="每周一中午过后抽上一周结束的会话段，每名客服、每家店的 AI 各 5 段，抽到的会列在这里。"
                    action={list.data.counts.done > 0 && <Button variant="outline" onClick={() => switchList({ view: "done" })}>查看已复核 {list.data.counts.done}</Button>}
                  />
                ) : (
                  <EmptyState icon={ClipboardListIcon} title="这段时间还没有复核过的会话" description="复核过的会话会列在这里，可以打开改判。" />
                )}
              </div>
            ) : (
              // 换筛选时旧列表留在原位、压淡，新数据到了直接换；后台刷新不动透明度
              <ul className={cn("grid gap-1", list.isPlaceholderData && "opacity-60")} aria-busy={list.isPlaceholderData}>
                {items.map((it) => (
                  <li key={it.id} data-tour={it.id === tourId ? "quality-review-row" : undefined}>
                    <SampleRow item={it} tz={tz} current={it.id === selected} onPick={() => pick(it.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {selected && (
        <div ref={detailRef} className="grid min-w-0 scroll-mt-4 gap-2 lg:sticky lg:top-0">
          {narrow && (
            <Button type="button" variant="ghost" size="sm" className="justify-self-start pointer-coarse:min-h-11" onClick={backToList}>
              <ArrowLeftIcon aria-hidden />
              回到列表
            </Button>
          )}
          <SampleDetail key={selected} id={selected} tz={tz} onSaved={onSaved} titleRef={titleRef} />
        </div>
      )}
    </div>
  );
}

const SEGMENT = "flex-1";
const SEGMENT_COUNT = "text-xs font-normal text-muted-foreground tabular-nums";

// 一行两列：头像一列，文字一列。选中的一行只换一层浅蓝底，不加边线，前后行不动；
// 强制配色下底色没了，改用系统高亮色描边
const ROW =
  "state-layer focus-ring grid w-full scroll-mt-32 scroll-mb-10 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 rounded-md px-2 py-2.5 text-left [--focus-ring-offset:-2px] aria-current:bg-(--nav-soft) forced-colors:aria-current:not-focus-visible:outline-2 forced-colors:aria-current:not-focus-visible:-outline-offset-2 forced-colors:aria-current:not-focus-visible:outline-[Highlight]";

function SampleRow({ item, tz, current, onPick }: { item: QualitySampleItem; tz: string; current: boolean; onPick: () => void }) {
  const ShopIcon = item.shop.platform === "shopee" ? ShoppingBagIcon : Music2Icon;
  return (
    <button
      type="button"
      onClick={onPick}
      data-sample={item.id}
      aria-current={current || undefined}
      className={ROW}
    >
      {/* 头像按买家名生成，名字就在右边，读屏不重复读；上下各收 2px，行高仍由名字那一行定 */}
      <PersonAvatar name={item.buyerName} className="-my-0.5 size-6 self-center" />
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-medium">{item.buyerName}</span>
          {item.source === "focus" && <FocusMark reason={item.focusReason} />}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums">
          {inTz(item.segmentEndedAt, tz, "MM-dd HH:mm")}
          {/* 单栏排版时详情在列表下面，行尾的箭头提示点了会过去 */}
          <ChevronRightIcon aria-hidden className="size-3.5 lg:hidden" />
        </span>
      </span>
      {/* 客服和店铺排在一行里，店铺前有平台图形，写不下就截断，全名在详情头部。只有一枚状态时跟在这行末尾，放不下时整组状态另起一行，一枚一枚折 */}
      <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="flex min-w-0 flex-[1_1_7rem] items-center gap-2 text-xs text-muted-foreground">
          <span className="max-w-[60%] shrink-0 truncate">{subjectName(item)}</span>
          <span className="flex min-w-0 items-center gap-1">
            <ShopIcon aria-hidden className="size-3 shrink-0 text-(--semantic-color-text-secondary)" />
            <span className="min-w-0 truncate">{item.shop.name}</span>
          </span>
        </span>
        <span className="flex max-w-full min-w-0 flex-wrap gap-1 empty:hidden">
          {item.ruleHits > 0 && <Tag tone="error">平台规则命中 {item.ruleHits}</Tag>}
          <FactTag quiet status={item.fact.status} verdict={item.fact.verdict} confidence={item.fact.confidence} />
          {item.review && <ReviewTags review={item.review} />}
        </span>
      </span>
    </button>
  );
}

/** 重点抽查的行内记号：名字后一个警示色小图形。原因在列表顶上写一次、详情头部写全，不在每一行重复一枚标签 */
function FocusMark({ reason }: { reason: QualitySampleItem["focusReason"] }) {
  const text = `重点抽查${reason ? ` · ${FOCUS_REASON_LABEL[reason]}` : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={text} className="inline-flex shrink-0 text-(--console-text-warning)">
          <CrosshairIcon aria-hidden className="size-3.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

/** 列表顶上的一行：这批里有几段是重点抽查、各是什么原因 */
function FocusLegend({ items }: { items: QualitySampleItem[] }) {
  const focus = items.filter((it) => it.source === "focus");
  if (focus.length === 0) return null;
  const byReason = new Map<string, number>();
  for (const it of focus) if (it.focusReason) byReason.set(FOCUS_REASON_LABEL[it.focusReason], (byReason.get(FOCUS_REASON_LABEL[it.focusReason]) ?? 0) + 1);
  return (
    <p className="type-note flex items-start gap-1.5 tabular-nums">
      <CrosshairIcon aria-hidden className="mt-0.75 size-3.5 shrink-0 text-(--console-text-warning)" />
      <span className="min-w-0 text-pretty">
        重点抽查 {focus.length} 段{byReason.size > 0 && `：${[...byReason].map(([name, n]) => `${name} ${n}`).join("、")}`}
      </span>
    </p>
  );
}

// 列表底是浅灰，骨架条用线色才看得出来
const BONE = cn(skeletonBar, "bg-border");

/** 列表加载态：与列表项版面对位 */
function ListSkeleton() {
  return (
    <div className="grid gap-1" aria-busy="true" aria-label="正在加载抽到的会话">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 px-2 py-2.5" aria-hidden>
          <Skeleton className={cn(BONE, "-my-0.5 size-6 self-center rounded-full")} />
          <div className="flex justify-between gap-2">
            <Skeleton className={cn(BONE, "h-5 w-28")} />
            <Skeleton className={cn(BONE, "h-4 w-16")} />
          </div>
          <div className="col-start-2 flex items-center justify-between gap-2">
            <Skeleton className={cn(BONE, "h-4 w-32")} />
            <Skeleton className={cn(BONE, "h-5 w-20")} />
          </div>
        </div>
      ))}
    </div>
  );
}
