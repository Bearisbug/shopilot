"use client";

// 二级类别的维护（FLOW-VOC、REQ-OPS-002，API-VOC-021）：管理员在一类问题的详情抽屉里就地增删二级。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ISSUE_SUBCATEGORY_LIMIT } from "@/contracts/issues";
import { api, errorText, newKey } from "@/lib/api";

/** 二级维护（管理员）：新增、删除；删除后其中会话段算「未细分」，不重新提取 */
export function SubcategoryEditor({ categoryId, items }: { categoryId: string; items: Array<{ id: string; name: string }> }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [key, setKey] = useState(newKey);
  const done = () => qc.invalidateQueries({ queryKey: ["voc"] });
  const add = useMutation({
    mutationFn: () => api.post(`/api/v1/issue-categories/${categoryId}/subcategories`, { name: name.trim() }, key),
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
    mutationFn: (id: string) => api.delete<{ movedSegments: number }>(`/api/v1/issue-subcategories/${id}`),
    onSuccess: (r) => {
      if (r.movedSegments) toast.success(`已删除，${r.movedSegments} 段改为未细分`);
      void done();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const full = items.length >= ISSUE_SUBCATEGORY_LIMIT;
  return (
    <section aria-label="维护二级" className="grid gap-2">
      <h4 className="text-[13px] leading-5 font-medium text-muted-foreground">维护二级（之后提取的会话按二级归，已提取的不改）</h4>
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {items.map((x) => (
            <li key={x.id} className="inline-flex items-center gap-0.5 rounded-sm bg-secondary py-0.5 ps-2 text-xs">
              {x.name}
              <Button variant="ghost" size="icon" className="size-6" aria-label={`删除二级「${x.name}」`} disabled={remove.isPending} onClick={() => remove.mutate(x.id)}>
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
          if (name.trim() && !add.isPending && !full) add.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={full ? `最多 ${ISSUE_SUBCATEGORY_LIMIT} 个二级` : "新二级名，如「连接与识别」"} aria-label="新二级名" maxLength={20} disabled={full} />
        <Button type="submit" variant="outline" disabled={!name.trim() || add.isPending || full}>
          <PlusIcon />
          添加
        </Button>
      </form>
    </section>
  );
}
