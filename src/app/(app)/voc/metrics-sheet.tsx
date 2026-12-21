"use client";

// 口径面板（voc2 方案 §6.1、§6.2）：右侧抽屉列出全部指标的定义、分子分母、和什么比、什么时候算样本少。
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VOC_COMPARE_LABEL, VOC_COMPARE_TEXT, VOC_METRICS, VOC_METRIC_KEYS } from "@/contracts/voc-metrics";

export function MetricsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle>全部口径</SheetTitle>
          <SheetDescription>买家之声里每个数怎么算。对比只有两种说法：{VOC_COMPARE_TEXT.base.replace("：", "，")}；{VOC_COMPARE_TEXT.prev.replace("：", "，")}。</SheetDescription>
        </SheetHeader>
        <dl className="scroll-y min-h-0 flex-1 divide-y divide-line px-4">
          {VOC_METRIC_KEYS.map((key) => {
            const m = VOC_METRICS[key];
            return (
              <div key={key} className="flex flex-col gap-1 py-3">
                <dt className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
                  {m.name}
                  {m.compare && <span className="text-xs font-normal text-muted-foreground">{VOC_COMPARE_LABEL[m.compare]}</span>}
                </dt>
                <dd className="text-sm text-pretty">{m.definition}</dd>
                {(m.numerator || m.denominator) && (
                  <dd className="text-[13px] text-pretty text-muted-foreground">
                    {m.numerator && `分子：${m.numerator}`}
                    {m.numerator && m.denominator && "；"}
                    {m.denominator && `分母：${m.denominator}`}
                  </dd>
                )}
                <dd className="text-[13px] text-pretty text-muted-foreground">{m.reliability}</dd>
              </div>
            );
          })}
        </dl>
      </SheetContent>
    </Sheet>
  );
}
