"use client";

// 和竞品逐项比（PAGE-VOC）：市场页列全部，产品页只列买家觉得对方更好的项。点竞品名打开详情抽屉，点段数看原话。
import type { VocRivalCompare } from "@/contracts/voc-pages";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { DIVERGING } from "./diverging-bar";
import { NumButton } from "./lens-parts";
import { FollowButton, Key } from "./page-parts";
import type { VocCtx } from "./voc-ctx";
import { NameButton } from "./voc-parts";
import { LowTag } from "./voc-tags";
import { pct } from "./market-scenes";
import { VOC_SCENE_MIN } from "@/contracts/voc-insights";

/** 我们在左、对方在右，中间空着的是没说谁好的 */
function LeanBar({ us, them, total }: { us: number; them: number; total: number }) {
  return (
    <span aria-hidden className="flex h-2 w-full justify-between overflow-hidden rounded-full bg-muted">
      <span className={DIVERGING.praise} style={{ width: `${(us / total) * 100}%` }} />
      <span className={DIVERGING.complain} style={{ width: `${(them / total) * 100}%` }} />
    </span>
  );
}

/** 买家觉得对方更好的项 */
export const losing = (rows: VocRivalCompare[]) => rows.map((r) => ({ ...r, aspects: r.aspects.filter((a) => a.them > a.us) })).filter((r) => r.aspects.length > 0);

export function RivalCompare({ rows, ctx }: { rows: VocRivalCompare[]; ctx: VocCtx }) {
  const { params } = ctx;
  return (
    <>
      <p className="mb-group flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <Key className={DIVERGING.praise}>觉得我们好</Key>
        <Key className={DIVERGING.complain}>觉得对方好</Key>
        <Key className="bg-muted">没说谁好</Key>
      </p>
      <ul className="grid gap-x-section gap-y-group @3xl:grid-cols-2">
        {rows.map((r) => (
          <li key={r.id} className="grid min-w-0 content-start gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <NameButton text={r.name} label={`看竞品「${r.name}」的详情`} onClick={() => params.openDetail(`rival:${r.id}`)} />
              <span className="text-muted-foreground tabular-nums">
                <NumButton value={r.now} label={`看提到「${r.name}」的 ${num(r.now)} 段原话`} onClick={() => params.openEvidence({ key: `rival:${r.id}`, competitorId: r.id })} /> 段{r.prev !== null && `，上一段 ${num(r.prev)}`}
              </span>
              {r.small ? <LowTag why={`提到它的会话不到 ${VOC_SCENE_MIN} 段，先不下结论`} /> : <span className="text-muted-foreground tabular-nums">我们好 {pct(r.us)}，对方好 {pct(r.them)}</span>}
              <FollowButton itemKey={`rival:${r.id}`} item={r.item} name={r.name} ctx={ctx} className="ms-auto" />
            </div>
            {r.aspects.length === 0 ? (
              <p className="type-note">买家没说具体比哪一项</p>
            ) : (
              <ul className="grid gap-2">
                {r.aspects.map((a) => (
                  <li key={a.name} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-3 text-sm">
                    <span className="[overflow-wrap:anywhere]">{a.name}</span>
                    <LeanBar us={a.us} them={a.them} total={a.count} />
                    <span className={cn("text-right text-xs tabular-nums", r.small ? "text-muted-foreground" : "text-(--semantic-color-text-secondary)")}>
                      我们 {num(a.us)}，对方 {num(a.them)}，共 {num(a.count)} 段
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {r.quote && (
              <blockquote dir="auto" className="line-clamp-2 text-[13px] leading-5 text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">
                「{r.quote.zh ?? r.quote.text}」
              </blockquote>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
