"use client";

// 修改产品（API-KB-022）：名称、别名、系列和类目，以及它是主产品还是配件；物料编码不能改。「产品清单」和「卖家 SKU 关联」共用。
// 这几项都挂在产品上，同一产品的各个规格共用；类目参与买家之声按类目比较，保存后一并刷新买家之声
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { productPatch, zProductAliases, type Product, type ProductKind, type ProductResult } from "@/contracts/products";
import { Notice } from "@/components/orders/order-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorText, api } from "@/lib/api";
import { parseTags } from "@/lib/qa-form";
import { productsKey } from "./qa-ui";

type Body = { name: string; aliases: string[]; series: string | null; category: string | null; kind: ProductKind; accessoryInBundle: boolean };
type Errors = Partial<Record<"name" | "aliases" | "series" | "category", string>>;

/**
 * focus 指定打开后先聚焦哪个字段：从「填写系列」进来时直接落在系列上。
 * suggestedFor 是从「卖家 SKU 关联」里还没采纳建议的那一行进来时的行名：写明改的只是这个产品，不会采纳建议
 */
export function ProductEditDialog({ product, focus, suggestedFor, onClose }: { product: Product | null; focus?: "series"; suggestedFor?: string; onClose: () => void }) {
  return (
    <Dialog open={Boolean(product)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{product ? `修改产品「${product.name}」` : "修改产品"}</DialogTitle>
          <DialogDescription>这里的改动对它的全部规格生效；物料编码不能修改，要加编码请用「导入产品」。</DialogDescription>
        </DialogHeader>
        {product && suggestedFor && (
          <Notice tone="info">
            <span className="[overflow-wrap:anywhere]">这是「{suggestedFor}」的建议产品，还没有关联。</span>这里只修改产品本身，不会采纳建议；各规格、各店铺共用同一个系列。
          </Notice>
        )}
        {product && <EditForm key={product.id} product={product} focus={focus} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditForm({ product, focus, onClose }: { product: Product; focus?: "series"; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(product.name);
  const [aliases, setAliases] = useState(product.aliases.join("，"));
  const [series, setSeries] = useState(product.series ?? "");
  const [category, setCategory] = useState(product.category ?? "");
  const [kind, setKind] = useState<ProductKind>(product.kind);
  const [accessoryInBundle, setAccessoryInBundle] = useState(product.accessoryInBundle);
  const [errors, setErrors] = useState<Errors>({});
  const save = useMutation({
    mutationFn: (body: Body) => api.patch<ProductResult>(`/api/v1/products/${product.id}`, body),
    onSuccess: (r) => {
      toast.success(`已保存「${r.product.name}」`);
      qc.invalidateQueries({ queryKey: productsKey });
      // 买家之声的查询键都以 voc 开头；类目变了，按类目的统计要重新取
      qc.invalidateQueries({ queryKey: ["voc"] });
      onClose();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const submit = () => {
    if (save.isPending) return;
    // 清空的系列、类目明确传空，服务端据此清除
    const body: Body = { name: name.trim(), aliases: parseTags(aliases), series: series.trim() || null, category: category.trim() || null, kind, accessoryInBundle: kind === "main" && accessoryInBundle };
    const r = productPatch.safeParse(body);
    const a = zProductAliases.safeParse(body.aliases);
    const issue = (key: keyof Errors) => (r.success ? undefined : r.error.issues.find((i) => i.path[0] === key)?.message);
    const next: Errors = { name: issue("name"), aliases: a.success ? undefined : a.error.issues[0]?.message, series: issue("series"), category: issue("category") };
    setErrors(next);
    const first = (["name", "aliases", "series", "category"] as const).find((k) => next[k]);
    if (first) return document.getElementById(`product-${first}`)?.focus();
    save.mutate(body);
  };
  const described = (key: keyof Errors, hint?: boolean) => (errors[key] ? `product-${key}-error` : hint ? `product-${key}-hint` : undefined);
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.name) || undefined}>
          <FieldLabel htmlFor="product-name">官方产品名称</FieldLabel>
          <Input id="product-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name) || undefined} aria-describedby={described("name")} />
          {errors.name && <FieldError id="product-name-error">{errors.name}</FieldError>}
        </Field>
        <Field data-invalid={Boolean(errors.aliases) || undefined}>
          <FieldLabel htmlFor="product-aliases">别名（选填）</FieldLabel>
          <Input id="product-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="用逗号分隔，例如 简称，英文名" aria-invalid={Boolean(errors.aliases) || undefined} aria-describedby={described("aliases", true)} />
          {errors.aliases ? (
            <FieldError id="product-aliases-error">{errors.aliases}</FieldError>
          ) : (
            <FieldDescription id="product-aliases-hint">买家常用的叫法，AI 在消息里看到别名也能认出产品。</FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.series) || undefined}>
          <FieldLabel htmlFor="product-series">产品系列（选填）</FieldLabel>
          <Input
            id="product-series"
            value={series}
            onChange={(e) => setSeries(e.target.value)}
            placeholder="例如 经典款"
            autoFocus={focus === "series"}
            aria-invalid={Boolean(errors.series) || undefined}
            aria-describedby={described("series", true)}
          />
          {errors.series ? (
            <FieldError id="product-series-error">{errors.series}</FieldError>
          ) : (
            <FieldDescription id="product-series-hint">产品库和买家之声的产品筛选按系列分组。</FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.category) || undefined}>
          <FieldLabel htmlFor="product-category">类目（选填）</FieldLabel>
          <Input id="product-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="例如 手机配件" aria-invalid={Boolean(errors.category) || undefined} aria-describedby={described("category", true)} />
          {errors.category ? (
            <FieldError id="product-category-error">{errors.category}</FieldError>
          ) : (
            <FieldDescription id="product-category-hint">产品属于哪一类，买家之声按类目比较使用场景；没填类目的产品单独统计。</FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel id="product-kind">类型</FieldLabel>
          <ToggleGroup type="single" variant="segment" size="sm" value={kind} onValueChange={(v) => v && setKind(v as ProductKind)} aria-labelledby="product-kind">
            <ToggleGroupItem value="main" className="px-3 pointer-coarse:min-h-11">
              主产品
            </ToggleGroupItem>
            <ToggleGroupItem value="accessory" className="px-3 pointer-coarse:min-h-11">
              配件
            </ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>买家之声把套装订单算到里面的主产品上，不算到配件上。</FieldDescription>
        </Field>
        {kind === "main" && (
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <Switch className="mt-0.5" checked={accessoryInBundle} onCheckedChange={setAccessoryInBundle} />
            <span>
              和别的主产品装在一起时算配件
              <span className="block text-xs text-muted-foreground">单独卖时仍算主产品。只影响自动识别的套装，确认过的不变。</span>
            </span>
          </label>
        )}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" aria-disabled={save.isPending || undefined}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 产品还没填系列：一行灰字「填写系列」，点开修改产品并落在系列上。label 写明改的是哪个产品；不画框，一列里连着几行未填时不排成一摞虚线框 */
export function FillSeries({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="focus-ring rounded-sm text-muted-foreground underline-offset-4 hover:text-(--semantic-color-text-link) hover:underline max-md:py-2" onClick={onClick} aria-label={`未填，${label}`}>
      填写系列
    </button>
  );
}
