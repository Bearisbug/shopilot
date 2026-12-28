"use client";

// 试一版新提示词：测 AI 的批量与单题共用。只在这次测试里生效，不改线上版
import Link from "next/link";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { BENCH_STAGES, type BenchHome, type BenchStage } from "@/contracts/bench";
import { QA_STAGE_LABEL } from "@/contracts/knowledge";
import { PROMPT_MAX_LENGTH } from "@/contracts/reception";

/** text 为 null：还没改过，用这个阶段的线上版 */
export type Trial = { on: boolean; stage: BenchStage; text: string | null };
export const trialText = (t: Trial, prompts: BenchHome["prompts"] | undefined) => (t.text ?? prompts?.[t.stage] ?? "").trim();

export function PromptBox({ value: t, onChange, prompts, disabled, canEdit, onHint, stageFixed }: { value: Trial; onChange: (t: Trial) => void; prompts: BenchHome["prompts"] | undefined; disabled?: boolean; canEdit: boolean; onHint: string; stageFixed?: boolean }) {
  const id = useId();
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3">
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        试一版新提示词
        <Switch checked={t.on} disabled={disabled || !prompts} onCheckedChange={(on) => onChange({ ...t, on })} />
      </label>
      <p className="text-xs text-muted-foreground">{t.on ? onHint : "现在用线上版。打开后改一版，看答得更好还是更差。"}</p>
      {t.on && (
        <>
          {!stageFixed && (
            <Select value={t.stage} disabled={disabled} onValueChange={(v) => onChange({ ...t, stage: v as BenchStage, text: null })}>
              <SelectTrigger className="w-full" aria-label="改哪个阶段的提示词">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BENCH_STAGES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {QA_STAGE_LABEL[s]}提示词
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Textarea id={id} aria-label={`试用的${QA_STAGE_LABEL[t.stage]}提示词`} rows={8} className="max-h-96" maxLength={PROMPT_MAX_LENGTH} disabled={disabled} value={t.text ?? prompts?.[t.stage] ?? ""} onChange={(e) => onChange({ ...t, text: e.target.value })} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="ghost" disabled={disabled || t.text === null} onClick={() => onChange({ ...t, text: null })}>
              恢复成线上版
            </Button>
            {canEdit && (
              <Button asChild size="sm" variant="ghost">
                <Link href="/reception/prompts">去改线上版</Link>
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
