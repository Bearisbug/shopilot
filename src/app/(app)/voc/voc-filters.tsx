"use client";

// 买家之声的筛选条（voc2 方案 §4.2）：时间、范围（先市场后店铺）、产品（可多选，带搜索，有系列时按系列分组）、问题类别、团队。
// 改筛选用 replace 写进 URL，三个视图共用，换视图不丢。「本周」视图的时间控件是周切换。
import { useQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon, ChevronsUpDownIcon, ListFilterIcon, RotateCcwIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetTrigger, SheetClose } from "@/components/ui/sheet";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ProductList } from "@/contracts/products";
import { VOC_NO_PRODUCT, VOC_PRODUCTS_MAX, VOC_TEAMS, type VocOverview, type VocProductRef, type VocTeam } from "@/contracts/voc";
import { api } from "@/lib/api";
import { PLATFORM_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { productsKey } from "../reception/knowledge/qa-ui";
import { NO_PRODUCT_LABEL, isPage, TEAM_FILTER_LABEL, productsText, weekName, type VocNames, type VocParams } from "./voc-lib";
import { VocRangePicker } from "./voc-range-picker";

const ALL = "all";

/** 周切换：左右各一周，中间下拉选有数据的周；最右是最近一个完整周 */
export function WeekSwitcher({ week, weeks, onChange }: { week: string; /** 可选的周（周一），新的在前 */ weeks: string[]; onChange: (monday: string | null) => void }) {
  const list = weeks.includes(week) ? weeks : [week, ...weeks].sort((a, b) => b.localeCompare(a));
  const i = list.indexOf(week);
  // 选回最新一周时不把 week 留在地址里，下周打开自动是新的一周
  const pick = (monday: string) => onChange(monday === list[0] ? null : monday);
  return (
    <div className="flex items-center gap-1 max-sm:col-span-2">
      <Button variant="outline" size="icon" aria-label="前一周" disabled={i >= list.length - 1} onClick={() => pick(list[i + 1])}>
        <ChevronLeftIcon />
      </Button>
      <Select value={week} onValueChange={pick}>
        <SelectTrigger aria-label="看哪一周" className="min-w-32 flex-1 tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {list.map((w) => (
            <SelectItem key={w} value={w} className="tabular-nums">
              {weekName(w)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" size="icon" aria-label="后一周" disabled={i <= 0} onClick={() => pick(list[i - 1])}>
        <ChevronRightIcon />
      </Button>
    </div>
  );
}

/** 范围：全部店铺，或某个市场、某家店；一个下拉里先市场后店铺 */
function ScopeSelect({ d, params }: { d: VocOverview; params: VocParams }) {
  const { market, shopId } = params.filters;
  const shops = d.filters.shops ?? [];
  const value = shopId ? `s:${shopId}` : market ? `m:${market}` : ALL;
  const unknown = shopId && !shops.some((s) => s.id === shopId) ? value : market && !d.filters.markets.some((m) => m.code === market) ? value : null;
  const pick = (v: string) => {
    if (v === ALL) return params.setFilter({ market: null, shopId: null });
    if (v.startsWith("m:")) return params.setFilter({ market: v.slice(2), shopId: null });
    const shop = shops.find((s) => s.id === v.slice(2));
    params.setFilter({ market: shop?.market ?? null, shopId: v.slice(2) });
  };
  return (
    <Select value={value} onValueChange={pick}>
      <SelectTrigger aria-label="范围" className="max-sm:w-full sm:max-w-52 sm:min-w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>全部店铺</SelectItem>
        {d.filters.markets.map((m) => (
          <SelectGroup key={m.code}>
            <SelectLabel>{m.label}</SelectLabel>
            <SelectItem value={`m:${m.code}`}>{m.label}全部店铺</SelectItem>
            {shops
              .filter((s) => s.market === m.code)
              .map((s) => (
                <SelectItem key={s.id} value={`s:${s.id}`}>
                  {s.name}（{PLATFORM_LABEL[s.platform]}）
                </SelectItem>
              ))}
          </SelectGroup>
        ))}
        {unknown && <SelectItem value={unknown}>不在你的店铺范围里</SelectItem>}
      </SelectContent>
    </Select>
  );
}

/** 产品按系列分组：组的先后跟着清单里系列第一次出现的位置，没填系列的归到最后的「未分系列」；一个系列都没有时只有一组 */
export function seriesGroups<P extends { series?: string | null }>(products: P[]): Array<{ series: string | null; products: P[] }> {
  const by = new Map<string | null, P[]>();
  for (const p of products) {
    const key = p.series?.trim() || null;
    const group = by.get(key);
    if (group) group.push(p);
    else by.set(key, [p]);
  }
  return [...by].map(([series, items]) => ({ series, products: items })).sort((a, b) => Number(a.series === null) - Number(b.series === null));
}

/** 正好选中了一个完整系列时是它的名字 */
export function wholeSeries(ids: string[] | undefined, products: Array<{ id: string; series?: string | null }>): string | undefined {
  if (!ids || ids.length < 2) return undefined;
  return seriesGroups(products).find((g) => g.series && g.products.length === ids.length && g.products.every((p) => ids.includes(p.id)))?.series ?? undefined;
}

/** 点系列名：这个系列还没全选就补齐，已经全选就全部去掉；别的系列里选的不动 */
export function toggleSeries(picked: string[], ids: string[]): string[] {
  return ids.every((id) => picked.includes(id)) ? picked.filter((id) => !ids.includes(id)) : [...new Set([...picked, ...ids])];
}

const boxOf = (on: number, of: number) => (on === 0 ? false : on === of ? true : "indeterminate");

/** 浮层里一次画出的产品数；再多就提示用搜索缩小 */
const PICKER_ROWS = 100;

/** 产品：可多选，按名称、系列、物料编码搜；有系列时按系列分组，点系列名选中整个系列。每点一下就生效，浮层不关 */
function ProductSelect({ d, names, params }: { d: VocOverview; names: VocNames; params: VocParams }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [accessories, setAccessories] = useState(false);
  // 各规格的编码不在汇总接口里，打开浮层才取
  const library = useQuery({ queryKey: productsKey, queryFn: () => api.get<ProductList>("/api/v1/products"), enabled: open });
  const all = d.filters.products;
  const { productIds } = params.filters;
  const picked = useMemo(() => productIds ?? [], [productIds]);
  const { groups, more } = useMemo(() => {
    const codes = new Map(library.data?.items.map((p) => [p.id, p.codes.join(" ")]));
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (p: VocProductRef) => {
      const text = `${p.series ?? ""} ${p.name} ${p.code} ${codes.get(p.id) ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    };
    const found = all.filter((p) => (accessories || p.kind !== "accessory" || picked.includes(p.id)) && hit(p));
    const shown = new Set(seriesGroups(found).flatMap((g) => g.products).slice(0, PICKER_ROWS));
    const groups = seriesGroups(found).map((g) => ({ ...g, shown: g.products.filter((p) => shown.has(p)) })).filter((g) => g.shown.length);
    return { groups, more: Math.max(0, found.length - PICKER_ROWS) };
  }, [all, library.data, search, accessories, picked]);
  const flat = !all.some((p) => p.series?.trim());
  const label = (() => {
    const series = wholeSeries(params.filters.productIds, all.filter((p) => p.kind !== "accessory"));
    return series ? `${series} 系列` : (productsText(params.filters.productIds, names) ?? "全部产品");
  })();
  const set = (ids: string[]) => {
    if (ids.length > VOC_PRODUCTS_MAX) return toast.error(`一次最多选 ${VOC_PRODUCTS_MAX} 个产品`);
    params.setFilter({ product: ids.length ? ids : null });
  };
  const row = (id: string, label: string) => (
    <CommandItem key={id} value={id} onSelect={() => set(toggleSeries(picked, [id]))} aria-checked={picked.includes(id)} className={cn("pointer-coarse:min-h-11 [&>svg]:hidden", !flat && "ps-7")}>
      <Checkbox checked={picked.includes(id)} tabIndex={-1} aria-hidden className="pointer-events-none" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
    </CommandItem>
  );
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} aria-label={`产品：${label}`} className="justify-between font-normal max-sm:w-full sm:max-w-64 sm:min-w-32">
          <span className="truncate">{label}</span>
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder="搜产品、系列或物料编码" aria-label="搜产品、系列或物料编码" />
          <CommandList aria-multiselectable>
            {groups.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">没有对得上的产品</p>}
            {groups.map((g) => {
              if (flat) return <CommandGroup key="all">{g.shown.map((p) => row(p.id, p.name))}</CommandGroup>;
              const ids = g.products.map((p) => p.id);
              const on = ids.filter((id) => picked.includes(id)).length;
              const name = g.series ?? "未分系列";
              return (
                <CommandGroup key={g.series ?? ""}>
                  <CommandItem value={`series:${g.series ?? ""}`} onSelect={() => set(toggleSeries(picked, ids))} aria-label={`${name}，整组，已选 ${on} / ${ids.length}`} className="font-medium pointer-coarse:min-h-11 [&>svg]:hidden">
                    <Checkbox checked={boxOf(on, ids.length)} tabIndex={-1} aria-hidden className="pointer-events-none" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                      {on} / {ids.length}
                    </span>
                  </CommandItem>
                  {g.shown.map((p) => row(p.id, p.name))}
                </CommandGroup>
              );
            })}
            {more > 0 && <p className="px-3 py-2 text-xs text-muted-foreground tabular-nums">还有 {more} 个没列出来，输入名称、系列或编码缩小范围。</p>}
            {!search.trim() && <CommandGroup>{row(VOC_NO_PRODUCT, NO_PRODUCT_LABEL)}</CommandGroup>}
          </CommandList>
        </Command>
        {all.some((p) => p.kind === "accessory") && (
          <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-line px-3 py-2 text-sm">
            列出配件
            <Switch checked={accessories} onCheckedChange={setAccessories} />
          </label>
        )}
        {picked.length > 0 && (
          <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-xs text-muted-foreground tabular-nums">
            已选 {picked.length} 个
            <Button variant="ghost" size="sm" onClick={() => set([])}>
              看全部产品
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function CategorySelect({ d, names, params }: { d: VocOverview; names: VocNames; params: VocParams }) {
  const value = params.filters.categoryId;
  const unknown = value && !d.filters.categories.some((c) => c.id === value) ? value : null;
  return (
    <Select value={value ?? ALL} onValueChange={(v) => params.setFilter({ category: v === ALL ? null : v })}>
      <SelectTrigger aria-label="问题类别" className="max-sm:w-full sm:max-w-48 sm:min-w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>全部类别</SelectItem>
        {d.filters.categories.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
        {unknown && <SelectItem value={unknown}>{names.category(unknown)}</SelectItem>}
      </SelectContent>
    </Select>
  );
}

/**
 * 筛选条：时间总在（跟进视图没有时间）；范围、产品、类别要等清单到了才出现。
 * 手机上两列等宽：时间占满一行，其余两个一行
 */
export function VocFilters({ d, names, params, tz, weeks }: { d?: VocOverview; names: VocNames | null; params: VocParams; tz: string; /** 本周视图可选的周 */ weeks: string[] }) {
  const { filters } = params;
  const filtered = params.timeChosen || Boolean(params.raw.get("week")) || Object.values(filters).some(Boolean);
  return (
    <>
      {params.view === "week" ? (
        <WeekSwitcher week={params.week} weeks={weeks} onChange={params.setWeek} />
      ) : isPage(params.view) ? (
        <VocRangePicker query={params.query} tz={tz} invalid={Boolean(params.rangeError)} chosen={params.timeChosen} onChange={params.setFilter} />
      ) : null}
      {d && names && (
        <>
          <ScopeSelect d={d} params={params} />
          <ProductSelect d={d} names={names} params={params} />
          <CategorySelect d={d} names={names} params={params} />
        </>
      )}
      {filtered && (
        <Button variant="ghost" onClick={params.resetFilter}>
          <RotateCcwIcon />
          恢复默认
        </Button>
      )}
    </>
  );
}

/** 手机宽度：时间、范围、产品、类别收进一个「筛选」按钮，从底部弹出；按钮上写已经改了几项 */
export function VocFiltersButton(props: Parameters<typeof VocFilters>[0] & { className?: string }) {
  const { params, className } = props;
  const changed = (params.timeChosen || params.raw.get("week") ? 1 : 0) + [params.filters.productIds, params.filters.market, params.filters.shopId, params.filters.categoryId].filter(Boolean).length;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" className={cn("pointer-coarse:min-h-11", className)}>
          <ListFilterIcon />
          筛选{changed > 0 && <span className="tabular-nums">· {changed}</span>}
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>筛选</SheetTitle>
        </SheetHeader>
        <div className="grid gap-2 px-4 *:w-full">
          <VocFilters {...props} />
        </div>
        <SheetFooter>
          <SheetClose asChild>
            <Button>完成</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** 团队：只影响「本周」的结论与事项和「跟进」列表，用来给某个团队单独看一版 */
export function TeamFilter({ params, className }: { params: VocParams; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span id="voc-team-label" className="shrink-0 text-[13px] text-muted-foreground max-sm:sr-only">
        团队
      </span>
      {/* 手机上和「筛选」同排：每段收窄到五段放得下，再窄的屏在轨道里横向滑，不被屏幕边切断 */}
      <ToggleGroup
        type="single"
        variant="segment"
        size="sm"
        data-hscroll="intended"
        className="max-w-full min-w-0 overflow-x-auto [scrollbar-width:none]"
        aria-labelledby="voc-team-label"
        value={params.filters.team ?? ALL}
        onValueChange={(v) => v && params.setFilter({ team: v === ALL ? null : (v as VocTeam) })}
      >
        <ToggleGroupItem value={ALL} className="px-3 max-sm:px-2.5 pointer-coarse:min-h-11">
          全部
        </ToggleGroupItem>
        {VOC_TEAMS.map((t) => (
          <ToggleGroupItem key={t} value={t} className="px-3 max-sm:px-2.5 pointer-coarse:min-h-11">
            {TEAM_FILTER_LABEL[t]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
