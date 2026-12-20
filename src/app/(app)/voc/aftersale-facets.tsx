"use client";

// 售后页签里靠 AI 抽取的两块（PAGE-VOC，FLOW-VOC、REQ-OPS-002，API-VOC-020）：
// 客户诉求（买家想要什么，和问题类型分开打标），以及点一级类别打开的二级抽屉（二级逐项本期对前 4 周平均，管理员在这里维护二级，API-VOC-021）。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HandHelpingIcon, PlusIcon, QuoteIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { TruncateText } from "@/components/common/truncate";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ISSUE_SUBCATEGORY_LIMIT } from "@/contracts/issues";
import type { VocQuery } from "@/contracts/voc";
import { VOC_FACET_BASELINE_WEEKS, type VocAppealRow, type VocSubRow } from "@/contracts/voc-facets";
import { api, errorText, newKey } from "@/lib/api";
import { num } from "../dashboard/dashboard-lib";
import { perWeek, useVocFacets } from "./facets-lib";
import { CompareBar } from "./market-scenes";
import { PanelHead, PanelSkeleton, VocPanel } from "./voc-parts";
import type { VocNames } from "./voc-lib";

const BASE = `前 ${VOC_FACET_BASELINE_WEEKS} 周平均`;

/** 本期平均每周对前几周平均每周的条：长度按最大的一项归一，竖线是前几周平均 */
function AvgBar({ value, base, max }: { value: number; base: number; max: number }) {
  const m = Math.max(max, 0.0001);
  return <CompareBar value={Math.min(1, value / m)} base={Math.min(1, base / m)} />;
}

export function AppealsPanel({ query }: { query: VocQuery }) {
  const q = useVocFacets(query);
  if (q.isError && !q.data)
    return (
      <VocPanel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </VocPanel>
    );
  if (!q.data) return <PanelSkeleton rows={4} />;
  const f = q.data;
  const rows: VocAppealRow[] = f.appeals.filter((a) => a.now > 0 || a.base > 0);
  const max = Math.max(0, ...rows.flatMap((a) => [a.avg, a.base]));
  return (
    <VocPanel>
      <PanelHead
        icon={HandHelpingIcon}
        title="客户诉求"
        description={`买家想要店铺做什么，每段一个；${f.weeks > 1 ? "平均每周" : "本周"}对${BASE}（段），竖线是前几周平均。${f.legacy > 0 ? `本期 ${num(f.legacy)} 段是旧版提取，没有诉求，不计入。` : ""}`}
        hint="诉求如退款、换货、补发配件、查进度、指导使用。诉求和问题类别分开打标：类别是「问的哪类事」，诉求是「买家想要什么」。"
      />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间还没有打过诉求的会话段。</p>
      ) : (
        <ul className="grid gap-2.5">
          {rows.map((a) => (
            <li key={a.code} className="grid grid-cols-[6rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm">
              <TruncateText text={a.name} />
              <AvgBar value={a.avg} base={a.base} max={max} />
              <span className="text-right tabular-nums">
                {perWeek(Number(a.avg.toFixed(1)))}
                <span className="text-xs text-muted-foreground"> / {perWeek(Number(a.base.toFixed(1)))}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </VocPanel>
  );
}

/** 点一级类别打开：二级逐项本期对前几周平均；没设二级时说明会显示「X（未细分）」；底部去看这类原文 */
export function SubcategorySheet({ query, categoryId, names, onClose, onEvidence }: { query: VocQuery; categoryId: string | null; names: VocNames; onClose: () => void; onEvidence: (categoryId: string) => void }) {
  return (
    <Sheet open={categoryId !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-lg">{categoryId && <SubcategoryBody query={query} categoryId={categoryId} names={names} onEvidence={onEvidence} />}</SheetContent>
    </Sheet>
  );
}

function SubcategoryBody({ query, categoryId, names, onEvidence }: { query: VocQuery; categoryId: string; names: VocNames; onEvidence: (categoryId: string) => void }) {
  const q = useVocFacets(query);
  const name = names.category(categoryId);
  const f = q.data;
  const b = f?.subcategories.find((x) => x.categoryId === categoryId);
  const defined = f?.catalog.subcategories.filter((s) => s.categoryId === categoryId) ?? [];
  const weekly = (f?.weeks ?? 1) > 1;
  return (
    <>
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle>{name}</SheetTitle>
        <SheetDescription>{f ? `本期 ${num(b?.now ?? 0)} 段，按二级拆开；${weekly ? "平均每周" : "本周"}对${BASE}。` : "正在读取二级拆分"}</SheetDescription>
      </SheetHeader>
      <div className="scroll-y grid flex-1 content-start gap-4 p-4">
        {q.isError && !f ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !f ? (
          <LoadingRows rows={4} />
        ) : (
          <>
            {defined.length === 0 ? (
              <p className="text-sm text-muted-foreground">这个商户还没给「{name}」设二级，统计里显示为「{name}（未细分）」。{f.canManage ? "可以在下面加二级，之后提取的会话会按二级归。" : "二级由管理员维护。"}</p>
            ) : (
              <p className="text-sm text-muted-foreground">二级由商户自己维护。归不进任何二级的、二级设好之前提取的，算「未细分」。</p>
            )}
            {b && b.rows.length > 0 && <SubTable rows={b.rows} weekly={weekly} />}
            {f.canManage && <SubcategoryEditor categoryId={categoryId} items={defined} />}
            <div>
              <Button size="sm" variant="outline" onClick={() => onEvidence(categoryId)}>
                <QuoteIcon aria-hidden />
                看这类的原文
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

export function SubTable({ rows, weekly }: { rows: VocSubRow[]; weekly: boolean }) {
  const max = Math.max(0, ...rows.flatMap((r) => [r.avg, r.base]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-0">二级</TableHead>
          <TableHead className="w-1/3">
            <span className="sr-only">{weekly ? "平均每周" : "本周"}段数条，竖线是前几周平均</span>
          </TableHead>
          <TableHead numeric>{weekly ? "平均每周" : "本周"}</TableHead>
          <TableHead numeric className="pr-0">{BASE}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.subcategoryId ?? "none"}>
            <TableCell className="pl-0 whitespace-normal">{r.name}</TableCell>
            <TableCell>
              <AvgBar value={r.avg} base={r.base} max={max} />
            </TableCell>
            <TableCell numeric>{weekly ? r.avg.toFixed(1) : num(r.now)}</TableCell>
            <TableCell numeric className="pr-0 text-muted-foreground">{r.base.toFixed(1)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** 二级维护（管理员）：新增、删除；删除后其中会话段算「未细分」，不重新提取 */
function SubcategoryEditor({ categoryId, items }: { categoryId: string; items: Array<{ id: string; name: string }> }) {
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
    <section aria-label="维护二级" className="grid gap-2 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">维护二级</h3>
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
