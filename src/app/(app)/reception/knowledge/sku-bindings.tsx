"use client";

// 「卖家 SKU 关联」（PAGE-RECEPTION-KB，FLOW-PRODUCT-DICT S7、S8；API-KB-046、API-KB-047）：
// 管理员（products.manage）按店铺把卖家 SKU 关联到产品清单里的产品。建议只供核对，勾选或选了产品的行保存后才生效。
// 未保存的选择只算当前这一页看得见的行：有选择时不能翻页、换筛选，保存只提交这一页
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CircleCheckIcon, ListChecksIcon, PackageSearchIcon, SearchIcon, Undo2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Product, SkuBindingBody, SkuBindingItem, SkuBindingList, SkuBindingQuery } from "@/contracts/products";
import { Notice } from "@/components/orders/order-ui";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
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
import { productsKey, unmappedKey, useProducts } from "./qa-ui";

type State = NonNullable<SkuBindingQuery["state"]>;
/** 一行未保存的选择。productId 为 null 是解除人工关联；expected 是选择时这一行的人工关联，保存时交给服务端判断有没有被别人改过 */
type Choice = { productId: string | null; expected: string | null };
type Draft = ReadonlyMap<string, Choice>;

export const skuBindingsKey = ["sku-bindings"] as const;

const PAGE = 50;
const STATES: State[] = ["unmapped", "suggested", "automatic", "manual", "all"];
const STATE_LABEL: Record<State, string> = { unmapped: "未关联", suggested: "有建议", automatic: "自动对应", manual: "人工关联", all: "全部状态" };
const VIA_LABEL: Record<NonNullable<SkuBindingItem["suggestion"]>["via"], string> = { name: "产品名称", alias: "别名", code: "物料编码" };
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
      if (e instanceof ApiError && e.status === 409) toast.error("没有保存：有关联刚被其他管理员改过。列表已刷新，请核对后重新选择再保存。", { id: STALE_TOAST });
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
  // 这一行还在当前页、人工关联没被别人改过、选的产品还在清单里，选择才算数
  const valid = ([key, c]: [string, Choice]) => {
    const row = rowByKey.get(key);
    return row !== undefined && row.manualProductId === c.expected && (c.productId === null || productById.has(c.productId));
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
    if (stale > 0) toast.warning(`有 ${stale} 项选择已取消：对应的卖家 SKU 不在这一页了，或它的关联刚被改过。请按最新状态重新选择。`, { id: STALE_TOAST });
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

  const choose = (it: SkuBindingItem, productId: string | null) => {
    const next = new Map(live);
    // 选回现在生效的产品等于没改
    if (productId !== null && productId === it.productId) next.delete(rowKey(it));
    else next.set(rowKey(it), { productId, expected: it.manualProductId });
    setDraft(next);
  };
  const unchoose = (it: SkuBindingItem) => {
    const next = new Map(live);
    next.delete(rowKey(it));
    setDraft(next);
  };
  const chooseSuggestions = () => {
    const next = new Map(live);
    for (const it of items) {
      const suggested = suggestionOf(it);
      if (suggested && !next.has(rowKey(it))) next.set(rowKey(it), { productId: suggested.id, expected: it.manualProductId });
    }
    setDraft(next);
  };
  const submit = () => {
    if (!ready || !dirty || saving) return;
    save.mutate({
      items: items.flatMap((it) => {
        const c = live.get(rowKey(it));
        return c ? [{ shopId: it.shopId, sku: it.sku, productId: c.productId, expectedManualProductId: c.expected }] : [];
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

  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby={TITLE_ID}>
      <div className="min-w-0">
        <h2 id={TITLE_ID} tabIndex={-1} className="flex items-baseline gap-2 text-lg font-semibold">
          卖家 SKU 关联
          {data && <span className="text-sm font-normal text-muted-foreground tabular-nums">{num(total)}</span>}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">按店铺把卖家 SKU 关联到产品；建议要勾选并保存才生效</p>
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
          <Table aria-labelledby={TITLE_ID} aria-busy={list.isPlaceholderData || undefined} className={cn(list.isPlaceholderData && "opacity-60")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-8">
                  <span className="sr-only">纳入本次保存</span>
                </TableHead>
                <TableHead scope="col" className="@3xl:w-56">
                  卖家 SKU
                </TableHead>
                <TableHead scope="col" className="hidden @3xl:table-cell">
                  商品
                </TableHead>
                <TableHead scope="col" className="w-[46%] @3xl:w-88">
                  关联产品
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((it) => {
                const choice = live.get(rowKey(it));
                const shop = shopById.get(it.shopId);
                const suggested = suggestionOf(it);
                const name = `${it.sku}（${shop?.name ?? "店铺未知"}）`;
                return (
                  <TableRow key={rowKey(it)} data-state={choice ? "selected" : undefined}>
                    <TableCell className="py-3 align-top">
                      {/* 没有建议、也没选产品的行没有可勾的内容。用 aria-disabled：取消勾选后焦点还留在勾选框上 */}
                      <Checkbox
                        className="mt-0.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-(--state-disabled)"
                        checked={Boolean(choice)}
                        aria-disabled={saving || (!choice && !suggested) || undefined}
                        onCheckedChange={(v) => {
                          if (saving) return;
                          if (v !== true) unchoose(it);
                          else if (suggested) choose(it, suggested.id);
                        }}
                        aria-label={`把 ${name} 纳入本次保存`}
                      />
                    </TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">
                      <p className="font-mono text-xs leading-5 font-medium [overflow-wrap:anywhere]">{it.sku}</p>
                      <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                        <span className="[overflow-wrap:anywhere]">{shop?.name ?? "店铺未知"}</span>
                        {shop && (
                          <span className="whitespace-nowrap">
                            {PLATFORM_LABEL[shop.platform]} {shop.market}
                          </span>
                        )}
                      </p>
                      {/* 窄屏不留商品列：标题和数量写在店铺下面 */}
                      <div className="mt-1.5 @3xl:hidden">
                        <Listings it={it} />
                      </div>
                    </TableCell>
                    <TableCell className="hidden py-3 align-top whitespace-normal @3xl:table-cell">
                      <Listings it={it} />
                    </TableCell>
                    <TableCell className="py-3 align-top whitespace-normal">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                        <Target it={it} choice={choice} picked={choice?.productId ? productById.get(choice.productId) : undefined} current={it.productId ? productById.get(it.productId) : undefined} suggested={suggested} />
                        <TargetPicker
                          label={`为 ${name} 选择产品`}
                          text={it.productId ? "更改" : "选择产品"}
                          value={choice ? choice.productId : it.productId}
                          products={allProducts}
                          disabled={saving}
                          onPick={(id) => choose(it, id)}
                          onClear={it.manualProductId !== null ? () => choose(it, null) : undefined}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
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
              <span className="text-xs text-muted-foreground">勾选建议或给某一行选择产品，再在这里保存</span>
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

/** 一行的关联目标：未保存的选择优先，其次是现在生效的产品（人工或自动），再次是建议 */
function Target({ it, choice, picked, current, suggested }: { it: SkuBindingItem; choice: Choice | undefined; picked: Product | undefined; current: Product | undefined; suggested: Product | undefined }) {
  const line = "flex flex-wrap items-baseline gap-x-2";
  const note = "mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground";
  if (choice) {
    const removing = choice.productId === null;
    return (
      <div className="min-w-0 flex-1 basis-40">
        <p className={line}>{removing ? <span className="font-medium">解除人工关联</span> : <ProductName product={picked} />}</p>
        <p className={note}>
          <UnsavedMark show className="text-foreground" />
          {removing ? <span>保存后按物料编码自动对应</span> : it.productId ? <span className="[overflow-wrap:anywhere]">原来是「{current?.name ?? "已不在清单里的产品"}」</span> : suggested?.id === choice.productId ? <span>确认建议</span> : null}
        </p>
      </div>
    );
  }
  if (it.productId) {
    return (
      <div className="min-w-0 flex-1 basis-40">
        <p className={line}>
          <ProductName product={current} />
        </p>
        <p className={note}>{it.manualProductId ? "人工关联" : "自动对应"}</p>
      </div>
    );
  }
  if (suggested && it.suggestion) {
    return (
      <div className="min-w-0 flex-1 basis-40">
        <p className={line}>
          <Badge variant="outline">建议</Badge>
          <span className="[overflow-wrap:anywhere]">{suggested.name}</span>
          <span className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{suggested.code}</span>
        </p>
        <p className={note}>按{VIA_LABEL[it.suggestion.via]}匹配，勾选并保存后生效</p>
      </div>
    );
  }
  return <p className="min-w-0 flex-1 basis-40 text-muted-foreground">未关联</p>;
}

/** 给一行选产品：在完整的产品清单里搜编码、名称、别名；这一行有人工关联时可以解除 */
function TargetPicker({
  label,
  text,
  value,
  products,
  disabled,
  onPick,
  onClear,
}: {
  label: string;
  text: string;
  value: string | null;
  products: Product[];
  disabled: boolean;
  onPick: (productId: string) => void;
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={label} disabled={disabled} className="shrink-0 font-normal">
          {text}
          <ChevronDownIcon className="opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <Command>
          <CommandInput placeholder="搜编码、名称或别名" aria-label="搜索产品" />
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
                  value={`${p.id} ${p.code} ${p.name} ${p.aliases.join(" ")}`}
                  onSelect={() => {
                    onPick(p.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon className={cn("size-4", value === p.id ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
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
