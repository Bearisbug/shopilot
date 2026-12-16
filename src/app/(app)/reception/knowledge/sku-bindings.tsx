"use client";

// 「卖家 SKU 关联」（PAGE-RECEPTION-KB，FLOW-PRODUCT-DICT S7、S8；API-KB-046、API-KB-047）：
// 管理员（products.manage）按店铺把卖家 SKU 关联到产品清单里的产品，并按店铺填颜色；产品系列跟随产品，各颜色共用。
// 建议的产品和颜色只供核对，勾选、选了产品或填了颜色的行保存后才生效（选择的规则见 sku-draft.ts）。
// 未保存的选择只算当前这一页看得见的行：有选择时不能翻页、换筛选，保存只提交这一页
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CircleCheckIcon, ListChecksIcon, PackageSearchIcon, PencilIcon, SearchIcon, Undo2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Product, SkuBindingBody, SkuBindingItem, SkuBindingList, SkuBindingQuery } from "@/contracts/products";
import { Notice } from "@/components/orders/order-ui";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { ApiError, api, errorText } from "@/lib/api";
import { PLATFORM_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { UnsavedMark } from "../reception-frame";
import { useUrlParams } from "./knowledge-ui";
import { FillSeries, ProductEditDialog } from "./product-edit-dialog";
import { productsKey, unmappedKey, useProducts } from "./qa-ui";
import { colorChanged, colorError, isCurrent, normColor, pickProduct, rebinds, setColor, shownColor, targetOf, toBodyItem, type Choice } from "./sku-draft";

type State = NonNullable<SkuBindingQuery["state"]>;
type Draft = ReadonlyMap<string, Choice>;

export const skuBindingsKey = ["sku-bindings"] as const;

const PAGE = 50;
const STATES: State[] = ["unmapped", "suggested", "automatic", "manual", "all"];
const STATE_LABEL: Record<State, string> = { unmapped: "未关联", suggested: "有建议", automatic: "自动对应", manual: "人工关联", all: "全部状态" };
const VIA_LABEL: Record<NonNullable<SkuBindingItem["suggestion"]>["via"], string> = { name: "名称", alias: "别名", code: "编码" };
/** 窄屏列表里产品、颜色、产品系列的标签：窄时在左边对着控件中线，够宽时在控件上方 */
const FIELD_LABEL = "py-2 text-xs leading-4 text-muted-foreground @xl:py-0";
const EXAMPLES_SHOWN = 3;
const TITLE_ID = "kb-sku-bindings-title";
const STALE_TOAST = "sku-bindings-stale";
const NO_DRAFT: Draft = new Map();
/** 未保存的选择按用户和商户放在模块里：切到别的页签或页面再回来还在，刷新页面才清空 */
const stash = new Map<string, Draft>();

const rowKey = (it: Pick<SkuBindingItem, "shopId" | "sku">) => `${it.shopId}:${it.sku}`;
const num = (v: number) => v.toLocaleString("en-US");

export function SkuBindings() {
  const me = useMe().data;
  const admin = Boolean(me?.active.permissions.includes("products.manage"));
  const stashKey = `${me?.user.id ?? ""}:${me?.active.merchantId ?? ""}`;
  const qc = useQueryClient();
  const router = useRouter();
  const products = useProducts();
  const { params, update } = useUrlParams();

  // 地址里的筛选先校验，不认识的值按默认（INT-020）
  const rawState = params.get("bstate") ?? "";
  const state: State = (STATES as string[]).includes(rawState) ? (rawState as State) : "unmapped";
  const qParam = (params.get("bq") ?? "").trim().slice(0, 100);
  const shopParam = (params.get("bshop") ?? "").slice(0, 64);
  const page = Math.max(1, Math.floor(Number(params.get("bpage"))) || 1);

  const [search, setSearch] = useState(qParam);
  // 在关联里直接补产品系列和类目：改的是产品本身，各颜色、各店铺共用。suggestedFor 是还没采纳建议的那一行，弹窗里写明不会因此采纳
  const [editing, setEditing] = useState<{ product: Product; suggestedFor?: string } | null>(null);
  const [draft, setDraftState] = useState<Draft>(() => stash.get(stashKey) ?? NO_DRAFT);
  const setDraft = (next: Draft) => {
    stash.set(stashKey, next);
    setDraftState(next);
  };

  const qs = new URLSearchParams({ state, offset: String((page - 1) * PAGE), limit: String(PAGE) });
  if (qParam) qs.set("q", qParam);
  if (shopParam) qs.set("shopId", shopParam);
  const query = qs.toString();
  const list = useQuery({
    queryKey: [...skuBindingsKey, query],
    queryFn: () => api.get<SkuBindingList>(`/api/v1/products/sku-bindings?${query}`),
    placeholderData: keepPreviousData,
    enabled: admin,
  });

  const save = useMutation({
    mutationFn: (body: SkuBindingBody) => api.put<{ changed: number }>("/api/v1/products/sku-bindings", body),
    onSuccess: (r) => {
      setDraft(NO_DRAFT);
      // 这一页的行可能全部离开当前筛选，表尾的按钮随之消失：焦点先交给标题
      document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
      qc.invalidateQueries({ queryKey: skuBindingsKey });
      qc.invalidateQueries({ queryKey: productsKey });
      qc.invalidateQueries({ queryKey: unmappedKey });
      // 买家之声的查询键都以 voc 开头
      qc.invalidateQueries({ queryKey: ["voc"] });
      toast.success(r.changed > 0 ? `已保存 ${num(r.changed)} 项关联` : "已保存，关联没有变化", {
        description: "买家之声会按新的关联重新统计。",
        action: { label: "查看买家之声", onClick: () => router.push("/voc") },
      });
    },
    onError: (e) => {
      // 整批都没有保存。刷新列表和产品清单：对不上最新状态的选择随后不再计入待保存，并另行提示
      qc.invalidateQueries({ queryKey: skuBindingsKey });
      qc.invalidateQueries({ queryKey: productsKey });
      if (e instanceof ApiError && e.status === 409) toast.error("没有保存：有关联或颜色刚被其他管理员改过。列表已刷新，请核对后重新选择再保存。", { id: STALE_TOAST });
      else toast.error(errorText(e));
    },
  });

  const data = list.data;
  const items = data?.items ?? [];
  const shops = data?.shops ?? [];
  const allProducts = products.data?.items ?? [];
  const shopById = new Map(shops.map((s) => [s.id, s]));
  const productById = new Map(allProducts.map((p) => [p.id, p]));
  const rowByKey = new Map(items.map((it) => [rowKey(it), it]));
  // 列表和产品清单都是这组筛选下最新读到的，才拿来核对未保存的选择
  const ready = Boolean(data && products.data) && !list.isPlaceholderData;
  // 这一行还在当前页、人工关联和颜色没被别人改过、选的产品还在清单里，选择才算数
  const valid = ([key, c]: [string, Choice]) => {
    const row = rowByKey.get(key);
    return row !== undefined && isCurrent(row, c) && (c.productId === null || productById.has(c.productId));
  };
  const live: Draft = ready ? new Map([...draft].filter(valid)) : draft;
  const saving = save.isPending;
  const dirty = live.size > 0;
  const stale = ready && !saving ? draft.size - live.size : 0;
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE));

  /** 换筛选、翻页。有未保存的选择时不动（对应的控件此时是禁用的），免得选择落到看不见的页上 */
  const nav = (patch: Record<string, string | null>) => {
    if (dirty) return;
    if (draft.size > 0) setDraft(NO_DRAFT);
    update(patch);
  };

  // 列表刷新后有选择对不上了：它们不再计入待保存，提示一次
  useEffect(() => {
    if (stale > 0) toast.warning(`有 ${stale} 项选择已取消：对应的卖家 SKU 不在这一页了，或它的关联、颜色刚被改过。请按最新状态重新选择。`, { id: STALE_TOAST });
  }, [stale]);

  // 有未保存的选择时，刷新或关页走浏览器原生确认
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // 搜索框输入停 400ms 后写进地址；有未保存的选择时先不搜，保存或放弃后再生效
  useEffect(() => {
    if (dirty || search.trim() === qParam) return;
    const t = setTimeout(() => nav({ bq: search.trim() || null, bpage: null }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只跟随输入和有没有未保存的选择变化
  }, [search, dirty]);

  // 页码超出了总数（保存后关联好的行离开了当前筛选）：回到最后一页
  useEffect(() => {
    if (ready && page > lastPage) update({ bpage: lastPage > 1 ? String(lastPage) : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在总数或页码变化时校验
  }, [ready, page, lastPage]);

  if (!admin) return null;

  /** 这一行的建议产品：还没对应到产品、且建议的产品还在清单里才算 */
  const suggestionOf = (it: SkuBindingItem) => (it.productId === null && it.suggestion ? productById.get(it.suggestion.productId) : undefined);
  const hasSuggestions = items.some((it) => suggestionOf(it));
  const openSuggestions = items.filter((it) => suggestionOf(it) && !live.has(rowKey(it))).length;

  /** 写回一行的选择；undefined 是这一行没有要保存的改动 */
  const put = (it: SkuBindingItem, c: Choice | undefined) => {
    const next = new Map(live);
    if (c) next.set(rowKey(it), c);
    else next.delete(rowKey(it));
    setDraft(next);
  };
  // 换产品不沿用原色；选回现在生效的产品且颜色没动等于没改
  const choose = (it: SkuBindingItem, productId: string | null) => put(it, pickProduct(it, live.get(rowKey(it)), productId));
  const recolor = (it: SkuBindingItem, color: string) => put(it, setColor(it, live.get(rowKey(it)), color));
  const unchoose = (it: SkuBindingItem) => put(it, undefined);
  // 只确认建议的产品；建议的颜色要逐行点「采用」
  const chooseSuggestions = () => {
    const next = new Map(live);
    for (const it of items) {
      const suggested = suggestionOf(it);
      const c = suggested && !next.has(rowKey(it)) ? pickProduct(it, undefined, suggested.id) : undefined;
      if (c) next.set(rowKey(it), c);
    }
    setDraft(next);
  };
  const submit = () => {
    if (!ready || !dirty || saving) return;
    // 颜色超长的行不提交：焦点交给第一个出错的颜色框（窄屏和宽屏各渲染一份，取看得见的那个）
    const bad = items.find((it) => colorError(live.get(rowKey(it))));
    if (bad) {
      const inputs = document.querySelectorAll<HTMLInputElement>(`[data-color-input="${CSS.escape(rowKey(bad))}"]`);
      return [...inputs].find((el) => el.offsetParent !== null)?.focus();
    }
    save.mutate({
      items: items.flatMap((it) => {
        const c = live.get(rowKey(it));
        return c ? [toBodyItem(it, c)] : [];
      }),
    });
  };
  const discard = () => {
    if (!dirty || saving) return;
    const dropped = live;
    setDraft(NO_DRAFT);
    toast(`已放弃 ${dropped.size} 项选择`, { action: { label: "撤销", onClick: () => setDraft(dropped) } });
  };
  const go = (p: number) => {
    if (dirty || p < 1 || p > lastPage) return;
    nav({ bpage: p > 1 ? String(p) : null });
    document.getElementById(TITLE_ID)?.scrollIntoView({ block: "start" });
  };
  const clearFilters = () => {
    setSearch("");
    nav({ bq: null, bshop: null, bstate: null, bpage: null });
  };

  const narrowed = qParam !== "" || shopParam !== "";
  const shopKnown = shops.some((s) => s.id === shopParam);
  const from = (page - 1) * PAGE + 1;
  const showTable = !list.isError && !products.isError && Boolean(data && products.data) && items.length > 0;

  // 每行的各块内容，宽屏表格和窄屏列表共用
  const rows = items.map((it) => {
    const key = rowKey(it);
    const choice = live.get(key);
    const shop = shopById.get(it.shopId);
    const suggested = suggestionOf(it);
    const name = `${it.sku}（${shop?.name ?? "店铺未知"}）`;
    const target = targetOf(it, choice);
    return {
      key,
      selected: Boolean(choice),
      check: (
        // 没有建议、也没选产品的行没有可勾的内容。用 aria-disabled：取消勾选后焦点还留在勾选框上
        <Checkbox
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-(--state-disabled)"
          checked={Boolean(choice)}
          aria-disabled={saving || (!choice && !suggested) || undefined}
          onCheckedChange={(v) => {
            if (saving) return;
            if (v !== true) unchoose(it);
            else if (suggested) choose(it, suggested.id);
          }}
          aria-label={`把 ${name} 纳入本次保存`}
        />
      ),
      sku: (
        <>
          <p className="font-mono text-xs leading-5 font-medium [overflow-wrap:anywhere]">{it.sku}</p>
          <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span className="[overflow-wrap:anywhere]">{shop?.name ?? "店铺未知"}</span>
            {shop && (
              <span className="whitespace-nowrap">
                {PLATFORM_LABEL[shop.platform]} {shop.market}
              </span>
            )}
          </p>
        </>
      ),
      listings: <Listings it={it} />,
      product: (
        <ProductField
          it={it}
          choice={choice}
          label={name}
          picked={choice?.productId ? productById.get(choice.productId) : undefined}
          current={it.productId ? productById.get(it.productId) : undefined}
          suggested={suggested}
          products={allProducts}
          saving={saving}
          onPick={(id) => choose(it, id)}
          onClear={it.manualProductId !== null ? () => choose(it, null) : undefined}
        />
      ),
      color: <ColorField it={it} choice={choice} label={name} saving={saving} onChange={(v) => recolor(it, v)} />,
      series: (
        <SeriesField
          product={target ? productById.get(target) : undefined}
          suggested={target ? undefined : suggested}
          onEdit={(product) => setEditing({ product, suggestedFor: target ? undefined : name })}
        />
      ),
    };
  });

  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby={TITLE_ID}>
      <div className="min-w-0">
        <h2 id={TITLE_ID} tabIndex={-1} className="flex items-baseline gap-2 text-lg font-semibold">
          卖家 SKU 关联
          {data && <span className="text-sm font-normal text-muted-foreground tabular-nums">{num(total)}</span>}
        </h2>
        <p className="mt-0.5 text-xs text-pretty text-muted-foreground">按店铺把卖家 SKU 关联到产品并填写颜色，同一产品的各颜色共用产品系列。建议点「采用」或勾选，保存后才生效</p>
      </div>
      {products.data && allProducts.length === 0 && <Notice>产品清单还是空的。先到「产品清单」导入产品，才能给卖家 SKU 选产品。</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <search aria-label="筛选卖家 SKU" className="flex min-w-56 flex-1 flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full @lg:w-64" data-disabled={dirty || undefined}>
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput value={search} onChange={(e) => setSearch(e.target.value)} disabled={dirty} placeholder="搜卖家 SKU 或商品标题" aria-label="搜索卖家 SKU 或商品标题" />
          </InputGroup>
          <Select value={shopParam || "all"} onValueChange={(v) => nav({ bshop: v === "all" ? null : v, bpage: null })} disabled={dirty}>
            <SelectTrigger size="sm" className="max-w-56" aria-label="按店铺筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部店铺</SelectItem>
              {shopParam && !shopKnown && <SelectItem value={shopParam}>所选店铺</SelectItem>}
              {shops.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}（{PLATFORM_LABEL[s.platform]} {s.market}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={state} onValueChange={(v) => nav({ bstate: v === "unmapped" ? null : v, bpage: null })} disabled={dirty}>
            <SelectTrigger size="sm" aria-label="按关联状态筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATES.map((s) => (
                <SelectItem key={s} value={s}>
                  {STATE_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </search>
        {hasSuggestions && (
          <Button variant="outline" size="sm" aria-disabled={openSuggestions === 0 || saving || undefined} onClick={() => openSuggestions > 0 && !saving && chooseSuggestions()}>
            <ListChecksIcon />
            勾选本页全部建议
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorState
          error={list.error}
          onRetry={() => list.refetch()}
          action={
            (narrowed || state !== "unmapped" || page > 1) && !dirty ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                清除筛选
              </Button>
            ) : undefined
          }
        />
      ) : products.isError ? (
        <ErrorState error={products.error} onRetry={() => products.refetch()} />
      ) : !data || !products.data || (items.length === 0 && (list.isPlaceholderData || page > lastPage)) ? (
        <LoadingRows rows={6} />
      ) : items.length === 0 ? (
        narrowed ? (
          <EmptyState
            icon={SearchIcon}
            title="没有符合筛选条件的卖家 SKU"
            description="换个关键词或店铺再找。"
            action={
              <Button variant="outline" onClick={clearFilters}>
                清除筛选
              </Button>
            }
          />
        ) : state === "all" ? (
          <EmptyState icon={PackageSearchIcon} title="还没有卖家 SKU" description="同步平台商品或有订单进来后，各店的卖家 SKU 会出现在这里。" />
        ) : (
          <EmptyState
            icon={state === "unmapped" ? CircleCheckIcon : SearchIcon}
            title={state === "unmapped" ? "没有未关联的卖家 SKU" : `没有「${STATE_LABEL[state]}」的卖家 SKU`}
            description={state === "unmapped" ? "各店的卖家 SKU 都已对应到产品。要改已有的关联，先查看全部，再在行里更改。" : "换一个关联状态再看。"}
            action={
              <Button variant="outline" onClick={() => nav({ bstate: "all", bpage: null })}>
                查看全部
              </Button>
            }
          />
        )
      ) : (
        <>
          {/* 宽屏是表格，不够宽时是每个卖家 SKU 一块的列表。两套只显示一套，看不见的那套不进读屏和 Tab 顺序 */}
          <div aria-busy={list.isPlaceholderData || undefined} className={cn(list.isPlaceholderData && "opacity-60")}>
            <Table aria-labelledby={TITLE_ID} className="hidden table-fixed @5xl:table">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="w-8">
                    <span className="sr-only">纳入本次保存</span>
                  </TableHead>
                  <TableHead scope="col" className="w-[16%]">
                    卖家 SKU 和店铺
                  </TableHead>
                  <TableHead scope="col" className="w-[21%]">
                    商品
                  </TableHead>
                  <TableHead scope="col" className="w-[26%]">
                    产品
                  </TableHead>
                  <TableHead scope="col" className="w-[18%]">
                    颜色
                  </TableHead>
                  <TableHead scope="col">产品系列</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.key} data-state={r.selected ? "selected" : undefined}>
                    {/* 控件都是 32px 高、顶端对齐；文字列下移半行，首行和控件对着同一条中线 */}
                    <TableCell className="py-3 align-top">
                      <div className="pt-2">{r.check}</div>
                    </TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">
                      <div className="pt-1.5">{r.sku}</div>
                    </TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">
                      <div className="pt-1.5">{r.listings}</div>
                    </TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">{r.product}</TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">{r.color}</TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">{r.series}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <ul role="list" aria-labelledby={TITLE_ID} className="flex flex-col @5xl:hidden">
              {rows.map((r) => (
                <li key={r.key} data-state={r.selected ? "selected" : undefined} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b border-border px-2 py-3 last:border-0 data-[state=selected]:bg-accent">
                  <div className="pt-0.5">{r.check}</div>
                  <div className="flex min-w-0 flex-col gap-3">
                    <div className="grid gap-x-6 gap-y-1.5 @xl:grid-cols-2">
                      <div className="min-w-0">{r.sku}</div>
                      <div className="min-w-0">{r.listings}</div>
                    </div>
                    {/* 窄时标签在左、控件在右，一项一行；够宽时三项并排，标签在上 */}
                    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-2 @xl:grid-flow-col @xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)] @xl:grid-rows-[auto_auto] @xl:gap-x-4 @xl:gap-y-1">
                      <div className="contents">
                        <dt className={FIELD_LABEL}>产品</dt>
                        <dd className="min-w-0">{r.product}</dd>
                      </div>
                      <div className="contents">
                        <dt className={FIELD_LABEL}>颜色</dt>
                        <dd className="min-w-0">{r.color}</dd>
                      </div>
                      <div className="contents">
                        <dt className={FIELD_LABEL}>产品系列</dt>
                        <dd className="min-w-0">{r.series}</dd>
                      </div>
                    </dl>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          {total > PAGE && (
            <nav aria-label="卖家 SKU 翻页" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
              <span className="tabular-nums">
                第 {num(from)}–{num(from + items.length - 1)} 项，共 {num(total)} 项
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" aria-disabled={page <= 1 || dirty || undefined} onClick={() => go(page - 1)}>
                  <ChevronLeftIcon />
                  上一页
                </Button>
                <Button variant="outline" size="sm" aria-disabled={page >= lastPage || dirty || undefined} onClick={() => go(page + 1)}>
                  下一页
                  <ChevronRightIcon />
                </Button>
              </div>
            </nav>
          )}
        </>
      )}
      {(showTable || dirty) && (
        <div
          className={cn(
            "-mx-5 -mb-5 flex items-center justify-between gap-x-4 rounded-b-(--semantic-radius-lg) border-t border-border bg-card px-5 py-2.5",
            // 没有选择时是普通表尾；有选择才吸在滚动区底部。吸底时在下面补一条页面底色，滚动区的底部留白处不露出下面的行
            dirty && "sticky bottom-0 z-10 after:absolute after:inset-x-0 after:top-full after:h-8 after:bg-background",
          )}
        >
          <p className="min-w-0 flex-1 text-sm">
            {dirty ? (
              <>
                已选 <span className="font-semibold tabular-nums">{live.size}</span> 项<span className="block text-xs text-muted-foreground @lg:ms-2 @lg:inline">保存或放弃后才能翻页、换筛选</span>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">勾选建议、给某一行选择产品或填写颜色，再在这里保存</span>
            )}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" aria-disabled={!dirty || saving || undefined} onClick={discard}>
              放弃
            </Button>
            <Button size="sm" aria-disabled={!ready || !dirty || saving || undefined} onClick={submit}>
              {saving && <Spinner />}
              保存
            </Button>
          </div>
        </div>
      )}
      <ProductEditDialog product={editing?.product ?? null} focus="series" suggestedFor={editing?.suggestedFor} onClose={() => setEditing(null)} />
    </Panel>
  );
}

/** 这个卖家 SKU 下的商品：标题示例和数量 */
function Listings({ it }: { it: SkuBindingItem }) {
  const rest = it.examples.length - EXAMPLES_SHOWN;
  return (
    <>
      {it.examples.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {it.examples.slice(0, EXAMPLES_SHOWN).map((title, i) => (
            <li key={i} className={cn("[overflow-wrap:anywhere]", i > 0 && "text-xs text-muted-foreground")}>
              {title}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">没有商品标题</p>
      )}
      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
        {rest > 0 && <span className="whitespace-nowrap">另有 {num(rest)} 个标题</span>}
        <span className="whitespace-nowrap">平台商品 {num(it.listingCount)}</span>
        <span className="whitespace-nowrap">订单 {num(it.orderCount)}</span>
      </p>
    </>
  );
}

function ProductName({ product }: { product: Product | undefined }) {
  if (!product) return <span className="text-muted-foreground">产品已不在清单里</span>;
  return (
    <>
      <span className="font-medium [overflow-wrap:anywhere]">{product.name}</span>
      <span className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{product.code}</span>
    </>
  );
}

/**
 * 一行的产品：选择器上写着保存后这一行的产品（未保存的换产品或解除优先，其次是现在生效的），下面一行写来源或改了什么。
 * 还没关联时建议单独列在选择器下面，点「采用」或勾选才进入选择
 */
function ProductField({
  it,
  choice,
  label,
  picked,
  current,
  suggested,
  products,
  saving,
  onPick,
  onClear,
}: {
  it: SkuBindingItem;
  choice: Choice | undefined;
  label: string;
  picked: Product | undefined;
  current: Product | undefined;
  suggested: Product | undefined;
  products: Product[];
  saving: boolean;
  onPick: (productId: string) => void;
  onClear?: () => void;
}) {
  // 换了产品或解除时是这次的选择；只改颜色不算
  const rebinding = choice && rebinds(it, choice) ? choice : undefined;
  const removing = rebinding?.productId === null;
  const target = targetOf(it, choice);
  // 建议还没被选中时才列出来
  const via = suggested && it.suggestion && choice?.productId !== suggested.id ? it.suggestion.via : null;
  const note = "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground";
  return (
    <div className="flex min-w-0 flex-col items-stretch gap-1">
      <TargetPicker label={`为 ${label} 选择产品`} value={target} products={products} disabled={saving} onPick={onPick} onClear={onClear}>
        {target === null ? <span className="text-muted-foreground">选择产品</span> : <ProductName product={rebinding ? picked : current} />}
      </TargetPicker>
      {rebinding ? (
        <p className={note}>
          <UnsavedMark show className="text-foreground" />
          {removing ? (
            <span>解除人工关联，保存后按物料编码自动对应</span>
          ) : it.productId ? (
            <span className="[overflow-wrap:anywhere]">原来是「{current?.name ?? "已不在清单里的产品"}」</span>
          ) : suggested?.id === rebinding.productId ? (
            <span>采纳建议</span>
          ) : null}
        </p>
      ) : (
        it.productId && (
          // 只改了颜色：自动对应的行保存后成为人工关联
          <p className={note}>{it.manualProductId ? "人工关联" : choice ? "自动对应，保存后转为人工关联" : "自动对应"}</p>
        )
      )}
      {via && suggested && (
        <p className={note}>
          <Badge variant="outline">建议</Badge>
          <span className="text-foreground [overflow-wrap:anywhere]">{suggested.name}</span>
          <span className="whitespace-nowrap">{VIA_LABEL[via]}匹配</span>
          <Button variant="link" size="xs" className="h-auto px-0" aria-disabled={saving || undefined} onClick={() => !saving && onPick(suggested.id)} aria-label={`${label}采用建议产品「${suggested.name}」`}>
            采用
          </Button>
        </p>
      )}
    </div>
  );
}

/** 给一行选产品：按钮上写着当前的产品；在完整的产品清单里搜编码、名称、别名；这一行有人工关联时可以解除 */
function TargetPicker({
  label,
  value,
  products,
  disabled,
  onPick,
  onClear,
  children,
}: {
  label: string;
  value: string | null;
  products: Product[];
  disabled: boolean;
  onPick: (productId: string) => void;
  onClear?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled} className="h-auto min-h-8 w-full justify-between gap-2 py-1 text-left font-normal whitespace-normal">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="sr-only">{label}，现在是</span>
            {children}
          </span>
          <ChevronDownIcon className="opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput placeholder="搜编码、名称、系列或别名" aria-label="搜索产品" />
          <CommandList label="产品">
            <CommandEmpty>{products.length === 0 ? "还没有产品清单，先到「产品清单」导入。" : "没有匹配的产品。"}</CommandEmpty>
            {onClear && (
              <>
                <CommandGroup>
                  <CommandItem
                    value="__clear__ 解除人工关联"
                    onSelect={() => {
                      onClear();
                      setOpen(false);
                    }}
                  >
                    <Undo2Icon aria-hidden />
                    解除人工关联
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            <CommandGroup>
              {products.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`${p.id} ${p.code} ${p.name} ${p.series ?? ""} ${p.aliases.join(" ")}`}
                  onSelect={() => {
                    onPick(p.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon className={cn("size-4", value === p.id ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {p.name}
                    {p.series && <span className="ms-2 text-xs text-muted-foreground">{p.series}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{p.code}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * 一行的颜色：输入框里是保存后的颜色。还没有产品时不能填；换产品时留空，不沿用原来的颜色；解除关联时颜色一起移除。
 * 建议的颜色只作提示，点「采用」才填进去，保存后才生效
 */
function ColorField({ it, choice, label, saving, onChange }: { it: SkuBindingItem; choice: Choice | undefined; label: string; saving: boolean; onChange: (color: string) => void }) {
  const errorId = useId();
  const target = targetOf(it, choice);
  const value = shownColor(it, choice);
  const removing = choice?.productId === null;
  const error = colorError(choice);
  const changed = colorChanged(it, choice);
  const suggestion = it.suggestedColor ?? null;
  const showSuggestion = suggestion !== null && !removing && normColor(value) !== suggestion;
  const old = it.color ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input
        data-color-input={rowKey(it)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        readOnly={saving}
        disabled={target === null}
        placeholder={removing ? "随关联移除" : target === null ? "先选产品" : "未填"}
        aria-label={`${label}的颜色`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="h-8"
      />
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
      {(changed || showSuggestion) && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {changed && <UnsavedMark show className="text-foreground" />}
          {changed && old !== null && (removing ? <span>颜色随关联一并移除</span> : rebinds(it, choice!) && <span className="[overflow-wrap:anywhere]">不沿用原来的「{old}」</span>)}
          {/* 还没有产品时输入框写着「先选产品」，建议只列出来，选了产品才能采用 */}
          {showSuggestion && (
            <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
              <Badge variant="outline">建议</Badge>
              <span className="text-foreground [overflow-wrap:anywhere]">{suggestion}</span>
              {target !== null && (
                <Button variant="link" size="xs" className="h-auto px-0" aria-disabled={saving || undefined} onClick={() => !saving && onChange(suggestion)} aria-label={`${label}采用建议颜色「${suggestion}」`}>
                  采用
                </Button>
              )}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * 一行的产品系列和类目：跟随这一行保存后的产品，同一产品的各颜色共用。还没采纳的建议也能补系列，改的只是那个产品本身。
 * 没填系列时是一个可点的「未填」，填过的可以改
 */
function SeriesField({ product, suggested, onEdit }: { product: Product | undefined; suggested: Product | undefined; onEdit: (product: Product) => void }) {
  const p = product ?? suggested;
  if (!p) return <p className="flex min-h-8 items-center text-muted-foreground">—</p>;
  const pending = !product;
  const whose = `${pending ? "建议的产品" : ""}「${p.name}」`;
  return (
    <div className="flex min-w-0 flex-col items-start">
      <p className="flex min-h-8 min-w-0 items-center gap-x-1">
        {p.series ? (
          <>
            <span className={cn("[overflow-wrap:anywhere]", pending && "text-muted-foreground")}>{p.series}</span>
            <Button variant="ghost" size="icon-xs" onClick={() => onEdit(p)} aria-label={`修改${whose}的系列和类目`}>
              <PencilIcon />
            </Button>
          </>
        ) : (
          <FillSeries label={`为${whose}填写系列`} onClick={() => onEdit(p)} />
        )}
      </p>
      {p.category && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">类目：{p.category}</p>}
    </div>
  );
}
