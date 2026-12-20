"use client";

// 产品页签里靠 AI 抽取的三块（PAGE-VOC，FLOW-VOC、REQ-OPS-002，API-VOC-020）：功能口碑、买家要的功能、竞品。
// 数据是 AI 在提取问题时一起抽出来的；还是旧版提取的段没有这些数据，面板里写明有几段。管理员能在这里维护功能清单（API-VOC-022）。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListChecksIcon, PlusIcon, SparklesIcon, SwordsIcon, Trash2Icon, WandSparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { VocQuery } from "@/contracts/voc";
import { VOC_FEATURE_SMALL, type VocFacetQuote, type VocFacets, type VocProductFeatures } from "@/contracts/voc-facets";
import { api, errorText, newKey } from "@/lib/api";
import { PLATFORM_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { periodWords, useVocFacets } from "./facets-lib";
import { pct } from "./market-scenes";
import { PanelHead, PanelSkeleton, VocPanel } from "./voc-parts";
import type { VocNames } from "./voc-lib";

const ASK = "bg-muted-foreground/45";
const PRAISE = "bg-(--semantic-color-feedback-success)";
const COMPLAIN = "bg-(--semantic-color-feedback-error)";

export function ProductFacets({ query, names }: { query: VocQuery; names: VocNames }) {
  const q = useVocFacets(query);
  if (q.isError && !q.data)
    return (
      <VocPanel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </VocPanel>
    );
  if (!q.data) return <PanelSkeleton rows={4} />;
  const f = q.data;
  return (
    <>
      <FeaturePanel f={f} names={names} />
      <NeedPanel f={f} names={names} />
      <CompetitorPanel f={f} />
    </>
  );
}

/** 本期还有旧版提取的段时写一句：这些段没有功能、需求、竞品，数字偏少 */
function legacyNote(f: VocFacets) {
  return f.legacy > 0 ? `本期 ${num(f.legacy)} / ${num(f.segments)} 段是旧版提取，还没抽功能、需求和竞品，历史重提取后补上。` : "";
}

/** 一条横条按问、夸、抱怨分三段，长度按最多的一行归一 */
function SplitBar({ parts, max }: { parts: Array<{ value: number; className: string }>; max: number }) {
  return (
    <span aria-hidden="true" className="flex h-2 min-w-16 overflow-hidden rounded-full bg-muted">
      {parts.map((p, i) => (p.value > 0 ? <span key={i} className={cn("h-full", p.className)} style={{ width: `${(p.value / Math.max(1, max)) * 100}%` }} /> : null))}
    </span>
  );
}

function FeaturePanel({ f, names }: { f: VocFacets; names: VocNames }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const w = periodWords(f.weeks);
  const current: VocProductFeatures | undefined = f.features.find((p) => p.productId === picked) ?? f.features[0];
  const max = Math.max(1, ...(current?.rows.map((r) => r.total) ?? []));
  return (
    <VocPanel>
      <PanelHead
        icon={WandSparklesIcon}
        title="功能口碑"
        description={`每个功能${w.now}被提到几次，按买家的态度拆开；抱怨对${w.prev}涨了一半以上标「抱怨在涨」，问、夸、抱怨合计不到 ${VOC_FEATURE_SMALL} 次标「样本少」。来问客服的多是犹豫的和用出问题的买家，提得多不等于用得多。${legacyNote(f)}`}
      >
        {f.canManage && (
          <Button variant="outline" size="sm" onClick={() => setManage(true)}>
            <ListChecksIcon />
            功能清单
          </Button>
        )}
      </PanelHead>
      {f.features.length === 0 || !current ? (
        <p className="text-sm text-muted-foreground">这段时间买家没有提到具体功能，或提到功能的会话没认出是哪个产品。</p>
      ) : (
        <>
          {f.features.length > 1 && (
            <ToggleGroup type="single" variant="outline" size="sm" value={current.productId} onValueChange={(v) => v && setPicked(v)} aria-label="看哪个产品" className="mb-4 flex-wrap justify-start">
              {f.features.map((p) => (
                <ToggleGroupItem key={p.productId} value={p.productId} className="flex-none px-3">
                  {names.product(p.productId)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-0">功能</TableHead>
                <TableHead className="w-1/3 max-sm:hidden">
                  <span className="sr-only">问、夸、抱怨的比例条</span>
                </TableHead>
                <TableHead className="text-right">问</TableHead>
                <TableHead className="text-right">夸</TableHead>
                <TableHead className="pr-0 text-right">抱怨</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {current.rows.map((r) => (
                <TableRow key={r.featureId ?? `name:${r.name}`}>
                  <TableCell className="pl-0 whitespace-normal">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="[overflow-wrap:anywhere]">{r.name}</span>
                      {r.complainRising && <Badge variant="destructive">抱怨在涨</Badge>}
                      {r.small && <Badge variant="secondary">样本少</Badge>}
                      {!r.listed && <Badge variant="outline">清单外</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="max-sm:hidden">
                    <SplitBar
                      max={max}
                      parts={[
                        { value: r.ask, className: ASK },
                        { value: r.praise, className: PRAISE },
                        { value: r.complain, className: COMPLAIN },
                      ]}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.ask)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.praise)}</TableCell>
                  <TableCell className="pr-0 text-right tabular-nums">
                    {num(r.complain)}
                    <span className="block text-xs text-muted-foreground">
                      {w.prev} {num(r.complainPrev)}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {[
              ["问有没有、怎么用", ASK],
              ["夸", PRAISE],
              ["抱怨", COMPLAIN],
            ].map(([label, cls]) => (
              <span key={label} className="inline-flex items-center gap-1.5">
                <span className={cn("size-2.5 rounded-sm", cls)} aria-hidden />
                {label}
              </span>
            ))}
            <span>一段会话提到几个功能就各记一次；「清单外」是 AI 认出、但不在功能清单里的名字。</span>
          </p>
        </>
      )}
      {f.canManage && <FeatureCatalogDialog f={f} open={manage} onOpenChange={setManage} />}
    </VocPanel>
  );
}

/** 原话：原文 + 中文翻译 + 平台、市场、日期 */
function Quote({ q }: { q: VocFacetQuote }) {
  return (
    <figure className="grid content-start gap-1 rounded-md bg-secondary/60 px-3 py-2 text-sm">
      <blockquote className="[overflow-wrap:anywhere]">「{q.text}」</blockquote>
      {q.zh && <p className="text-muted-foreground [overflow-wrap:anywhere]">{q.zh}</p>}
      <figcaption className="text-xs text-muted-foreground tabular-nums">
        {PLATFORM_LABEL[q.platform]} · {q.market} · {q.day}
      </figcaption>
    </figure>
  );
}

function NeedPanel({ f, names }: { f: VocFacets; names: VocNames }) {
  const w = periodWords(f.weeks);
  const cannot = f.needs.filter((n) => n.verdict === "cannot").length;
  return (
    <VocPanel>
      <PanelHead
        icon={SparklesIcon}
        title="买家要、产品没有的功能"
        description={`买家问「能不能……」的功能，同一件事的不同问法归成一条，按${w.now}的段数排；对${w.prev}涨了 40% 以上标「在涨」。客服在会话里明确说做不到、问答库写了不支持、或产品档案的参数与不能说的话写明没有的，标「做不到」；拿不准的标「买家问有没有」，要核实后再进产品规划。${legacyNote(f)}`}
      />
      {f.needs.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有买家要而拿不准产品有没有的功能。</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground tabular-nums">
            共 {f.needs.length} 项，其中做不到 {cannot} 项、在涨 {f.needs.filter((n) => n.rising).length} 项。
          </p>
          <ul className="grid divide-y divide-border">
            {f.needs.map((n) => (
              <li key={n.needId} className="grid gap-2 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-6">
                <div className="grid content-start gap-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="[overflow-wrap:anywhere]">{n.name}</span>
                    {n.verdict === "cannot" ? <Badge variant="destructive">做不到</Badge> : <Badge variant="outline">买家问有没有</Badge>}
                    {n.rising && <Badge className="bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)">在涨</Badge>}
                    {n.small && <Badge variant="secondary">样本少</Badge>}
                  </p>
                  {n.productIds.length > 0 && <p className="text-sm text-muted-foreground">{n.productIds.map((id) => names.product(id)).join("、")}</p>}
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {w.now} {num(n.now)} 段，{w.prev} {num(n.prev)} 段
                  </p>
                </div>
                {n.quote ? <Quote q={n.quote} /> : <span className="text-sm text-muted-foreground">没有记下原话</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </VocPanel>
  );
}

function CompetitorPanel({ f }: { f: VocFacets }) {
  const w = periodWords(f.weeks);
  return (
    <VocPanel>
      <PanelHead
        icon={SwordsIcon}
        title="竞品"
        description={`买家说出竞品名、拿来和我们比的会话；同一品牌型号的不同写法算一个。「买家觉得」按买家原话判断，没说倾向的算没结论。${legacyNote(f)}`}
      />
      {f.competitors.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有买家说出竞品名来比较。</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-0">竞品</TableHead>
              <TableHead className="text-right">{w.now}</TableHead>
              <TableHead className="text-right">{w.prev}</TableHead>
              <TableHead>比的是</TableHead>
              <TableHead className="w-1/3 pr-0">买家觉得</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {f.competitors.map((c) => (
              <TableRow key={c.competitorId}>
                <TableCell className="pl-0 whitespace-normal">
                  <span className="[overflow-wrap:anywhere]">{c.name}</span>
                  {c.category && <span className="block text-xs text-muted-foreground">{c.category}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{num(c.now)}</TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">{num(c.prev)}</TableCell>
                <TableCell className="whitespace-normal">{c.aspects.length ? c.aspects.join("、") : <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="pr-0">
                  <div className="grid gap-1.5">
                    <SplitBar
                      max={1}
                      parts={[
                        { value: c.us, className: PRAISE },
                        { value: c.them, className: COMPLAIN },
                      ]}
                    />
                    <span className="text-xs text-muted-foreground tabular-nums">
                      我们好 {pct(c.us)} · 对方好 {pct(c.them)} · 没结论 {pct(c.none)}
                    </span>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </VocPanel>
  );
}

/** 功能清单维护（管理员）：按产品类目列功能，可新增、删除；改了以后新提取的段按新清单认 */
function FeatureCatalogDialog({ f, open, onOpenChange }: { f: VocFacets; open: boolean; onOpenChange: (open: boolean) => void }) {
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
