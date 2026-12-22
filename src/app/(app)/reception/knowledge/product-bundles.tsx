"use client";

// 套装（API-KB-056、API-KB-057）：一个卖家 SKU 里有几样东西，分成主产品和配件。能从编码读出来的自动识别，认不出的由管理员填组成；
// 确认一次，全部店铺里同一个卖家 SKU 都按它算，买家之声按其中的主产品归类
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CircleCheckIcon, Link2Icon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BUNDLE_ITEMS_MAX, BUNDLE_QTY_MAX, productBundleBody, type BundleItemView, type LibraryProductRow, type ProductBundle, type ProductDetail, type ProductKind } from "@/contracts/products";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, errorText } from "@/lib/api";
import { linkSummary, variantText } from "@/lib/product-variants";
import { useUrlParams } from "./knowledge-ui";
import { BundleState, ItemChip, LibrarySearch, LinkList, useBundles, useLibrary } from "./product-library-ui";
import { productDetailKey } from "./product-profile";
import { productsKey, unmappedKey } from "./qa-ui";

type Filter = "todo" | "all";
const isTodo = (b: ProductBundle) => b.state === "unknown" || b.state === "pending";

function useSaveBundle(onDone?: () => void) {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: productsKey });
    qc.invalidateQueries({ queryKey: unmappedKey });
    qc.invalidateQueries({ queryKey: ["voc"] });
  };
  return useMutation({
    mutationFn: ({ b, name, items }: { b: ProductBundle; name: string; items: BundleItemView[] }) =>
      api.put(`/api/v1/products/bundles`, { sku: b.sku, name, items: items.map(({ productId, qty, role }) => ({ productId, qty, role })), expected: b.updatedAt }),
    onSuccess: (_, { b }) => {
      const n = b.linkCount.shopee + b.linkCount.tiktok;
      toast.success(`已确认 ${b.sku}`, { description: n ? `${n} 个商品链接按这个组成对应` : undefined });
      refresh();
      onDone?.();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.problem.code === "bundle_stale") refresh();
      toast.error(errorText(e));
    },
  });
}

export function BundlesView({ admin }: { admin: boolean }) {
  const { params, update } = useUrlParams();
  const q = (params.get("pq") ?? "").slice(0, 100);
  // 管理员没选过时先看要处理的；都处理完了、或只能看的人，直接看全部
  const chosen = params.get("bf");
  const todo = useBundles("todo", "");
  const pending = todo.data?.pages[0].counts.todo ?? 0;
  const filter: Filter = chosen === "all" || chosen === "todo" ? chosen : admin && pending > 0 ? "todo" : "all";
  const list = useBundles(filter, q);
  const save = useSaveBundle();
  const [editing, setEditing] = useState<ProductBundle | null>(null);
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  if (list.isError) return <Panel><ErrorState error={list.error} onRetry={() => list.refetch()} /></Panel>;
  if (!first || !todo.data) return <Panel><LoadingRows rows={5} /></Panel>;
  return (
    <Panel className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup type="single" variant="segment" size="sm" value={filter} onValueChange={(v) => v && update({ bf: v })} aria-label="看哪些套装">
          <ToggleGroupItem value="todo" className="px-3 tabular-nums pointer-coarse:min-h-11">
            要处理 {first.counts.todo}
          </ToggleGroupItem>
          <ToggleGroupItem value="all" className="px-3 tabular-nums pointer-coarse:min-h-11">
            全部 {first.counts.all}
          </ToggleGroupItem>
        </ToggleGroup>
        <LibrarySearch placeholder="搜卖家 SKU、套装名或产品名" label="搜索套装" />
      </div>
      <p className="text-xs text-muted-foreground">{admin ? "确认一次，同一编码在各店都生效。" : "组成由管理员确认。"}买家之声按套装里的主产品归类。</p>
      {items.length === 0 ? (
        q ? (
          <EmptyState icon={SearchIcon} title="没有匹配的套装" description="换个卖家 SKU、套装名或产品名再搜。" action={<Button variant="outline" onClick={() => update({ pq: null })}>清除搜索</Button>} />
        ) : (
          <EmptyState icon={CircleCheckIcon} title={filter === "todo" ? "都处理完了" : "还没有套装"} description="平台上出现新的套装编码、或认不出的卖家 SKU 时会列在这里。" />
        )
      ) : (
        <ul className="grid">
          {items.map((b) => {
            const main = b.items.filter((i) => i.role === "main");
            const accessories = b.items.filter((i) => i.role === "accessory");
            const links = linkSummary(b.linkCount);
            const more = b.linkCount.shopee + b.linkCount.tiktok - b.links.length;
            return (
              <li key={b.sku} className="grid gap-3 border-b border-line py-4 first:pt-0 last:border-0 last:pb-0 lg:grid-cols-[14rem_minmax(0,1fr)_auto] lg:gap-6">
                <div className="grid content-start gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="[overflow-wrap:anywhere]">{b.name}</span>
                    <BundleState state={b.state} />
                  </span>
                  <span className="font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground">{b.sku}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
                    {links && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button type="button" className="focus-ring rounded-sm text-(--semantic-color-text-link) underline-offset-4 hover:underline pointer-coarse:min-h-11">
                            {links}
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="scroll-y max-h-96 w-[min(26rem,calc(100vw-1.5rem))]">
                          <LinkList links={b.links.map((l) => ({ ...l, id: `${l.shopId}:${l.externalProductId}` }))} />
                          {more > 0 && <p className="pt-2 text-xs text-muted-foreground">还有 {more} 条没有列出来</p>}
                        </PopoverContent>
                      </Popover>
                    )}
                    <span>近 90 天 {b.orders.toLocaleString("en-US")} 单</span>
                  </span>
                </div>
                <dl className="grid grid-cols-[3.5rem_minmax(0,1fr)] content-start gap-y-2 text-sm">
                  <dt className="leading-6 text-muted-foreground">主产品</dt>
                  <dd className="flex flex-wrap gap-1">{main.length ? main.map((i) => <ItemChip key={i.productId} item={i} />) : <span className="leading-6 text-muted-foreground">还没填</span>}</dd>
                  <dt className="leading-6 text-muted-foreground">配件</dt>
                  <dd className="flex flex-wrap gap-1">{accessories.length ? accessories.map((i) => <ItemChip key={i.productId} item={i} />) : <span className="leading-6 text-muted-foreground">{b.state === "unknown" ? "还没填" : "没有"}</span>}</dd>
                  {b.note && <dd className="col-start-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.note}</dd>}
                </dl>
                {admin && (
                  <div className="flex flex-wrap items-start gap-2">
                    {b.state === "pending" && (
                      <Button size="sm" aria-disabled={save.isPending || undefined} onClick={() => !save.isPending && save.mutate({ b, name: b.name, items: b.items })}>
                        {save.isPending && save.variables.b.sku === b.sku ? <Spinner /> : <CheckIcon />}
                        确认
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setEditing(b)}>
                      <PencilIcon />
                      {b.state === "unknown" ? "填组成" : "修改"}
                    </Button>
                    {b.state === "unknown" && (
                      <Button size="sm" variant="ghost" onClick={() => update({ bindings: "1", bq: b.sku, bstate: "all", bpage: null }, "push")}>
                        <Link2Icon />
                        按店关联
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage && (
        <Button variant="outline" size="sm" className="justify-self-start self-start" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
          {list.isFetchingNextPage && <Spinner />}
          再看 {Math.min(50, first.total - items.length)} 个
        </Button>
      )}
      {editing && <BundleDialog key={`${editing.sku}:${editing.updatedAt}`} bundle={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

function BundleDialog({ bundle, onClose }: { bundle: ProductBundle; onClose: () => void }) {
  const [items, setItems] = useState<BundleItemView[]>(bundle.items);
  const [name, setName] = useState(bundle.state === "unknown" ? "" : bundle.name);
  const save = useSaveBundle(onClose);
  const patch = (n: number, p: Partial<BundleItemView>) => setItems((list) => list.map((x, i) => (i === n ? { ...x, ...p } : x)));
  // 没起名时按里面的东西叫
  const mains = items.filter((i) => i.role === "main");
  const fallback = items.length === 1 ? (items[0].qty > 1 ? `${items[0].name} × ${items[0].qty}` : items[0].name) : mains.length ? `${[...new Set(mains.map((i) => i.name))].join(" + ")} 套装` : "";
  const finalName = name.trim() || [...fallback].slice(0, 40).join("");
  const parsed = productBundleBody.safeParse({ sku: bundle.sku, name: finalName || "套装", items: items.map(({ productId, qty, role }) => ({ productId, qty, role })), expected: bundle.updatedAt });
  const problem = parsed.success ? null : parsed.error.issues[0]?.message;
  const add = (p: LibraryProductRow, kind: ProductKind) => {
    const v = p.variants.find((x) => !items.some((i) => i.productId === x.id));
    if (v) setItems((l) => [...l, { productId: v.id, rootId: p.id, name: p.name, attrs: v.attrs, qty: 1, role: kind }]);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{bundle.state === "unknown" ? "填这个编码里有什么" : bundle.name}</DialogTitle>
          <DialogDescription className="font-mono text-xs [overflow-wrap:anywhere]">{bundle.sku}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="scroll-y -mx-6 flex min-h-0 flex-col gap-4 px-6 pb-1"
          id="bundle-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem && !save.isPending) save.mutate({ b: bundle, name: finalName, items });
          }}
        >
          <Field>
            <FieldLabel htmlFor="bundle-name">套装名称</FieldLabel>
            <Input id="bundle-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={fallback || "例如 三件装"} />
          </Field>
          {items.length > 0 && (
            <ul className="grid gap-2">
              {items.map((it, n) => (
                <li key={it.productId} className="flex flex-wrap items-center gap-2 rounded-(--semantic-radius-md) bg-muted/50 p-3">
                  <span className="min-w-32 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{it.name}</span>
                  <VariantSelect item={it} taken={items.filter((x) => x !== it).map((x) => x.productId)} onPick={(productId, attrs) => patch(n, { productId, attrs })} />
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={BUNDLE_QTY_MAX}
                    value={it.qty || ""}
                    onChange={(e) => patch(n, { qty: Math.min(BUNDLE_QTY_MAX, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) })}
                    className="h-8 w-16 tabular-nums"
                    aria-label={`${it.name} 的数量`}
                  />
                  <ToggleGroup type="single" variant="segment" size="sm" value={it.role} onValueChange={(v) => v && patch(n, { role: v as ProductKind })} aria-label={`${it.name} 在套装里算什么`}>
                    <ToggleGroupItem value="main" className="px-2.5 pointer-coarse:min-h-11">
                      主产品
                    </ToggleGroupItem>
                    <ToggleGroupItem value="accessory" className="px-2.5 pointer-coarse:min-h-11">
                      配件
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <Button type="button" size="icon-sm" variant="ghost" className="pointer-coarse:size-11" aria-label={`去掉 ${it.name}`} onClick={() => setItems((l) => l.filter((_, i) => i !== n))}>
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {items.length < BUNDLE_ITEMS_MAX && <AddItem onAdd={add} taken={items.map((i) => i.productId)} />}
          {items.length > 0 && problem && <p className="text-sm text-destructive">{items.some((i) => !i.qty) ? "数量至少填 1。" : mains.length ? `${problem}。` : "至少要有一个主产品，买家之声按主产品归类。"}</p>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" form="bundle-form" disabled={Boolean(problem)} aria-disabled={save.isPending || undefined}>
            {save.isPending && <Spinner />}
            确认组成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 这样东西是哪个规格；产品只有一个规格时不显示 */
function VariantSelect({ item, taken, onPick }: { item: BundleItemView; taken: string[]; onPick: (productId: string, attrs: BundleItemView["attrs"]) => void }) {
  const detail = useQuery({ queryKey: productDetailKey(item.rootId), queryFn: () => api.get<ProductDetail>(`/api/v1/products/${item.rootId}`), enabled: item.attrs.length > 0 });
  const variants = detail.data?.variants ?? [];
  if (!item.attrs.length) return null;
  return (
    <Select
      value={item.productId}
      onValueChange={(id) => {
        const v = variants.find((x) => x.id === id);
        if (v) onPick(v.id, v.attrs);
      }}
    >
      <SelectTrigger size="sm" className="max-w-44 min-w-28" aria-label={`${item.name} 的规格`}>
        <SelectValue>{variantText(item.attrs)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {variants.map((v) => (
          <SelectItem key={v.id} value={v.id} disabled={taken.includes(v.id)}>
            {variantText(v.attrs) || "没有规格"}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 从产品库里搜一样加进来：主产品、配件各列前 50 款 */
function AddItem({ onAdd, taken }: { onAdd: (p: LibraryProductRow, kind: ProductKind) => void; taken: string[] }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);
  const main = useLibrary("main", q, open);
  const accessory = useLibrary("accessory", q, open);
  const rows = (list: typeof main) => (list.data?.pages[0].items ?? []).filter((p) => p.variants.some((v) => !taken.includes(v.id)));
  const more = (list: typeof main) => (list.data ? list.data.pages[0].total - list.data.pages[0].items.length : 0);
  const loading = !main.data || !accessory.data;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="self-start">
          <PlusIcon />
          加一样东西
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-3rem))] p-0">
        <Command shouldFilter={false}>
          <CommandInput value={text} onValueChange={setText} placeholder="搜产品名、规格或编码" aria-label="搜产品" />
          <CommandList>
            {loading ? <LoadingRows rows={3} /> : <CommandEmpty>产品库里没有，先导入再来填</CommandEmpty>}
            {([["main", "主产品", main], ["accessory", "配件", accessory]] as const).map(([kind, label, list]) =>
              rows(list).length ? (
                <CommandGroup key={kind} heading={label}>
                  {rows(list).map((p) => (
                    <CommandItem
                      key={p.id}
                      value={p.id}
                      className="pointer-coarse:min-h-11"
                      onSelect={() => {
                        onAdd(p, kind);
                        setOpen(false);
                        setText("");
                      }}
                    >
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
                      <span className="max-w-32 truncate font-mono text-xs text-muted-foreground">{p.variants.length > 1 ? `${p.variants.length} 个规格` : p.variants[0]?.codes[0]}</span>
                    </CommandItem>
                  ))}
                  {more(list) > 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">还有 {more(list)} 款，搜一下再选</p>}
                </CommandGroup>
              ) : null,
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
