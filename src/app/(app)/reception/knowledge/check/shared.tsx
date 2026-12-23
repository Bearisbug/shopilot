"use client";

// 检查页、提交修改与编辑弹窗共用（PAGE-KNOWLEDGE，REQ-KB-020 至 REQ-KB-023）：我的范围、直达链接、直接改与撤销、影响范围
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { GlobeIcon, LinkIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import type { DupKind, KbChange, KbOpResult, KbScope, KbVersions, Side } from "@/contracts/kb-check";
import type { KnowledgeMarket } from "@/contracts/knowledge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, api, errorText } from "@/lib/api";
import type { Bit } from "@/lib/kb-diff";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../knowledge-ui";

export const checkKey = ["knowledge-check"] as const;
export const changesKey = ["knowledge-check", "changes"] as const;
const CHECK = "/api/v1/knowledge/check";

export function useKbScope() {
  return useQuery({ queryKey: [...checkKey, "scope"], queryFn: () => api.get<KbScope>(`${CHECK}/scope`), staleTime: 30_000 });
}

/** 这一步动到的内容本人能不能直接改，和服务端 canWrite 同一口径；范围还没取到时先当能改，由服务端拒绝 */
export function canDirect(scope: KbScope | undefined, ...lists: KnowledgeMarket[][]): boolean {
  if (!scope || scope.level === "shared") return true;
  if (scope.level === "suggest") return false;
  return lists.every((l) => l.length > 0 && l.every((m) => m !== "ALL" && (scope.markets === null || scope.markets.includes(m))));
}

const REFRESH = ["knowledge-check", "knowledge-qa", "knowledge-qa-item", "knowledge-cards", "knowledge-card", "knowledge-library", "nav-summary"];
/** 改动会同时影响检查页、问答、经验卡列表与底栏待办，一起刷新 */
export const refreshKb = (qc: QueryClient) => Promise.all(REFRESH.map((k) => qc.invalidateQueries({ queryKey: [k] })));

export function useUndo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<KbOpResult>(`${CHECK}/ops/${id}/undo`),
    onSuccess: (r) => toast.success(`已撤销：${r.op.title}`),
    onError: (e) => toast.error(errorText(e)),
    onSettled: () => refreshKb(qc),
  });
}

/** 直接改（API-KB-058）。成功提示里带「撤销」；内容刚被别人动过时刷新，让人看过再来 */
export function useKbAction() {
  const qc = useQueryClient();
  const undo = useUndo();
  return useMutation({
    mutationFn: (body: { change: KbChange; versions: KbVersions }) => api.post<KbOpResult>(`${CHECK}/actions`, body),
    onSuccess: (r) => {
      toast.success(r.op.title, { action: { label: "撤销", onClick: () => undo.mutate(r.op.id) } });
      // 不等刷新：等的话调用处的 onSuccess 会晚于列表重画，那时表单可能已经换掉
      void refreshKb(qc);
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && (e.status === 409 || e.status === 404 || e.status === 403)) void refreshKb(qc);
    },
  });
}

// ── 直达位置 ──

export type Loc = Record<"tab" | "block" | "lang" | "kind" | "item" | "lane", string | null>;
const at = (p: Partial<Loc>): Loc => ({ tab: "check", block: null, lang: null, kind: null, item: null, lane: null, ...p });
export const loc = {
  lang: (lang?: string | null, item?: string) => at({ block: "lang", lang: lang ?? null, item: item ?? null }),
  cards: (item?: string) => at({ block: "cards", item: item ?? null }),
  dup: (kind: DupKind, item?: string) => at({ block: "dup", kind, item: item ?? null }),
  mods: (item?: string) => at({ tab: "review", lane: "mods", item: item ?? null }),
};
export const LOC_KEYS = at({ tab: null });
const hrefOf = (l: Loc) => `/knowledge?${new URLSearchParams(Object.entries(l).filter((e): e is [string, string] => e[1] !== null))}`;

/** 页内换位置：普通点击只改地址，带修饰键照常开新标签页 */
export function LocLink({ to, mode = "replace", onClick, ...rest }: { to: Loc; mode?: "push" | "replace" } & Omit<React.ComponentProps<"a">, "href">) {
  const { update } = useUrlParams();
  return (
    <a
      {...rest}
      href={hrefOf(to)}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        update(to, mode);
      }}
    />
  );
}

export function CopyLink({ to, what }: { to: Loc; what: string }) {
  const { update } = useUrlParams();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + hrefOf(to));
      toast.success(`已复制${what}的链接`);
    } catch {
      update(to);
      toast(`浏览器不让复制，${what}的链接已放进地址栏`);
    }
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground pointer-coarse:size-11" aria-label={`复制${what}的链接`} onClick={copy}>
          <LinkIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>复制链接</TooltipContent>
    </Tooltip>
  );
}

/** 带着具体一项打开时，等列表把它画出来再滚到眼前并聚焦；ready 之后的定时刷新不再滚 */
export function useReveal(item: string | null, ready: boolean) {
  useEffect(() => {
    if (!item || !ready) return;
    const f = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-loc="${CSS.escape(item)}"]`);
      if (!el) return;
      const tall = el.offsetHeight > window.innerHeight * 0.6;
      el.scrollIntoView({ block: tall ? "start" : "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(f);
  }, [item, ready]);
}

// ── 文字与小块 ──

export const HIT = "ring-2 ring-(--semantic-color-text-link)";
export const NOTE = "text-xs/5 text-muted-foreground";
export const TIP = "rounded-md bg-muted px-3 py-2 text-sm";
export const num = (n: number) => n.toLocaleString("en-US");
export const short = (t: string) => (t.length > 22 ? `${t.slice(0, 22)}…` : t);

const COUNTRY: Record<string, string> = { MY: "马来西亚", TH: "泰国", VN: "越南", PH: "菲律宾", SG: "新加坡", ID: "印尼" };
export const countries = (list: string[]) => list.map((m) => COUNTRY[m] ?? m).join("、");

/** 宽屏左右并排，窄屏上下排，叫法跟着变 */
export function SideName({ side }: { side: Side }) {
  return (
    <>
      <span className="max-md:hidden">{side === "a" ? "左边" : "右边"}</span>
      <span className="md:hidden">{side === "a" ? "上面" : "下面"}</span>
    </>
  );
}

export function Marked({ bits }: { bits: Bit[] }) {
  return (
    <>
      {bits.map((b, i) =>
        b.mark === "same" ? (
          <span key={i}>{b.text}</span>
        ) : (
          <mark key={i} className={b.mark === "key" ? KEY_MARK : "rounded-xs bg-foreground/8 text-foreground"}>
            {b.text}
          </mark>
        ),
      )}
    </>
  );
}
export const KEY_MARK = "rounded-xs bg-(--semantic-color-feedback-warning)/18 px-0.5 font-semibold text-foreground underline decoration-(--semantic-color-feedback-warning) decoration-2 underline-offset-3";

/** 改了会影响哪些国家、几家店；管本国内容的人没管到的国家单独点出来。markets 为空 = 只动检查页的提示 */
export function Reach({ markets, scope, after }: { markets: KnowledgeMarket[]; scope: KbScope | undefined; after?: boolean }) {
  if (!scope) return null;
  if (markets.length === 0) return <p className={NOTE}>只影响这条提示，不改问答和经验卡的内容。所有人都不再看到这一对。</p>;
  const shared = markets.includes("ALL");
  const hit = scope.shops.filter((s) => shared || markets.includes(s.market as KnowledgeMarket));
  const shops = hit.reduce((n, s) => n + s.count, 0);
  const others = scope.markets ? hit.filter((s) => !scope.markets!.includes(s.market as KnowledgeMarket)).map((s) => s.market) : [];
  const verb = after ? "通过后影响" : "会影响";
  return (
    <p className={cn("flex w-fit max-w-full items-start gap-2 rounded-md px-3 py-2.5 text-sm text-foreground tabular-nums", shared ? "bg-(--semantic-color-feedback-warning)/10" : "bg-muted")}>
      <GlobeIcon className={cn("mt-0.5 size-4 shrink-0", shared && "text-(--semantic-color-feedback-warning)")} aria-hidden />
      <span>
        {shared && <b className="font-semibold">共用内容。</b>}
        {hit.length === 0
          ? `${verb}${shared ? "全部站点" : countries(markets)}，现在还没有接入这些国家的店。`
          : `${verb}${countries(hit.map((s) => s.market))} ${hit.length} 个国家的 ${shops} 家店${others.length > 0 && others.length < hit.length ? `，其中${countries(others)}不在你的负责范围里` : ""}。`}
      </span>
    </p>
  );
}

/** 两份适用站点合起来 */
export const joinMarkets = (...lists: KnowledgeMarket[][]): KnowledgeMarket[] => {
  const all = [...new Set(lists.flat())];
  return all.includes("ALL") ? ["ALL"] : all;
};
