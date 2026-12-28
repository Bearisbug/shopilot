"use client";

// 市场、产品、售后三页共用的小件（PAGE-VOC）：页首（给谁看、回答哪几个问题）、三条结论、一块内容的外框、转成跟进、滚到地址里写的那一块。
import { useIsFetching } from "@tanstack/react-query";
import { ArrowRightIcon, CheckIcon, ListPlusIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { HintIcon } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { VocBlock, VocFinding, VocItemRef, VocPageData, VocTone } from "@/contracts/voc-pages";
import { VOC_ITEM_STATUS_LABEL } from "@/contracts/voc-v2";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { LensEmpty, WidenAction } from "./lens-parts";
import type { VocCtx } from "./voc-ctx";
import { useCreateItem } from "./voc-data";
import { TablePanel, VocPanel } from "./voc-parts";
import { dateText } from "./voc-range";

export const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ block: "start" });

/** 地址里写了 at 时滚到那一块：上面几块各自取数，等都取完、位置定了再滚，滚完去掉 at，下次点同一处还会滚 */
export function useScrollToBlock({ params }: VocCtx) {
  const loading = useIsFetching({ queryKey: ["voc"] }) > 0;
  const { at } = params;
  useEffect(() => {
    if (!at || loading) return;
    const frame = requestAnimationFrame(() => {
      if (!document.getElementById(at)) return;
      jump(at);
      params.clearAt();
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, loading]);
}

const TONE: Record<VocTone | "neutral", string> = {
  good: "bg-(--semantic-color-feedback-success-soft) text-(--console-text-success)",
  warn: "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)",
  bad: "",
  neutral: "",
};
export function ToneTag({ tone = "neutral", className, children }: { tone?: VocTone | "neutral"; className?: string; children: React.ReactNode }) {
  return <Badge variant={tone === "bad" ? "destructive" : tone === "neutral" ? "secondary" : undefined} className={cn(TONE[tone], className)}>{children}</Badge>;
}

/** 上一段在哪几天；数据不全时写明不比 */
export const prevText = (p: VocPageData["period"]) => (p.comparable ? `上一段是 ${dateText({ from: p.prevFrom, to: p.prevTo })}` : "上一段的数据不全，先不比");

/** 页首：给哪个团队、这页回答哪几个问题，点问题滚到对应的块 */
export function PageIntro({ title, team, facts, note, asks, children }: { title: string; team: string; facts: React.ReactNode; note: string; asks: Array<{ q: string; at: VocBlock }>; children?: React.ReactNode }) {
  return (
    <header className="grid gap-3">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold">{title}</h2>
          <ToneTag>{team}</ToneTag>
        </div>
        <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">{facts}</p>
      </div>
      <nav aria-label="这一页回答的问题" className="flex flex-wrap gap-2">
        {asks.map((a) => (
          <Button key={a.at} size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => jump(a.at)}>
            {a.q}
          </Button>
        ))}
        {children}
      </nav>
      <p className="type-note max-w-[84ch] text-pretty">{note}</p>
    </header>
  );
}

/** 转成跟进；已有没关闭的事项时显示它现在到哪一步，点开去看 */
export function FollowButton({ itemKey, item, name, ctx, className }: { itemKey: string; item: VocItemRef | null; name: string; ctx: VocCtx; className?: string }) {
  const create = useCreateItem();
  const open = (id: string) => ctx.params.openItem(id, undefined, true);
  if (item)
    return (
      <Button size="sm" variant="ghost" className={cn("pointer-coarse:min-h-11", className)} aria-label={`「${name}」在跟进里，${VOC_ITEM_STATUS_LABEL[item.status]}`} onClick={() => open(item.id)}>
        <CheckIcon aria-hidden />
        跟进中：{VOC_ITEM_STATUS_LABEL[item.status]}
      </Button>
    );
  return (
    <Button
      size="sm"
      variant="ghost"
      className={cn("pointer-coarse:min-h-11", className)}
      aria-label={`把「${name}」转成跟进`}
      disabled={create.isPending}
      onClick={() =>
        create.mutate(
          { key: itemKey },
          {
            onSuccess: (it) => toast.success("已转成跟进，等人认领", { description: it.title, action: { label: "去看", onClick: () => open(it.id) } }),
            onError: (e) => toast.error(errorText(e)),
          },
        )
      }
    >
      {create.isPending ? <Spinner /> : <ListPlusIcon aria-hidden />}
      转成跟进
    </Button>
  );
}

/** 一条结论：标签、标题、依据、建议、两个动作。本周页的三张卡和各页最上面的三条同一副样子 */
export function FindingCard({ f, label, go, goLabel, ctx }: { f: VocFinding; label?: string; go: () => void; goLabel: string; ctx: VocCtx }) {
  return (
    <VocPanel as="div" className="flex flex-col gap-3">
      <p className="flex items-center gap-2 text-sm font-medium text-(--semantic-color-text-secondary)">
        {label}
        <ToneTag tone={f.tone}>{f.tag}</ToneTag>
      </p>
      <h3 className="text-base leading-snug font-semibold text-balance [overflow-wrap:anywhere]">{f.title}</h3>
      <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums [overflow-wrap:anywhere]">{f.proof}</p>
      <p className="text-sm text-pretty">
        <span className="font-medium">建议：</span>
        {f.act}
      </p>
      <div className="mt-auto flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" aria-label={`${goLabel}：${f.title}`} onClick={go}>
          {goLabel}
          <ArrowRightIcon aria-hidden />
        </Button>
        <FollowButton itemKey={f.key} item={f.item} name={f.title} ctx={ctx} />
      </div>
    </VocPanel>
  );
}

/** 页面最上面的结论，最多三条；样本不够时一条都没有，直接说明 */
export function Findings({ page, ctx }: { page: VocPageData; ctx: VocCtx }) {
  const { params } = ctx;
  if (page.segments === 0) return <LensEmpty action={<WidenAction params={params} />}>这段时间没有已提取问题的会话</LensEmpty>;
  if (page.findings.length === 0)
    return <LensEmpty action={<WidenAction params={params} />}>这段时间的 {num(page.segments)} 段会话还不够下结论，下面是已有的数字</LensEmpty>;
  return (
    <section aria-label="先看这几条" className="grid gap-group lg:grid-cols-3">
      {page.findings.map((f) => (
        <FindingCard
          key={f.id}
          f={f}
          ctx={ctx}
          goLabel="看依据"
          go={() => {
            if (f.pick) params.setPick(f.pick);
            requestAnimationFrame(() => jump(f.to));
          }}
        />
      ))}
    </section>
  );
}

/** 页内一块：带编号，页首的问题和结论的「看依据」滚到这里；table 时整块是一张表 */
export function Block({ id, title, description, hint, aside, table, children }: { id: VocBlock; title: string; description?: React.ReactNode; hint?: string; aside?: React.ReactNode; table?: boolean; children: React.ReactNode }) {
  const Box = table ? TablePanel : VocPanel;
  return (
    <Box id={id} aria-label={title} className="@container scroll-mt-4">
      <div className={cn("mb-item", table && "px-3 pt-2")}>
        <div className="flex flex-wrap items-center justify-between gap-x-group gap-y-item">
          <h2 className="type-section-title flex items-center gap-1.5">
            {title}
            {hint && <HintIcon label={`${title}怎么算`}>{hint}</HintIcon>}
          </h2>
          {aside}
        </div>
        {description && <p className="type-note mt-tight max-w-[84ch] text-pretty">{description}</p>}
      </div>
      {children}
    </Box>
  );
}

/** 一块里没有够数的内容时的一句话 */
export const None = ({ children }: { children: React.ReactNode }) => <p className="px-3 pb-2 text-sm text-pretty text-muted-foreground tabular-nums">{children}</p>;

/** 横条加图例用的色块 */
export function Key({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("size-2.5 rounded-sm", className)} />
      {children}
    </span>
  );
}
