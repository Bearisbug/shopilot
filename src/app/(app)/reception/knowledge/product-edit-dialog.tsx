"use client";

// 修改产品（API-KB-022）：名称、别名、系列和类目；物料编码不能改。「产品清单」和「卖家 SKU 关联」共用。
// 系列和类目挂在产品上，同一产品的各个颜色共用；类目参与买家之声按类目比较，保存后一并刷新买家之声
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { productPatch, zProductAliases, type Product, type ProductResult } from "@/contracts/products";
import { Notice } from "@/components/orders/order-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { errorText, api } from "@/lib/api";
import { parseTags } from "@/lib/qa-form";
import { productsKey } from "./qa-ui";

type Body = { name: string; aliases: string[]; series: string | null; category: string | null };
type Errors = Partial<Record<keyof Body, string>>;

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
          <DialogDescription>物料编码 {product?.code} 不能修改；要换编码请删除后重新导入。</DialogDescription>
        </DialogHeader>
        {product && suggestedFor && (
          <Notice tone="info">
            <span className="[overflow-wrap:anywhere]">这是「{suggestedFor}」的建议产品，还没有关联。</span>这里只修改产品本身，不会采纳建议；各颜色、各店铺共用同一个系列。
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
    const body: Body = { name: name.trim(), aliases: parseTags(aliases), series: series.trim() || null, category: category.trim() || null };
    const r = productPatch.safeParse(body);
    const a = zProductAliases.safeParse(body.aliases);
    const issue = (key: keyof Body) => (r.success ? undefined : r.error.issues.find((i) => i.path[0] === key)?.message);
    const next: Errors = { name: issue("name"), aliases: a.success ? undefined : a.error.issues[0]?.message, series: issue("series"), category: issue("category") };
    setErrors(next);
    const first = (["name", "aliases", "series", "category"] as const).find((k) => next[k]);
    if (first) return document.getElementById(`product-${first}`)?.focus();
    save.mutate(body);
  };
  const described = (key: keyof Body, hint?: boolean) => (errors[key] ? `product-${key}-error` : hint ? `product-${key}-hint` : undefined);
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
          <Input id="product-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="用逗号分隔，例如 Tail2，泰尔2" aria-invalid={Boolean(errors.aliases) || undefined} aria-describedby={described("aliases", true)} />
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
            placeholder="例如 MEET"
            autoFocus={focus === "series"}
            aria-invalid={Boolean(errors.series) || undefined}
            aria-describedby={described("series", true)}
          />
          {errors.series ? (
            <FieldError id="product-series-error">{errors.series}</FieldError>
          ) : (
            <FieldDescription id="product-series-hint">同一款产品的各个颜色共用系列，颜色在「卖家 SKU 关联」里按店铺填写。</FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.category) || undefined}>
          <FieldLabel htmlFor="product-category">类目（选填）</FieldLabel>
          <Input id="product-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="例如 网络摄像头" aria-invalid={Boolean(errors.category) || undefined} aria-describedby={described("category", true)} />
          {errors.category ? (
            <FieldError id="product-category-error">{errors.category}</FieldError>
          ) : (
            <FieldDescription id="product-category-hint">产品属于哪一类，买家之声按类目比较使用场景；没填类目的产品单独统计。</FieldDescription>
          )}
        </Field>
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

/** 产品还没填系列：一个待填的空位，点开修改产品并落在系列上。label 写明改的是哪个产品；上下各收 4px，和同排文字等高 */
export function FillSeries({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="xs" className="-my-1 border-dashed font-normal text-muted-foreground" onClick={onClick} aria-label={`未填，${label}`}>
      未填
      <PencilIcon aria-hidden />
    </Button>
  );
}
