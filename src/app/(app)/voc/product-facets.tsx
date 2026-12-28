"use client";

// 功能清单维护（API-VOC-022）：管理员按产品类目增删 AI 认功能用的清单；产品页「每个功能口碑怎样」和「规则与推送」面板的「分类与清单」都从这里打开。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { VocFacets } from "@/contracts/voc-facets";
import { api, errorText, newKey } from "@/lib/api";

/** 功能清单维护（管理员）：按产品类目列功能，可新增、删除；改了以后新提取的段按新清单认 */
export function FeatureCatalogDialog({ f, open, onOpenChange }: { f: VocFacets; open: boolean; onOpenChange: (open: boolean) => void }) {
  const cats = [...new Set([...f.catalog.productCategories, ...f.catalog.features.map((x) => x.category)])];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>功能清单</DialogTitle>
          <DialogDescription>按产品类目列出 AI 认功能用的清单。改动只影响之后提取的会话；已提取的段里提到被删功能的，算「清单外」。某个类目删空后会按预置重新放回。</DialogDescription>
        </DialogHeader>
        {cats.length === 0 ? (
          <p className="text-sm text-muted-foreground">产品清单里还没有填类目。先在知识库的产品页给产品填上类目，这里才会按类目列功能。</p>
        ) : (
          <div className="grid gap-5">
            {cats.map((cat) => (
              <CategoryFeatures key={cat} category={cat} items={f.catalog.features.filter((x) => x.category === cat)} />
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CategoryFeatures({ category, items }: { category: string; items: Array<{ id: string; name: string }> }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [key, setKey] = useState(newKey);
  const done = () => qc.invalidateQueries({ queryKey: ["voc", "facets"] });
  const add = useMutation({
    mutationFn: () => api.post("/api/v1/feature-catalog", { category, name: name.trim() }, key),
    onSuccess: () => {
      setName("");
      setKey(newKey());
      void done();
    },
    onError: (e) => {
      setKey(newKey());
      toast.error(errorText(e));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/feature-catalog/${id}`),
    onSuccess: () => void done(),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <section aria-label={category} className="grid gap-2">
      <h3 className="text-sm font-semibold">{category}</h3>
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {items.map((x) => (
            <li key={x.id} className="inline-flex items-center gap-0.5 rounded-sm bg-secondary py-0.5 ps-2 text-xs">
              {x.name}
              <Button variant="ghost" size="icon" className="size-6" aria-label={`删除「${x.name}」`} disabled={remove.isPending} onClick={() => remove.mutate(x.id)}>
                <Trash2Icon className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !add.isPending) add.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="新功能名，如「自动追踪」" aria-label={`给「${category}」加功能`} maxLength={20} />
        <Button type="submit" variant="outline" disabled={!name.trim() || add.isPending}>
          <PlusIcon />
          添加
        </Button>
      </form>
    </section>
  );
}
