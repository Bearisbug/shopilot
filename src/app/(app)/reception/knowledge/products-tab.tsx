"use client";

// 「产品」页签（PAGE-RECEPTION-KB，API-KB-020 至 API-KB-025、API-KB-055 至 API-KB-057）：产品库分主产品、套装、配件三个视图，地址参数 ptab。
// 管理员（products.manage）可导入、改、删、同步、确认套装；组长、员工只读。点一个产品打开它的侧栏（product-profile.tsx，?product=<id>）。
// 管理员另有「卖家 SKU 关联」视图（sku-bindings.tsx），地址带 bindings=1 时直达
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileUpIcon, PackageIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PRODUCT_IMPORT_ROWS_MAX, PRODUCT_IMPORT_TEXT_MAX, type ListingSyncResult, type Product, type ProductDetail, type ProductImportResult } from "@/contracts/products";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Notice } from "@/components/orders/order-ui";
import { EmptyState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCan } from "@/hooks/use-me";
import { ApiError, api, errorText } from "@/lib/api";
import { useDialogParam } from "@/components/shell/global-dialogs";
import { useUrlParams } from "./knowledge-ui";
import { BundlesView } from "./product-bundles";
import { ProductEditDialog } from "./product-edit-dialog";
import { ProductsView } from "./product-library";
import { useLibrary } from "./product-library-ui";
import { productDetailKey, ProductSheet } from "./product-profile";
import { productsKey, unmappedKey } from "./qa-ui";
import { SkuBindings } from "./sku-bindings";

const IMPORT_EXAMPLE = "物料编码,产品名称,别名,规格,系列,类型\nA-01,经典款水杯,杯子;水杯\nB-01-S,基础款上衣,,颜色:黑色;尺码:S,基础款,主产品\nB-01-M,基础款上衣,,颜色:黑色;尺码:M\nC-01,杯刷,,,,配件";
type View = "main" | "bundles" | "accessory";

export function ProductsTab() {
  const can = useCan();
  const admin = can("products.manage");
  const qc = useQueryClient();
  const { params, update } = useUrlParams();
  const raw = params.get("ptab");
  const counts = useLibrary("main", raw === "bundles" || raw === "accessory" ? "" : (params.get("pq") ?? "").slice(0, 100)).data?.pages[0].counts;
  const bindings = admin && params.get("bindings") === "1";
  const setBindings = (on: boolean) => update({ bindings: on ? "1" : null }, "push");
  const openProfile = (id: string) => update({ product: id }, "push");
  const importDialog = useDialogParam("product-import");
  const [editing, setEditing] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/products/${id}`),
    onSuccess: () => {
      toast.success(`已删除产品「${deleting?.name}」`);
      setDeleting(null);
      qc.invalidateQueries({ queryKey: productsKey });
      qc.invalidateQueries({ queryKey: unmappedKey });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.problem.code === "product_in_use") {
        toast.error(e.problem.detail ?? "还有问答关联这个产品，先在问答里去掉它再删除。");
        return setDeleting(null);
      }
      toast.error(errorText(e));
    },
  });
  const sync = useMutation({
    mutationFn: () => api.post<ListingSyncResult>("/api/v1/products/listings/sync", {}),
    onSuccess: (r) => {
      toast.success(r.queuedShops > 0 ? `已排队重新拉取 ${r.queuedShops} 家店的商品，几分钟后刷新看对应结果` : "没有可同步的店铺", {
        description: r.queuedShops > 0 ? undefined : "只同步已连接、且授予了商品读取权限的店铺。",
      });
      setTimeout(() => qc.invalidateQueries({ queryKey: productsKey }), 30_000);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  // 没有配件的商户不出「配件」；地址里还带着它时回到主产品
  const view: View = raw === "bundles" || (raw === "accessory" && counts?.accessory !== 0) ? raw : "main";
  const edit = async (id: string) => {
    try {
      const d = await qc.fetchQuery({ queryKey: productDetailKey(id), queryFn: () => api.get<ProductDetail>(`/api/v1/products/${id}`) });
      setEditing(d.product);
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const actions = admin ? { edit, remove: setDeleting } : undefined;
  const importButton = admin && (
    <Button variant="outline" onClick={importDialog.openIt}>
      <FileUpIcon />
      导入产品
    </Button>
  );

  if (bindings) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <ViewSwitch bindings onChange={setBindings} />
        <SkuBindings />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {admin && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewSwitch bindings={false} onChange={setBindings} />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" aria-disabled={sync.isPending || undefined} onClick={() => !sync.isPending && sync.mutate()}>
              {sync.isPending ? <Spinner /> : <RefreshCwIcon />}
              同步平台商品
            </Button>
            <Button onClick={importDialog.openIt}>
              <FileUpIcon />
              导入产品
            </Button>
          </div>
        </div>
      )}
      {!admin && <Notice tone="info">产品和套装由管理员维护，点一个产品看它的资料、各店铺的商品和包含它的套装。{params.get("bindings") === "1" && "「卖家 SKU 关联」只对管理员开放。"}</Notice>}
      <Tabs value={view} onValueChange={(v) => update({ ptab: v === "main" ? null : v, pq: null }, "push")} className="gap-4">
        <TabsList className="scroll-x max-w-full justify-start overflow-x-auto [scrollbar-width:none]" data-hscroll="intended">
          <TabsTrigger value="main" className="flex-none px-2.5 tabular-nums">
            主产品 {counts?.main}
          </TabsTrigger>
          <TabsTrigger value="bundles" className="flex-none px-2.5 tabular-nums">
            套装 {counts?.bundles}
            {admin && Boolean(counts?.todo) && <span className="rounded-full bg-accent px-1.5 text-xs text-(--semantic-color-text-link)">{counts!.todo} 个要处理</span>}
          </TabsTrigger>
          {counts?.accessory !== 0 && (
            <TabsTrigger value="accessory" className="flex-none px-2.5 tabular-nums">
              配件 {counts?.accessory}
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="main">
          <ProductsView
            kind="main"
            onOpen={openProfile}
            actions={actions}
            empty={<EmptyState icon={PackageIcon} title="还没有产品" description={admin ? "从 ERP 或表格里复制「物料编码、产品名称」两列粘贴导入，平台商品会按卖家 SKU 自动对应。" : "请管理员在这里导入产品清单。"} action={importButton || undefined} />}
          />
        </TabsContent>
        <TabsContent value="bundles">
          <BundlesView admin={admin} />
        </TabsContent>
        <TabsContent value="accessory">
          <ProductsView kind="accessory" onOpen={openProfile} actions={actions} empty={<EmptyState icon={PackageIcon} title="还没有配件" description="在产品的「修改」里把类型改成配件，就会列在这里。" />} />
        </TabsContent>
      </Tabs>
      <ProductSheet onEdit={admin ? setEditing : undefined} />
      {admin && <ImportDialog open={importDialog.open} onClose={importDialog.close} />}
      {admin && <ProductEditDialog product={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`删除产品「${deleting?.name ?? ""}」？`}
        desc="它的全部规格和编码一起删掉，平台商品不再对应到它，AI 识别不出这个产品；还有问答关联它、或有存下的套装装着它时不能删除。"
        confirmText="删除"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

/** 管理员在「产品清单」和「卖家 SKU 关联」两个视图之间切换；当前视图写在地址的 bindings 参数里 */
function ViewSwitch({ bindings, onChange }: { bindings: boolean; onChange: (bindings: boolean) => void }) {
  const item = "px-3 data-[state=on]:bg-accent data-[state=on]:text-(--semantic-color-text-link)";
  return (
    <ToggleGroup type="single" variant="segment" size="sm" value={bindings ? "bindings" : "list"} aria-label="产品页签的视图" onValueChange={(v) => v && onChange(v === "bindings")} className="data-[state=on]:*:font-semibold">
      <ToggleGroupItem value="list" className={item}>
        产品清单
      </ToggleGroupItem>
      <ToggleGroupItem value="bindings" className={item}>
        卖家 SKU 关联
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** 导入：粘贴 CSV / TSV，提交后在弹窗里给出新增、更新、跳过与逐行错误；关掉才算完成 */
function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>导入产品</DialogTitle>
          <DialogDescription>从 ERP 或表格复制粘贴：每行「物料编码,产品名称」，后面可以再加别名、规格、系列、类型四列，逗号或制表符分隔都可以，首行表头会跳过。规格写成「颜色:黑色;尺码:XL」，名称相同的几行归成一款产品。按物料编码新增或更新，空着的列不改原有内容。</DialogDescription>
        </DialogHeader>
        {/* 粘贴内容与结果只在打开期间存在：关闭时不先清空，下次打开从空白开始 */}
        {open && <ImportBody onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ImportBody({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [result, setResult] = useState<ProductImportResult | null>(null);
  const rows = text.split("\n").filter((l) => l.trim()).length;
  const tooLong = text.length > PRODUCT_IMPORT_TEXT_MAX || rows > PRODUCT_IMPORT_ROWS_MAX + 1;
  const run = useMutation({
    mutationFn: () => api.post<ProductImportResult>("/api/v1/products/import", { text }),
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: productsKey });
      qc.invalidateQueries({ queryKey: unmappedKey });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <>
      {result ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            新增 <span className="font-semibold tabular-nums">{result.created}</span> 个，更新 <span className="font-semibold tabular-nums">{result.updated}</span> 个，跳过{" "}
            <span className="font-semibold tabular-nums">{result.skipped}</span> 行
            {result.errors.length > 0 && (
              <>
                ，<span className="font-semibold text-destructive tabular-nums">{result.errors.length}</span> 行有问题没有导入
              </>
            )}
            。
          </p>
          {result.errors.length > 0 && (
            <ol className="scroll-y max-h-60 overscroll-contain rounded-md border border-border text-sm">
              {result.errors.map((e) => (
                <li key={e.line} className="flex gap-3 border-b border-border px-3 py-1.5 last:border-0">
                  <span className="w-14 shrink-0 text-muted-foreground tabular-nums">第 {e.line} 行</span>
                  <span className="min-w-0 text-destructive [overflow-wrap:anywhere]">{e.message}</span>
                </li>
              ))}
            </ol>
          )}
          {result.created + result.updated > 0 && <p className="text-xs text-muted-foreground">已排队按卖家 SKU 重新对应平台商品，几分钟后「产品链接」列会更新。</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setResult(null)}>
              继续导入
            </Button>
            <Button type="button" onClick={onClose}>
              完成
            </Button>
          </DialogFooter>
        </div>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim() || tooLong || run.isPending) return;
            run.mutate();
          }}
        >
          <Field data-invalid={tooLong || undefined}>
            <div className="flex items-end justify-between gap-3">
              <FieldLabel htmlFor="product-import-text">粘贴内容</FieldLabel>
              <span className={tooLong ? "text-xs text-destructive tabular-nums" : "text-xs text-muted-foreground tabular-nums"}>{rows} 行</span>
            </div>
            <Textarea
              id="product-import-text"
              rows={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={IMPORT_EXAMPLE}
              spellCheck={false}
              className="scroll-y max-h-96 font-mono text-xs"
              aria-invalid={tooLong || undefined}
              aria-describedby={tooLong ? "product-import-error" : "product-import-hint"}
            />
            {tooLong ? (
              <FieldError id="product-import-error">
                一次最多导入 {PRODUCT_IMPORT_ROWS_MAX.toLocaleString("en-US")} 行、{PRODUCT_IMPORT_TEXT_MAX.toLocaleString("en-US")} 个字符，请分批导入。
              </FieldError>
            ) : (
              <FieldDescription id="product-import-hint">一次最多 {PRODUCT_IMPORT_ROWS_MAX.toLocaleString("en-US")} 行；物料编码要和平台商品「卖家 SKU」里填的一致，才能自动对应。</FieldDescription>
            )}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" aria-disabled={!text.trim() || tooLong || run.isPending || undefined}>
              {run.isPending && <Spinner />}
              导入
            </Button>
          </DialogFooter>
        </form>
      )}
    </>
  );
}
