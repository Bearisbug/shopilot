"use client";

// 标不符合（FLOW-VOC、REQ-OPS-002）：改问题类别、二级、产品（含未识别产品），或标「不是买家的问题」从统计里剔除。
// 和 AI 原标签相同的项服务端不记，全部相同等于撤销；保存后 invalidate ["voc"]，统计、原文列表、专题一起按改后标签重算。
// 保存后的提示写清从哪一格减 1 段、挪到哪一格，改了类别、二级或剔除时说明 AI 之后打标会参考；提示上的「撤销」把这一段改回保存前的标签
//（原来没有纠错就删掉纠错，原来有就按原来的标签再存一次）。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { IssueCategoryList } from "@/contracts/issues";
import { VOC_NO_PRODUCT, type VocCorrectionBody, type VocOverview, type VocSegmentItem } from "@/contracts/voc";
import { api, errorText, newKey } from "@/lib/api";
import { NO_PRODUCT_LABEL, type VocNames } from "./voc-lib";

/** 二级选「未细分」时的取值 */
const NO_SUB = "none";

export function CorrectionDialog({ seg, d, names, open, onOpenChange }: { seg: VocSegmentItem; d: VocOverview; names: VocNames; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>这段哪里不对</DialogTitle>
          <DialogDescription>
            AI 原来标的是「{names.category(seg.auto.categoryId)} · {names.product(seg.auto.productId)}」。改对以后，这一段从原来那一格挪到新的一格；不是买家的问题就从统计里剔除。
          </DialogDescription>
        </DialogHeader>
        {open && <CorrectionForm seg={seg} d={d} names={names} close={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

// 对话框每次打开重新取当前标签作初值
function CorrectionForm({ seg, d, names, close }: { seg: VocSegmentItem; d: VocOverview; names: VocNames; close: () => void }) {
  const qc = useQueryClient();
  const [categoryId, setCategoryIdRaw] = useState(seg.categoryId);
  const [subcategoryId, setSubcategoryId] = useState(seg.subcategoryId ?? NO_SUB);
  // 二级挂在一级下：换了一级就回到「未细分」
  const setCategoryId = (id: string) => {
    setCategoryIdRaw(id);
    if (id !== categoryId) setSubcategoryId(NO_SUB);
  };
  const cats = useQuery({ queryKey: ["voc", "issue-categories"], queryFn: () => api.get<IssueCategoryList>("/api/v1/issue-categories") });
  const subs = cats.data?.items.find((c) => c.id === categoryId)?.subcategories ?? [];
  const [productId, setProductId] = useState(seg.productId ?? VOC_NO_PRODUCT);
  const [notBuyer, setNotBuyer] = useState(seg.correction?.notBuyer ?? false);
  const [key, setKey] = useState(newKey);
  const unchanged = categoryId === seg.categoryId && subcategoryId === (seg.subcategoryId ?? NO_SUB) && productId === (seg.productId ?? VOC_NO_PRODUCT) && notBuyer === (seg.correction?.notBuyer ?? false);
  const known = d.filters.categories.some((c) => c.id === categoryId);

  const subName = (id: string | null | undefined) => (id ? cats.data?.items.flatMap((c) => c.subcategories).find((x) => x.id === id)?.name : undefined);
  const cell = (x: Pick<VocSegmentItem, "categoryId" | "subcategoryId" | "productId">) => [names.category(x.categoryId), subName(x.subcategoryId), names.product(x.productId)].filter(Boolean).join(" · ");
  const url = `/api/v1/voc/segments/${seg.segmentId}/correction`;
  const before = cell(seg);
  const wasOut = seg.correction?.notBuyer ?? false;
  // 撤销：改回保存前的标签
  const undo = async () => {
    try {
      if (seg.correction) await api.put<VocSegmentItem>(url, { categoryId: seg.categoryId, ...(seg.subcategoryId ? { subcategoryId: seg.subcategoryId } : {}), productId: seg.productId, notBuyer: wasOut }, newKey());
      else await api.delete<VocSegmentItem>(url);
      toast.success("已撤销", { description: wasOut ? "这一段仍不计入统计。" : `这一段回到「${before}」，统计已重算。` });
      qc.invalidateQueries({ queryKey: ["voc"] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const save = useMutation({
    mutationFn: (body: VocCorrectionBody) => api.put<VocSegmentItem>(url, body, key),
    onSuccess: (r) => {
      const after = cell(r);
      const moved = r.correction?.notBuyer ? (wasOut ? "这一段仍不计入统计。" : `「${before}」减 1 段，这一段不再计入统计。`) : wasOut ? `这一段回到统计，算在「${after}」。` : `「${before}」减 1 段，挪到「${after}」。`;
      const learns = r.correction && (r.correction.notBuyer || r.categoryId !== r.auto.categoryId || (r.subcategoryId ?? null) !== (r.auto.subcategoryId ?? null));
      toast.success(r.correction ? "已保存纠错" : "和 AI 原标签一样，已撤销纠错", {
        description: `${moved}统计已重算${learns ? "；AI 之后给会话打标会参考这条纠正" : ""}。`,
        action: { label: "撤销", onClick: () => void undo() },
        // 留够时间读完再决定要不要撤销
        duration: 10_000,
      });
      qc.invalidateQueries({ queryKey: ["voc"] });
      close();
    },
    onError: (e) => {
      setKey(newKey());
      toast.error(errorText(e));
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (unchanged || save.isPending) return;
    save.mutate({ categoryId, ...(subcategoryId === NO_SUB ? {} : { subcategoryId }), productId: productId === VOC_NO_PRODUCT ? null : productId, notBuyer });
  };

  return (
    <>
      <form id="voc-correction" noValidate onSubmit={submit}>
        <FieldGroup className="gap-5">
          <Field>
            <FieldLabel htmlFor="voc-correction-category">问题类别</FieldLabel>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="voc-correction-category" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {d.filters.categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {c.id === seg.auto.categoryId ? "（AI 原标签）" : ""}
                  </SelectItem>
                ))}
                {!known && <SelectItem value={categoryId}>{names.category(categoryId)}</SelectItem>}
              </SelectContent>
            </Select>
          </Field>
          {subs.length > 0 && (
            <Field>
              <FieldLabel htmlFor="voc-correction-subcategory">二级</FieldLabel>
              <Select value={subcategoryId} onValueChange={setSubcategoryId}>
                <SelectTrigger id="voc-correction-subcategory" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* 原来有二级、一级没换时只能改成别的二级（「二级错了」），不能改回未细分 */}
                  {(categoryId !== seg.categoryId || !seg.subcategoryId) && <SelectItem value={NO_SUB}>未细分</SelectItem>}
                  {subs.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.name}
                      {x.id === seg.auto.subcategoryId ? "（AI 原标签）" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="voc-correction-product">产品</FieldLabel>
            <Select value={productId} onValueChange={setProductId}>
              <SelectTrigger id="voc-correction-product" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {d.filters.products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                    {p.id === seg.auto.productId ? "（自动认出的）" : ""}
                  </SelectItem>
                ))}
                <SelectItem value={VOC_NO_PRODUCT}>
                  {NO_PRODUCT_LABEL}
                  {seg.auto.productId === null ? "（自动认出的）" : ""}
                </SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>认不出是哪个产品时选「{NO_PRODUCT_LABEL}」。</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Checkbox id="voc-correction-not-buyer" checked={notBuyer} onCheckedChange={(v) => setNotBuyer(v === true)} className="mt-0.5" />
            <FieldContent>
              <FieldLabel htmlFor="voc-correction-not-buyer" className="font-normal">
                不是买家的问题（从统计里剔除）
              </FieldLabel>
              <FieldDescription>广告、发错人、测试消息这类。剔除后原文仍留在原来那一格，标「已剔除」，可以撤销。</FieldDescription>
            </FieldContent>
          </Field>
        </FieldGroup>
      </form>
      <DialogFooter className="items-center">
        {unchanged && <p className="mr-auto text-xs text-muted-foreground">还没有改动任何一项</p>}
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" form="voc-correction" aria-disabled={unchanged || save.isPending || undefined}>
          {save.isPending && <Spinner />}
          保存纠错
        </Button>
      </DialogFooter>
    </>
  );
}
