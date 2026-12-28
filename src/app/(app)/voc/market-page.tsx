"use client";

// 市场页（PAGE-VOC，API-VOC-040 page=market）：哪些场景值得推、场景画像与说法、痛点分布、为什么问完没买、各国有什么不同、和竞品怎么比。
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VOC_PRESALE_ORDER_DAYS } from "@/contracts/voc";
import { VOC_SCENE_MIN } from "@/contracts/voc-insights";
import { VOC_PAGE_TITLE, VOC_SCENE_VERDICT, type VocMarketPage, type VocSceneRowV5, type VocSceneVerdict, type VocTone } from "@/contracts/voc-pages";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { BaseBar, COL, NumButton, ROW_LINK, lensPending, rowClick } from "./lens-parts";
import { LensPresale } from "./lens-presale";
import { pct } from "./market-scenes";
import { PainHeat } from "./pain-heat";
import { Block, Findings, FollowButton, None, PageIntro, ToneTag, jump, prevText, useScrollToBlock } from "./page-parts";
import { RivalCompare } from "./rival-compare";
import { SayPanel } from "./say-panel";
import type { VocCtx } from "./voc-ctx";
import { usePageData } from "./voc-data";
import { DASH } from "./voc-fmt";
import { NameButton } from "./voc-parts";
import { LowTag } from "./voc-tags";

const VERDICT_TONE: Record<VocSceneVerdict, VocTone | "neutral"> = { push: "good", content: "warn", avoid: "bad", hold: "neutral", small: "neutral" };
/** 头号痛点不到这么多段时不写 */
const PAIN_SHOWN = 5;
/** 占比变化：+3.2 点、−1.1 点；不到 0.5 点写持平 */
export const pointsText = (pp: number) => (Math.abs(pp) < 0.5 ? "持平" : `${pp > 0 ? "+" : "−"}${Math.abs(pp).toFixed(1)} 点`);

export function MarketPage({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const q = usePageData("market", params.query);
  useScrollToBlock(ctx);
  const pending = lensPending(q, 6);
  if (pending) return pending;
  const p = q.data as VocMarketPage;
  const current = p.scenes.find((s) => s.scene === params.pick) ?? p.scenes.find((s) => s.verdict === "push") ?? p.scenes[0];
  const pick = (scene: string) => {
    params.setPick(scene);
    requestAnimationFrame(() => jump("m-profile"));
  };
  return (
    <div className="grid min-w-0 gap-section">
      <PageIntro
        title={VOC_PAGE_TITLE.market}
        team="给市场团队"
        facts={`${num(p.segments)} 段问题会话，${num(p.sceneSegments)} 段说出了用途，${num(p.presale)} 段是售前咨询；${prevText(p.period)}`}
        note="样本是来问客服的买家，犹豫的和用出问题的偏多。用途只记买家自己说出来的，没说的不猜。"
        asks={[
          { q: "哪些场景值得推", at: "m-scene" },
          { q: "这些人是谁，怎么跟他们说", at: "m-profile" },
          { q: "他们有什么痛点", at: "m-pain" },
          { q: "为什么问完没买", at: "m-presale" },
          { q: "各国有什么不同", at: "m-market" },
          { q: "和竞品怎么比", at: "m-rival" },
        ]}
      />
      <Findings page={p} ctx={ctx} />
      <Block
        id="m-scene"
        table
        title="哪些场景值得推"
        description="在涨又愿意下单的加推；问的人多、下单偏低的先把内容补清楚。点场景看画像。"
        hint={`段数是买家说出这个用途的会话，每段都算，不按订单去重。问完下单只算满 ${VOC_PRESALE_ORDER_DAYS} 天的售前会话。会话或满 ${VOC_PRESALE_ORDER_DAYS} 天的售前会话不到 ${VOC_SCENE_MIN} 段时不判。`}
      >
        {p.scenes.length === 0 ? <None>这段时间没有买家说出拿它做什么。</None> : <Scenes p={p} current={current} onPick={pick} ctx={ctx} />}
      </Block>
      {current && <Profile rows={p.scenes} s={current} ctx={ctx} />}
      <Block
        id="m-pain"
        table
        title="痛点分布"
        description="一行是一个痛点，一列是一个场景，格里是提到的段数，越深越多。整行都深是通用痛点，适合放商品页前面；只有一格深的，只在那个场景的内容里讲。"
        hint="只算买家自己说出来的麻烦，每段都能对回一句原话。一段可以提到几件事，各算一次；没说拿来做什么的只算进合计。"
      >
        {p.pains.rows.length === 0 ? (
          <None>{p.pains.covered === 0 ? "这段时间的会话是早先提取的，还没有痛点数据，重新提取后会显示。" : "这段时间没有买家说遇到了什么麻烦。"}</None>
        ) : (
          <PainHeat p={p} onPick={pick} ctx={ctx} />
        )}
        <PainNote p={p} />
      </Block>
      <div id="m-presale" className="flex min-w-0 scroll-mt-4 flex-col gap-item">
        <LensPresale ctx={ctx} />
      </div>
      <Block id="m-market" table title="各国有什么不同" description="同一个产品，各国买家拿来做的事和不下单的原因不一样，内容分开做。">
        {p.markets.length === 0 ? (
          <None>这段时间没有会话。</None>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>市场</TableHead>
                <TableHead numeric>会话</TableHead>
                <TableHead className={COL[4]}>主要用在</TableHead>
                <TableHead numeric>问完下单</TableHead>
                <TableHead className={COL[3]}>最在意的事</TableHead>
                <TableHead className={cn("w-2/5", COL[2])}>先做什么</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.markets.map((m) => (
                <TableRow key={m.code}>
                  <TableCell className="font-medium">{m.name}</TableCell>
                  <TableCell numeric>
                    <NumButton value={m.count} label={`看${m.name}的 ${num(m.count)} 段原话`} onClick={() => params.openEvidence({ market: m.code })} />
                    {m.prev !== null && <span className="block text-xs text-muted-foreground">上一段 {num(m.prev)}</span>}
                  </TableCell>
                  <TableCell className={cn("whitespace-normal", COL[4])}>{m.scenes.join("、") || <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                  <TableCell numeric className={m.low ? "font-medium text-destructive" : undefined}>
                    <Rate rate={m.rate} eligible={m.eligible} />
                  </TableCell>
                  <TableCell className={cn("whitespace-normal", COL[3])}>{m.concern ? `${m.concern.name}（${num(m.concern.count)} 段）` : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
                  <TableCell className={cn("text-pretty whitespace-normal text-(--semantic-color-text-secondary)", COL[2])}>{m.advice}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Block>
      <Block id="m-rival" title="和竞品怎么比" description="买家点名比较时，逐项看他们觉得谁好。赢的放到前面讲，输的不硬比，交给产品去补。">
        {p.rivals.length === 0 ? <p className="text-sm text-muted-foreground">这段时间没有买家说出竞品名。</p> : <RivalCompare rows={p.rivals} ctx={ctx} />}
      </Block>
    </div>
  );
}

/** 有一部分会话是早先提取的：写明多少段没有痛点数据，免得把少当成没有 */
function PainNote({ p }: { p: VocMarketPage }) {
  const missing = p.pains.total - p.pains.covered;
  if (p.pains.covered === 0 || missing <= 0) return null;
  return <p className="type-note px-3 pt-3 pb-2 tabular-nums">{num(p.pains.total)} 段会话里有 {num(missing)} 段是早先提取的，没有痛点数据，没算进来。</p>;
}

/** 问完下单的比例，下面写分母；满 7 天的不到 15 段时变灰 */
function Rate({ rate, eligible }: { rate: number | null; eligible: number }) {
  const small = eligible < VOC_SCENE_MIN;
  if (rate === null) return <span className="text-muted-foreground">{DASH}</span>;
  return (
    <span className={small ? "text-muted-foreground" : undefined}>
      {pct(rate)}
      <span className="block text-xs font-normal text-muted-foreground">
        {num(eligible)} 段{small && "，样本少"}
      </span>
    </span>
  );
}

function Scenes({ p, current, onPick, ctx }: { p: VocMarketPage; current: VocSceneRowV5; onPick: (scene: string) => void; ctx: VocCtx }) {
  const max = Math.max(0.01, p.avg ?? 0, ...p.scenes.map((s) => s.rate ?? 0));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>场景</TableHead>
          <TableHead numeric>段数</TableHead>
          <TableHead numeric className={COL[3]}>占比变化</TableHead>
          <TableHead numeric>问完下单</TableHead>
          <TableHead className={cn("w-1/5", COL[4])}>竖线是售前平均{p.avg !== null && ` ${pct(p.avg)}`}</TableHead>
          <TableHead className={COL[5]}>头号痛点</TableHead>
          <TableHead>判断</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {p.scenes.map((s) => (
          <TableRow key={s.scene} data-state={s.scene === current.scene ? "selected" : undefined} className={ROW_LINK} onClick={rowClick(() => onPick(s.scene))}>
            <TableCell className="whitespace-normal">
              <NameButton text={s.name} label={`看「${s.name}」的画像`} onClick={() => onPick(s.scene)} />
            </TableCell>
            <TableCell numeric>
              <NumButton value={s.count} label={`看用在「${s.name}」的 ${num(s.count)} 段原话`} onClick={() => ctx.params.openEvidence({ key: `scene:${s.scene}`, scene: s.scene })} />
              {s.prev !== null && <span className="block text-xs text-muted-foreground">上一段 {num(s.prev)}</span>}
            </TableCell>
            <TableCell numeric className={COL[3]}>
              {s.deltaPp === null ? <span className="text-muted-foreground">{DASH}</span> : <span className={s.verdict === "small" ? "text-muted-foreground" : undefined}>{pointsText(s.deltaPp)}</span>}
            </TableCell>
            <TableCell numeric>
              <Rate rate={s.rate} eligible={s.eligible} />
            </TableCell>
            <TableCell className={COL[4]}>{s.rate !== null && <BaseBar value={s.rate} base={p.avg} max={max} />}</TableCell>
            <TableCell className={cn("whitespace-normal", COL[5])}>{s.pains[0] && s.pains[0].count >= PAIN_SHOWN ? `${s.pains[0].name}（${num(s.pains[0].count)} 段）` : <span className="text-muted-foreground">{DASH}</span>}</TableCell>
            <TableCell className="whitespace-normal">
              {s.verdict === "small" ? <LowTag why={s.reason} /> : <ToneTag tone={VERDICT_TONE[s.verdict]}>{VOC_SCENE_VERDICT[s.verdict]}</ToneTag>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** 场景画像：多在哪几国、问哪几款、想解决什么、卡在哪、下单前在意什么，右边是买家自己的说法和可以直接用的说法 */
function Profile({ rows, s, ctx }: { rows: VocSceneRowV5[]; s: VocSceneRowV5; ctx: VocCtx }) {
  const { params } = ctx;
  return (
    <Block id="m-profile" title="场景画像" description="选一个场景，看这群人在哪、想解决什么、卡在哪，再看可以直接用的说法。">
      <ToggleGroup type="single" variant="outline" size="sm" value={s.scene} onValueChange={(v) => v && params.setPick(v)} aria-label="选场景" className="mb-group flex-wrap justify-start">
        {rows.map((x) => (
          <ToggleGroupItem key={x.scene} value={x.scene} className="flex-none px-3 pointer-coarse:min-h-11">
            {x.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="grid gap-section @3xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="grid min-w-0 content-start gap-group">
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold">{s.name}</h3>
              <ToneTag tone={VERDICT_TONE[s.verdict]}>{VOC_SCENE_VERDICT[s.verdict]}</ToneTag>
              <FollowButton itemKey={`scene:${s.scene}`} item={s.item} name={s.name} ctx={ctx} className="ms-auto" />
            </div>
            <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">{s.reason}。</p>
            <p className="text-sm text-pretty text-(--semantic-color-text-secondary) tabular-nums">
              多在{s.markets.map((m) => `${m.name}（${num(m.count)} 段）`).join("、")}
              {s.products.length > 0 && `；常问${s.products.map((x) => `${x.name}（${num(x.count)} 段）`).join("、")}`}
            </p>
          </div>
          <section aria-label="想解决什么" className="grid gap-2">
            <h4 className="text-sm font-semibold">想解决什么</h4>
            {s.asks.length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有归出集中的问题。</p>
            ) : (
              <ul className="grid gap-2">
                {s.asks.map((a) => (
                  <li key={a.summary} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm">
                    <span className="[overflow-wrap:anywhere]">{a.summary}</span>
                    <span className="text-muted-foreground tabular-nums">{num(a.count)} 段</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="卡在哪" className="grid gap-2">
            <h4 className="text-sm font-semibold">卡在哪</h4>
            {s.pains.length === 0 ? <p className="text-sm text-muted-foreground">这个场景的买家没有说遇到了什么麻烦。</p> : <CountBars rows={s.pains} />}
          </section>
          <section aria-label="下单前在意什么" className="grid gap-2">
            <h4 className="text-sm font-semibold">下单前在意什么</h4>
            {s.concerns.length === 0 ? (
              <p className="text-sm text-muted-foreground">这个场景的售前会话没有归到兼容性、价格这些事上。</p>
            ) : (
              <CountBars rows={s.concerns} />
            )}
          </section>
        </div>
        <div className="grid min-w-0 content-start gap-group">
          <section aria-label="买家自己的说法" className="grid gap-2">
            <h4 className="text-sm font-semibold">买家自己的说法</h4>
            {s.words.length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有从这个场景的消息里摘出说法。</p>
            ) : (
              <>
                <p className="type-note">买家消息里的原词，可以放进标题和搜索关键词</p>
                <ul className="grid gap-2">
                  {s.words.map((w) => (
                    <li key={w.text} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 text-sm">
                      <span className="[overflow-wrap:anywhere]">
                        <span className="font-medium">{w.text}</span>
                        {w.zh && <span className="ms-2 text-(--semantic-color-text-secondary)">{w.zh}</span>}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {w.market}，{num(w.count)} 段
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <SayPanel key={s.scene} row={s} ctx={ctx} />
        </div>
      </div>
    </Block>
  );
}

/** 名称、横条、段数：卡在哪、下单前在意什么共用 */
function CountBars({ rows }: { rows: Array<{ code: string; name: string; count: number }> }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="grid gap-2.5">
      {rows.map((r) => (
        <li key={r.code} className="grid grid-cols-[8rem_minmax(0,1fr)_3.5rem] items-center gap-3 text-sm">
          <span className="[overflow-wrap:anywhere]">{r.name}</span>
          <BaseBar value={r.count} max={max} />
          <span className="text-right tabular-nums">{num(r.count)} 段</span>
        </li>
      ))}
    </ul>
  );
}
