"use client";

// 新建问答、经验卡保存前查重（API-KB-068，REQ-KB-023）：列出最像的几条，可以改原有的，也可以照样新建。查不成不挡保存
import { useMutation } from "@tanstack/react-query";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";
import type { KbSimilar, KbSimilarBody, KbSimilarItem } from "@/contracts/kb-check";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { useUrlParams } from "../knowledge-ui";

const STATE: Partial<Record<KbSimilarItem["status"], string>> = { pending: "候选，还没审核", learning: "学习任务拟的新卡，还没审核" };

/** 先查，没有相近的直接 save；有就先让人选 */
export function useSimilarGate<V>(save: (v: V) => void) {
  const [found, setFound] = useState<{ items: KbSimilarItem[]; values: V } | null>(null);
  const check = useMutation({
    mutationFn: ({ body }: { body: KbSimilarBody; values: V }) => api.post<KbSimilar>("/api/v1/knowledge/check/similar", body, undefined, 10_000),
    onSuccess: (r, { values }) => (r.items.length ? setFound({ items: r.items, values }) : save(values)),
    onError: (_e, { values }) => save(values),
  });
  return { pending: check.isPending, run: (body: KbSimilarBody, values: V) => !check.isPending && check.mutate({ body, values }), found, close: () => setFound(null), proceed: () => (setFound(null), found && save(found.values)) };
}

export function SimilarDialog<V>({ gate, onPick }: { gate: ReturnType<typeof useSimilarGate<V>>; onPick: (item: KbSimilarItem, values: V) => void }) {
  const { update } = useUrlParams();
  const [last, setLast] = useState(gate.found);
  if (gate.found && gate.found !== last) setLast(gate.found);
  const kind = last?.items[0]?.kind;
  const unit = kind === "card" ? "张" : "条";
  const pick = (x: KbSimilarItem) => {
    gate.close();
    onPick(x, last!.values);
    if (x.status === "learning") update({ tab: "review", lane: null, task: x.id, dialog: null, card: null }, "push");
    else update(x.kind === "qa" ? { dialog: "qa", qa: x.id } : { dialog: "card", card: x.id });
  };
  return (
    <Dialog open={!!gate.found} onOpenChange={(o) => !o && gate.close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>已经有很像的{kind === "card" ? "经验卡" : "问答"}</DialogTitle>
          <DialogDescription>说的是同一件事就改原有的，免得以后两{unit}说法不一样。产品或情况不同，照样新建。</DialogDescription>
        </DialogHeader>
        <ul className="border-t border-line">
          {last?.items.map((x) => (
            <li key={x.id} className="grid gap-1.5 border-b border-line py-3 text-sm last:border-0">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{x.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">相似度 {Math.round(x.similarity * 100)}%</span>
                {STATE[x.status] && <Badge tone="warning">{STATE[x.status]}</Badge>}
              </p>
              <p className="line-clamp-3 text-muted-foreground [overflow-wrap:anywhere]">{x.detail}</p>
              <Button type="button" variant="outline" size="sm" className="w-fit pointer-coarse:h-11" onClick={() => pick(x)}>
                {x.status === "learning" ? "去审这一张" : x.status === "pending" ? "去审这一条" : `改这${unit}`}
                <ArrowRightIcon />
              </Button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={gate.close}>
            再改改
          </Button>
          <Button type="button" onClick={gate.proceed}>
            不一样，照样新建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 转去改原有的那条时，把刚写的内容摆在表单上面，免得白写 */
export function CarriedText({ lines }: { lines: string[] }) {
  return (
    <details open className="rounded-md bg-muted px-3 py-2 text-sm">
      <summary className="focus-ring cursor-pointer rounded-sm font-medium">你刚写的内容，可以抄进下面</summary>
      <p className="mt-1 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{lines.filter(Boolean).join("\n")}</p>
    </details>
  );
}
