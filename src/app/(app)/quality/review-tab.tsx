"use client";

// 「复核」页签（FLOW-QUALITY、REQ-OPS-001）：宽屏左边是抽到的会话段，右边是原文、平台规则、AI 初判与复核表单。
// 窄屏一次只看一栏：没点开样本时是列表，点开后是详情，详情顶上有「回到列表」；打开的样本在地址栏里，浏览器后退同样回到列表。
// 列表按待复核 / 已复核与近 7 / 30 天切换，都进地址栏；在待复核里保存后自动打开下一条。
// 宽屏列表限高、自己滚（RESP-017）；用户点开一条或保存后跳到下一条时，焦点移到新详情的标题，后台刷新与首次自动选中不移焦（A11Y-048）。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeftIcon, CircleCheckIcon, ClipboardListIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import type { QualitySampleItem, QualitySampleList } from "@/contracts/quality";
import { EmptyState, ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DaysToggle, FactTag, IconChip, ReviewTags, SURFACE, TOUCH_TOGGLE, Tag, skeletonBar, useQualityParams } from "./quality-parts";
import { SampleDetail, sampleTitleId } from "./sample-detail";

const NARROW = "(width < 64rem)";

function subscribeNarrow(notify: () => void) {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);

/** 详情顶端不在眼前时滚到它：窄屏换了一栏，总是滚；宽屏列表吸顶，详情顶端滚出列表顶线时才滚 */
function revealDetail(detail: HTMLElement | null, listPanel: HTMLElement | null) {
  if (!detail) return;
  const listTop = listPanel?.getBoundingClientRect().top ?? 0;
  if (window.matchMedia(NARROW).matches || detail.getBoundingClientRect().top < listTop - 1) detail.scrollIntoView({ block: "start" });
}

const rowIn = (box: HTMLElement | null, id: string | null) => (box && id ? box.querySelector<HTMLElement>(`[data-sample="${CSS.escape(id)}"]`) : null);

/** 只滚列表自己，让这一行露出来；不动页面滚动，不移焦 */
function revealRow(box: HTMLElement, row: HTMLElement) {
  const top = row.offsetTop;
  if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - 8);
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

export function ReviewTab({ tz }: { tz: string }) {
  const { view, days, sample, update } = useQualityParams();
  const narrow = useNarrow();
  const list = useQuery({
    queryKey: ["quality", "samples", view, days],
    queryFn: () => api.get<QualitySampleList>(`/api/v1/quality/samples?view=${view}&days=${days}`),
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

  // 当前那条在列表里滚出视野时（地址栏带进来、保存后跳到下一条）把列表滚到它
  useEffect(() => {
    const box = listScrollRef.current;
    const row = rowIn(box, selected);
    if (box && row) revealRow(box, row);
  }, [selected, hasItems]);

  useEffect(() => {
    const todo = afterSwap.current;
    if (!todo) return;
    if (todo === "detail") {
      if (!detailRef.current) return;
      revealDetail(detailRef.current, listRef.current);
    } else {
      if (!listRef.current) return;
      focusList(listRef.current, listScrollRef.current, todo.row);
    }
    afterSwap.current = null;
  }, [showList, selected]);

  const titleRef = useCallback((h: HTMLHeadingElement | null) => {
    if (!h || focusIntent.current !== h.id) return;
    focusIntent.current = null;
    revealDetail(detailRef.current, listRef.current);
    h.focus({ preventScroll: true });
  }, []);

  /** 详情已经在页面上就马上滚；窄屏还在列表那一栏时，等详情渲染出来再滚 */
  const toDetail = () => {
    if (detailRef.current) revealDetail(detailRef.current, listRef.current);
    else afterSwap.current = "detail";
  };
  const toList = (row: string | null) => {
    if (listRef.current) focusList(listRef.current, listScrollRef.current, row);
    else afterSwap.current = { row };
  };

  const pick = (id: string) => {
    if (id === selected) {
      revealDetail(detailRef.current, listRef.current);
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

  const switchList = (patch: Record<string, string | null>) => {
    listScrollRef.current?.scrollTo({ top: 0 });
    update({ ...patch, sample: null });
  };

  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-4", (selected || hasItems) && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
      {showList && (
        <section
          ref={listRef}
          tabIndex={-1}
          aria-labelledby={titleId}
          className={cn(SURFACE, "focus-ring flex min-w-0 scroll-mt-4 flex-col lg:sticky lg:top-0 lg:max-h-[calc(100dvh-6rem)]")}
        >
          <div className="grid shrink-0 gap-3 p-3 md:p-4 md:pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold">
                <IconChip icon={ClipboardListIcon} hue="green" />
                抽到的会话
              </h2>
              <DaysToggle days={days} onChange={(d) => switchList({ days: d === 7 ? null : String(d) })} />
            </div>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={view}
              onValueChange={(v) => v && switchList({ view: v === "todo" ? null : v })}
              aria-label="待复核或已复核"
              className="w-full"
            >
              <ToggleGroupItem value="todo" className={cn("flex-1", TOUCH_TOGGLE)}>
                待复核{list.data && <span className="tabular-nums">{list.data.counts.todo}</span>}
              </ToggleGroupItem>
              <ToggleGroupItem value="done" className={cn("flex-1", TOUCH_TOGGLE)}>
                已复核{list.data && <span className="tabular-nums">{list.data.counts.done}</span>}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div ref={listScrollRef} className="scroll-y min-h-0 flex-1 px-1.5 pb-1.5 md:px-2 md:pb-2">
            {list.isError && !list.data ? (
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            ) : !list.data ? (
              <ListSkeleton />
            ) : !hasItems ? (
              view === "todo" ? (
                <EmptyState
                  icon={CircleCheckIcon}
                  title={list.data.counts.done ? "这段时间抽到的会话都复核完了" : "这段时间还没有抽到会话"}
                  description="每天中午过后抽前一天结束的会话段，抽到的会列在这里。"
                  action={list.data.counts.done > 0 && <Button variant="outline" onClick={() => switchList({ view: "done" })}>查看已复核 {list.data.counts.done}</Button>}
                />
              ) : (
                <EmptyState icon={ClipboardListIcon} title="这段时间还没有复核过的会话" description="复核过的会话会列在这里，可以打开改判。" />
              )
            ) : (
              // 换筛选时旧列表留在原位、压淡，新数据到了直接换；后台刷新不动透明度
              <ul className={cn("grid gap-0.5", list.isPlaceholderData && "opacity-60")} aria-busy={list.isPlaceholderData}>
                {items.map((it) => (
                  <li key={it.id}>
                    <SampleRow item={it} tz={tz} current={it.id === selected} onPick={() => pick(it.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {selected && (
        <div ref={detailRef} className="grid min-w-0 scroll-mt-4 gap-2">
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

function SampleRow({ item, tz, current, onPick }: { item: QualitySampleItem; tz: string; current: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      data-sample={item.id}
      aria-current={current || undefined}
      className="state-layer focus-ring grid w-full gap-1.5 rounded-md px-2 py-2.5 text-left [--focus-ring-offset:-2px] aria-current:bg-(--semantic-color-surface-selected)"
    >
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{item.buyerName}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{inTz(item.segmentEndedAt, tz, "MM-dd HH:mm")}</span>
      </span>
      <span className="flex min-w-0 flex-wrap gap-x-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        <span>{item.memberName ?? "成员已不在团队"}</span>
        <span>{item.shop.name}</span>
      </span>
      <span className="flex flex-wrap gap-1">
        {item.ruleHits > 0 && <Tag tone="error">平台规则命中 {item.ruleHits}</Tag>}
        <FactTag status={item.fact.status} verdict={item.fact.verdict} />
        {item.review && <ReviewTags review={item.review} />}
      </span>
    </button>
  );
}

/** 列表加载态：与列表项版面对位 */
function ListSkeleton() {
  return (
    <div className="grid gap-0.5" aria-busy="true" aria-label="正在加载抽到的会话">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="grid gap-1.5 px-2 py-2.5" aria-hidden>
          <div className="flex justify-between gap-2">
            <Skeleton className={cn(skeletonBar, "h-5 w-28")} />
            <Skeleton className={cn(skeletonBar, "h-4 w-16")} />
          </div>
          <Skeleton className={cn(skeletonBar, "h-4 w-40")} />
          <Skeleton className={cn(skeletonBar, "h-5 w-32")} />
        </div>
      ))}
    </div>
  );
}
