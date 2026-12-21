"use client";

// 「分析」视图（voc2 方案 §4.1、§5.2）：五种看法共用一副骨架：一行摘要句、一张排行表、点行打开同一个详情抽屉。
// 「看什么」换看法进历史，「拆法」只在「问题」下有；时间和筛选在五种看法之间不变。
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_LENSES, type VocLens } from "@/contracts/voc-v2";
import { LensFeature } from "./lens-feature";
import { LensIssue } from "./lens-issue";
import { LensEmpty, WidenAction } from "./lens-parts";
import { LensPresale } from "./lens-presale";
import { LensProduct } from "./lens-product";
import { LensRival } from "./lens-rival";
import type { VocCtx } from "./voc-ctx";
import { DIM_LABEL, ISSUE_DIMS, LENS_LABEL, type IssueDim } from "./voc-lib";

function Switch<T extends string>({ id, label, value, options, labels, onChange }: { id: string; label: string; value: T; options: readonly T[]; labels: Record<T, string>; onChange: (v: T) => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2 max-sm:flex-1 max-sm:basis-0">
      <span id={id} className="shrink-0 text-[13px] text-muted-foreground max-sm:sr-only">
        {label}
      </span>
      {/* 手机上收成一个下拉，小标题写在下拉里：「看什么」「拆法」并排占一行，不再各占一排横滑的分段 */}
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger aria-labelledby={id} className="h-11 w-full min-w-0 sm:hidden">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span aria-hidden className="shrink-0 text-[13px] text-muted-foreground">
              {label}
            </span>
            <span className="truncate font-medium">
              <SelectValue />
            </span>
          </span>
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {labels[o]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <ToggleGroup type="single" variant="segment" size="sm" aria-labelledby={id} value={value} onValueChange={(v) => v && onChange(v as T)} className="max-sm:hidden">
        {options.map((o) => (
          <ToggleGroupItem key={o} value={o} className="px-3 pointer-coarse:min-h-9">
            {labels[o]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

export function ExploreView({ ctx }: { ctx: VocCtx }) {
  const { params, d } = ctx;
  const { lens } = params;
  return (
    <div className="flex min-w-0 flex-col gap-group">
      <div className="flex min-w-0 flex-wrap items-center gap-x-section gap-y-item max-sm:gap-x-2">
        <Switch<VocLens> id="voc-lens-label" label="看什么" value={lens} options={VOC_LENSES} labels={LENS_LABEL} onChange={params.setLens} />
        {lens === "issue" && <Switch<IssueDim> id="voc-dim-label" label="拆法" value={params.dim} options={ISSUE_DIMS} labels={DIM_LABEL} onChange={params.setDim} />}
      </div>
      {d.totals.segments === 0 ? (
        <LensEmpty action={<WidenAction params={params} />}>这段时间没有已提取问题的会话</LensEmpty>
      ) : lens === "issue" ? (
        <LensIssue ctx={ctx} />
      ) : lens === "product" ? (
        <LensProduct ctx={ctx} />
      ) : lens === "feature" ? (
        <LensFeature ctx={ctx} />
      ) : lens === "presale" ? (
        <LensPresale ctx={ctx} />
      ) : (
        <LensRival ctx={ctx} />
      )}
    </div>
  );
}
