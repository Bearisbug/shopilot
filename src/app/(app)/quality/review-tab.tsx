"use client";

// 「复核」页签（FLOW-QUALITY、REQ-OPS-001）：左边抽到的会话段，右边原文、平台规则、AI 初判与复核表单；窄屏上下排，点一条滚到详情，详情顶上有「回到列表」。
// 列表按待复核 / 已复核与近 7 / 30 天切换，都进地址栏；在待复核里保存后自动打开下一条。
// 列表限高、自己滚（RESP-017）；用户点开一条或保存后跳到下一条时，焦点移到新详情的标题，后台刷新与首次自动选中不移焦（A11Y-048）。
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowUpIcon, CircleCheckIcon, ClipboardListIcon } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import type { QualitySampleItem, QualitySampleList } from "@/contracts/quality";
import { EmptyState, ErrorState, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DaysToggle, FactTag, ReviewTags, Tag, skeletonBar, useQualityParams } from "./quality-parts";
import { SampleDetail, sampleTitleId } from "./sample-detail";

const NARROW = "(width < 64rem)";

/** 详情顶端不在眼前时滚到它：窄屏详情排在列表下面，总是滚；宽屏列表吸顶，详情顶端滚出列表顶线时才滚 */
function revealDetail(detail: HTMLElement | null, listBox: HTMLElement | null) {
  if (!detail) return;
  const listTop = listBox?.getBoundingClientRect().top ?? 0;
  if (window.matchMedia(NARROW).matches || detail.getBoundingClientRect().top < listTop - 1) detail.scrollIntoView({ block: "start" });
}

/** 列表面板就是列表滚动层的父元素（Panel 不接 ref） */
const panelOf = (box: HTMLElement | null) => box?.parentElement ?? null;
const rowIn = (box: HTMLElement | null, id: string | null) => (box && id ? box.querySelector<HTMLElement>(`[data-sample="${CSS.escape(id)}"]`) : null);

/** 只滚列表自己，让这一行露出来；不动页面滚动，不移焦 */
function revealRow(box: HTMLElement, row: HTMLElement) {
  const top = row.offsetTop;
  if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - 8);
}

export function ReviewTab({ tz }: { tz: string }) {
  const { view, days, sample, update } = useQualityParams();
  const list = useQuery({
    queryKey: ["quality", "samples", view, days],
    queryFn: () => api.get<QualitySampleList>(`/api/v1/quality/samples?view=${view}&days=${days}`),
    placeholderData: keepPreviousData,
  });
  const listScrollRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // 只有用户动作（点开一条、保存后跳到下一条）才登记要聚焦的详情标题；用掉即清，后台刷新不会再触发
  const focusIntent = useRef<string | null>(null);
  const items = list.data?.items ?? [];
  const selected = sample ?? items[0]?.id ?? null;
  const hasItems = items.length > 0;

  const listPanel = () => panelOf(listScrollRef.current);

  // 当前那条在列表里滚出视野时（地址栏带进来、保存后跳到下一条）把列表滚到它
  useEffect(() => {
    const box = listScrollRef.current;
    const row = rowIn(box, selected);
    if (box && row) revealRow(box, row);
  }, [selected, hasItems]);

  const titleRef = useCallback((h: HTMLHeadingElement | null) => {
    if (!h || focusIntent.current !== h.id) return;
    focusIntent.current = null;
    revealDetail(detailRef.current, panelOf(listScrollRef.current));
    h.focus({ preventScroll: true });
  }, []);

  const pick = (id: string) => {
    if (id === selected) {
      revealDetail(detailRef.current, listPanel());
      document.getElementById(sampleTitleId(id))?.focus({ preventScroll: true });
      return;
    }
    focusIntent.current = sampleTitleId(id);
    update({ sample: id }, "push");
    revealDetail(detailRef.current, listPanel());
  };

  // 待复核里保存后打开下一条，没有下一条时焦点回到列表；已复核里改判后留在原条。返回 true 表示离开了这一条
  const onSaved = (id: string) => {
    if (view !== "todo") return false;
    const i = items.findIndex((x) => x.id === id);
    const next = items[i + 1] ?? items[i - 1];
    if (next && next.id !== id) {
      focusIntent.current = sampleTitleId(next.id);
      update({ sample: next.id });
      revealDetail(detailRef.current, listPanel());
    } else {
      focusIntent.current = null;
      update({ sample: null });
      listPanel()?.focus();
    }
    return true;
  };

  // 窄屏：回到列表，焦点落在刚才那一行上
  const backToList = () => {
    const box = listScrollRef.current;
    const row = rowIn(box, selected);
    listPanel()?.scrollIntoView({ block: "start" });
    if (box && row) {
      revealRow(box, row);
      row.focus({ preventScroll: true });
    } else listPanel()?.focus({ preventScroll: true });
  };

  const switchList = (patch: Record<string, string | null>) => {
    listScrollRef.current?.scrollTo({ top: 0 });
    update({ ...patch, sample: null });
  };

  return (
    <div className={cn("grid items-start gap-5", (selected || items.length > 0) && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
      <Panel
        tabIndex={-1}
        className="focus-ring flex max-h-[min(36rem,60dvh)] min-w-0 scroll-mt-4 flex-col gap-3 p-3 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-6rem)]"
        aria-label="抽到的会话"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-2 pt-1">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={view}
            onValueChange={(v) => v && switchList({ view: v === "todo" ? null : v })}
            aria-label="待复核或已复核"
          >
            <ToggleGroupItem value="todo">
              待复核{list.data && <span className="tabular-nums">{list.data.counts.todo}</span>}
            </ToggleGroupItem>
            <ToggleGroupItem value="done">
              已复核{list.data && <span className="tabular-nums">{list.data.counts.done}</span>}
            </ToggleGroupItem>
          </ToggleGroup>
          <DaysToggle days={days} onChange={(d) => switchList({ days: d === 7 ? null : String(d) })} />
        </div>
        <div ref={listScrollRef} className="scroll-y min-h-0 flex-1">
          {list.isError && !list.data ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data ? (
            <ListSkeleton />
          ) : items.length === 0 ? (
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
            <ul className={cn("grid gap-1", list.isFetching && "opacity-70")} aria-busy={list.isFetching}>
              {items.map((it) => (
                <li key={it.id}>
                  <SampleRow item={it} tz={tz} current={it.id === selected} onPick={() => pick(it.id)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>

      <div ref={detailRef} className="grid min-w-0 scroll-mt-4 gap-2">
        {selected && (
          <Button type="button" variant="ghost" size="sm" className="justify-self-start lg:hidden" onClick={backToList}>
            <ArrowUpIcon aria-hidden />
            回到列表
          </Button>
        )}
        {selected ? (
          <SampleDetail key={selected} id={selected} tz={tz} onSaved={onSaved} titleRef={titleRef} />
        ) : list.data && items.length > 0 ? (
          <Panel>
            <p className="text-sm text-muted-foreground">在列表里选一段会话，查看原文、平台规则和 AI 初判。</p>
          </Panel>
        ) : null}
      </div>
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
      <span className="flex min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{item.buyerName}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{inTz(item.segmentEndedAt, tz, "MM-dd HH:mm")}</span>
      </span>
      <span className="flex min-w-0 flex-wrap gap-x-3 text-xs text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">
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
    <div className="grid gap-1" aria-busy="true" aria-label="正在加载抽到的会话">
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
