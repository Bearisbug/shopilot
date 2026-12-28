"use client";

// 知识库「测试台」页签（PAGE-KNOWLEDGE，FLOW-KB-TEST）：测 AI（批量、单题）与练客服。?tab=practice 直接打开练客服
import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Me } from "@/contracts/auth";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../knowledge-ui";
import { TestPanel } from "../test-panel";
import { Practice } from "./practice";
import { BatchTest } from "./test-ai";

const SIDES = [
  { tab: "test", name: "测 AI", note: "看 AI 答得准不准，错在哪、该补什么" },
  { tab: "practice", name: "练客服", note: "AI 扮演买家，练完逐句点评" },
] as const;

export function BenchTab({ me, onOpenDoc, onOpenQa, onNewQa }: { me: Me; onOpenDoc: (id: string) => void; onOpenQa: (id: string) => void; onNewQa: () => void }) {
  const { params, update } = useUrlParams();
  const side = params.get("tab") === "practice" ? "practice" : "test";
  const [how, setHow] = useState("batch");
  return (
    <div className="grid gap-4">
      <div role="group" aria-label="测试台" className="grid gap-2 sm:grid-cols-2">
        {SIDES.map((x) => (
          <button key={x.tab} type="button" aria-pressed={side === x.tab} onClick={() => update({ tab: x.tab, run: null, practice: null }, "push")} className={cn("state-layer focus-ring rounded-lg border border-border bg-card p-4 text-start", side === x.tab && "border-foreground inset-ring inset-ring-foreground")}>
            <span className="block text-base font-semibold">{x.name}</span>
            <span className="text-sm text-muted-foreground">{x.note}</span>
          </button>
        ))}
      </div>
      {side === "practice" ? (
        <Practice me={me} />
      ) : (
        <>
          <ToggleGroup type="single" variant="segment" size="sm" value={how} onValueChange={(v) => v && setHow(v)} aria-label="怎么测">
            <ToggleGroupItem value="batch" className="px-3">
              批量测准确率
            </ToggleGroupItem>
            <ToggleGroupItem value="single" className="px-3">
              单题试问
            </ToggleGroupItem>
          </ToggleGroup>
          {how === "batch" ? <BatchTest me={me} onOpenQa={onOpenQa} onNewQa={onNewQa} /> : <TestPanel me={me} onOpenDoc={onOpenDoc} onOpenQa={onOpenQa} />}
        </>
      )}
    </div>
  );
}
