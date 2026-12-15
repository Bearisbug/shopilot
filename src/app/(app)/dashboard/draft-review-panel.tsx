"use client";

// 「AI 草稿与人工回复」面板（会话分析层）：影子回复 / 辅助草稿两个视图；影子回复看一致率，辅助草稿看客服的处置；
// 修改分类分布（表格带占比条），点分类看对比样例（AI 草稿、人工回复、理由与证据）。
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, GitCompareArrowsIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DRAFT_EDIT_CLASSES,
  DRAFT_EDIT_LABEL,
  DRAFT_REVIEW_KINDS,
  DRAFT_REVIEW_LIST_LIMIT,
  type DashboardDraftReviewList,
  type DashboardResponse,
  type DraftConsistency,
  type DraftEditClass,
  type DraftReviewKind,
} from "@/contracts/dashboard";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { Block, Insufficient, Vacant } from "./board-parts";
import { num, pct } from "./dashboard-lib";
import { Metric } from "./dashboard-panels";

const KIND_LABEL: Record<DraftReviewKind, string> = { shadow: "影子回复", assist: "辅助草稿" };
const CONSISTENCY_LABEL: Record<DraftConsistency, string> = { same: "一致", partial: "部分一致", different: "不一致" };
const STATUS_LABEL: Record<string, string> = { sent: "原样发送", edited_sent: "修改后发送", ignored: "弃用后人工另回", shadow: "影子回复" };

/**
 * 视图与打开的分类写进 URL（?reviews=assist、?review=<分类>）：切视图、打开分类进历史（push），关闭抽屉回到原地址（replace）。
 * 用原生 history 改地址：useSearchParams 当场跟着变，不向服务端要页面，点下去立刻切换。
 */
function useReviewParams() {
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = params.get("reviews");
  const kind: DraftReviewKind = (DRAFT_REVIEW_KINDS as readonly string[]).includes(raw ?? "") ? (raw as DraftReviewKind) : "shadow";
  const openRaw = params.get("review");
  const openClass = (DRAFT_EDIT_CLASSES as readonly string[]).includes(openRaw ?? "") ? (openRaw as DraftEditClass) : null;
  const go = (patch: Record<string, string | null>, mode: "push" | "replace") => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    window.history[`${mode}State`](null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  return {
    kind,
    setKind: (k: DraftReviewKind) => go({ reviews: k === "shadow" ? null : k, review: null }, "push"),
    openClass,
    open: (c: DraftEditClass) => go({ review: c }, "push"),
    close: () => go({ review: null }, "replace"),
  };
}

export function DraftReviewPanel({ d, tz, rangeQs }: { d: DashboardResponse; tz: string; rangeQs: string }) {
  const { kind, setKind, openClass, open, close } = useReviewParams();
  const r = d.draftReview;
  const compared = kind === "shadow" ? r.shadow.compared : r.assist.compared;
  return (
    <Block
      level={3}
      icon={GitCompareArrowsIcon}
      title="AI 草稿与人工回复"
      description="按草稿生成日期统计 · 草稿生成满 15 分钟、有人工回复后，AI 先把两者转成中文再比较语义，约 10 分钟一轮"
      actions={
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} className="overflow-hidden rounded-md" value={kind} onValueChange={(x) => x && setKind(x as DraftReviewKind)} aria-label="对比哪类草稿">
          {DRAFT_REVIEW_KINDS.map((x) => (
            <ToggleGroupItem key={x} value={x} className="px-3">
              {KIND_LABEL[x]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {compared === 0 ? (
        <Vacant
          icon={GitCompareArrowsIcon}
          title={kind === "shadow" ? "这个范围内还没有对比过的影子回复" : "这个范围内还没有对比过的辅助草稿"}
          description={
            kind === "shadow"
              ? "影子模式下 AI 写了回复但不发送；人工另行回复买家后，AI 比较两者是否一致，一致率可以作为放开托管的依据。"
              : "辅助草稿被客服原样发送、修改后发送或弃用后另行回复，AI 比较草稿与最终发出的内容，修改分类用来发现知识缺口。"
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-0">
          {kind === "shadow" ? <ShadowSummary s={r.shadow} /> : <AssistSummary s={r.assist} />}
          <ClassTable rows={r.byClass[kind]} onOpen={open} />
        </div>
      )}

      <ReviewSheet kind={kind} editClass={openClass} rangeQs={rangeQs} tz={tz} onClose={close} />
    </Block>
  );
}

function ShadowSummary({ s }: { s: DashboardResponse["draftReview"]["shadow"] }) {
  const rate = pct(s.consistency);
  const rows: Array<[string, number]> = [
    ["一致", s.same],
    ["部分一致", s.partial],
    ["不一致", s.different],
  ];
  return (
    <div className="min-w-0 lg:pr-6">
      <dl>
        <Metric
          label="影子回复一致率"
          value={rate === null ? <Insufficient /> : `${rate}%`}
          note={
            <>
              一致 / 已对比 = {num(s.same)} / {num(s.compared)}
              {rate === null ? `，满 10 份才计算` : ""}
            </>
          }
        />
      </dl>
      <SummaryRows rows={rows} />
    </div>
  );
}

function AssistSummary({ s }: { s: DashboardResponse["draftReview"]["assist"] }) {
  const rows: Array<[string, number]> = [
    ["原样发送", s.sent],
    ["修改后发送", s.editedSent],
    ["弃用后人工另回", s.ignored],
  ];
  return (
    <div className="min-w-0 lg:pr-6">
      <dl>
        <Metric label="客服怎么处置草稿" value={num(s.compared)} note="份已对比的辅助草稿" />
      </dl>
      <SummaryRows rows={rows} />
    </div>
  );
}

/** 摘要下方的分项：细线分隔的「名称 — 份数」行 */
function SummaryRows({ rows }: { rows: Array<[string, number]> }) {
  return (
    <dl className="mt-3 divide-y divide-border text-sm">
      {rows.map(([label, n]) => (
        <div key={label} className="flex items-center justify-between gap-2 py-2">
          <dt>{label}</dt>
          <dd className="font-medium tabular-nums">{num(n)}</dd>
        </div>
      ))}
    </dl>
  );
}

function ClassTable({ rows, onOpen }: { rows: Array<{ editClass: DraftEditClass; count: number }>; onOpen: (c: DraftEditClass) => void }) {
  const total = rows.reduce((s, r) => s + r.count, 0);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="min-w-0 lg:border-l lg:border-border lg:pl-6">
      <h4 className="sr-only">修改分类</h4>
      <div className="-mx-2">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>分类</TableHead>
              <TableHead className="w-2/5">
                <span className="sr-only">占比条</span>
              </TableHead>
              <TableHead className="text-right">份数</TableHead>
              <TableHead className="text-right">占比</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.editClass} className="h-11">
                <TableCell className="whitespace-nowrap">
                  {r.count > 0 ? (
                    <Button variant="link" className="h-auto" aria-label={`查看「${DRAFT_EDIT_LABEL[r.editClass]}」的对比样例`} onClick={() => onOpen(r.editClass)}>
                      {DRAFT_EDIT_LABEL[r.editClass]}
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">{DRAFT_EDIT_LABEL[r.editClass]}</span>
                  )}
                </TableCell>
                <TableCell aria-hidden="true">{r.count > 0 && <span className="block h-2 rounded-full bg-(--semantic-color-text-link)/80" style={{ width: `${Math.max(4, (r.count / max) * 100)}%` }} />}</TableCell>
                <TableCell className={`text-right tabular-nums ${r.count === 0 ? "text-muted-foreground" : ""}`}>{num(r.count)}</TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">{total ? Math.round((r.count / total) * 100) : 0}%</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="mt-2 max-w-prose text-xs leading-5 text-balance text-muted-foreground">补充信息、事实更正、流程改变三类最可能说明知识缺了或错了；点分类名查看样例。</p>
    </div>
  );
}

function ReviewSheet({ kind, editClass, rangeQs, tz, onClose }: { kind: DraftReviewKind; editClass: DraftEditClass | null; rangeQs: string; tz: string; onClose: () => void }) {
  return (
    <Sheet open={Boolean(editClass)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle>
            {editClass ? DRAFT_EDIT_LABEL[editClass] : ""} · {KIND_LABEL[kind]}
          </SheetTitle>
          <SheetDescription>按草稿生成时间从新到旧，最多显示 {DRAFT_REVIEW_LIST_LIMIT} 份。</SheetDescription>
        </SheetHeader>
        {editClass && <ReviewList key={`${kind}-${editClass}-${rangeQs}`} kind={kind} editClass={editClass} rangeQs={rangeQs} tz={tz} />}
      </SheetContent>
    </Sheet>
  );
}

// 样例元信息里的一项：整项换行；只有比一整行还长（长店名、长买家名）时才在项内断开
const META_ITEM = "inline-block max-w-full [overflow-wrap:anywhere]";
// 分隔点跟在前一项末尾，和它前面的空格不分开，换行后不会落到行首
const META_DOT = <span className="whitespace-nowrap">{" ·"}</span>;

function ReviewList({ kind, editClass, rangeQs, tz }: { kind: DraftReviewKind; editClass: DraftEditClass; rangeQs: string; tz: string }) {
  const q = useQuery({
    queryKey: ["dashboard-draft-reviews", rangeQs, kind, editClass],
    queryFn: () => api.get<DashboardDraftReviewList>(`/api/v1/dashboard/draft-reviews?${rangeQs ? `${rangeQs}&` : ""}kind=${kind}&class=${editClass}`),
  });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data)
    return (
      <div className="p-4">
        <LoadingRows rows={4} />
      </div>
    );
  const r = q.data;
  if (r.items.length === 0) return <EmptyState icon={GitCompareArrowsIcon} title="这个分类下没有样例" description="改了范围或数据刚刷新时会出现这种情况，关掉后看板会刷新。" />;
  return (
    <div className="scroll-y min-h-0 flex-1 overscroll-contain">
      <p className="px-4 pt-3 text-xs text-muted-foreground tabular-nums">
        共 {num(r.total)} 份{r.total > r.items.length ? `，显示最近 ${r.items.length} 份` : ""}
      </p>
      <ul className="flex flex-col px-4 pb-4" aria-label={`「${DRAFT_EDIT_LABEL[editClass]}」的对比样例`}>
        {r.items.map((it) => (
          <li key={it.draftId} className="flex flex-col gap-3 border-b border-border py-4 last:border-0">
            {/* 元信息独占一行、用满宽度；状态徽标固定在它下面一行，各条样例节奏一致 */}
            <div className="flex flex-col gap-1.5">
              <p className="text-xs leading-5 text-muted-foreground tabular-nums">
                <span className={META_ITEM}>
                  {inTz(it.createdAt, tz)}
                  {META_DOT}
                </span>{" "}
                <span className={META_ITEM}>
                  {it.shopName}
                  {META_DOT}
                </span>{" "}
                <span className={META_ITEM}>{it.buyerName}</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline">{CONSISTENCY_LABEL[it.consistency]}</Badge>
                {kind === "assist" && <Badge variant="outline">{STATUS_LABEL[it.draftStatus] ?? it.draftStatus}</Badge>}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <TextBlock label="AI 草稿" text={it.draftText} />
              <TextBlock label="人工回复" text={it.humanText} />
            </div>
            {(it.reason || it.evidence) && (
              <p className="text-sm [overflow-wrap:anywhere]">
                {it.reason}
                {it.evidence && <span className="text-muted-foreground">{it.reason ? " · " : ""}「{it.evidence}」</span>}
              </p>
            )}
            {/* 幽灵按钮自带上下内边距，上提 4px，文字到上一块的距离与其余各块之间相近 */}
            <div className="-mt-1">
              <Button asChild variant="ghost" size="sm" className="-ml-2">
                <Link href={`/wb/${it.conversationId}`} target="_blank" rel="noopener">
                  <ExternalLinkIcon />
                  打开会话
                </Link>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TextBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0 rounded-md bg-muted/60 p-2.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}
