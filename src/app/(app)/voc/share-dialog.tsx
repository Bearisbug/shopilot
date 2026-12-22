"use client";

// 分享（FLOW-VOC、REQ-OPS-002）：生成一个免登录的分享网页。周简报、汇总、月报在分享时定格，跟踪专题每次打开按最新数据重算，突增专题照专题生成时的数字。
// 周简报可以出全部团队的一版，也可以只出某个团队的一版（只含交给这个团队的事项）。
// 这里填的名称只用在本商户的「已分享」列表里，分享网页的标题按类型固定生成，不显示这个名称和专题标题。
// 「发给谁」只做记录（突增专题默认选负责团队），链接由分享人自己发；生成前在「他们看到的内容」里预览分享网页上的主要内容。
// 创建走 POST /api/v1/voc/shares（201），成功后显示链接与复制按钮，「已分享」列表随之刷新。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, ExternalLinkIcon, LinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { BriefText } from "@/components/voc/brief-content";
import { AdviceList, MASKED_TEXT, conclusion, ofName, permille } from "@/components/voc/spike-report-content";
import { charCount } from "@/contracts/reception";
import {
  VOC_SHARE_FACETS,
  VOC_SHARE_QUOTES,
  VOC_SHARE_TO,
  VOC_SHARE_TO_LABEL,
  VOC_SPIKE,
  VOC_TEAMS,
  VOC_TEAM_LABEL,
  VOC_TITLE_MAX,
  VOC_TOP_RATES,
  vocShareBody,
  type VocOverview,
  type VocQuery,
  type VocShare,
  type VocShareBody,
  type VocShareTo,
  type VocSpikeReport,
  type VocTeam,
  type VocTopic,
} from "@/contracts/voc";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { num } from "../dashboard/dashboard-lib";
import { useBrief } from "./voc-data";
import { SpikeTag } from "./voc-parts";
import { TEAM_FILTER_LABEL, namesOf, overviewQs, weekRange } from "./voc-lib";
import { dateText } from "./voc-range";

/**
 * 分享什么：当前筛选下的汇总（period 是时段，用作默认名称）、一个跟踪专题、一份突增专题、一个月的月报，或一周的周简报（week 是那周周一，team 是先选好的团队版）；
 * scope 是给分享人看的一句范围说明；dated 是页面上正按日期看专题
 */
export type ShareTarget =
  | { kind: "summary"; query: VocQuery; period: string; scope: string }
  | { kind: "topic"; topic: VocTopic; scope: string; dated: boolean }
  | { kind: "spike"; report: VocSpikeReport }
  | { kind: "monthly"; month: string }
  | { kind: "brief"; week: string; team: VocTeam | null };

export async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    toast.success("已复制分享链接");
  } catch {
    toast.error("浏览器没有允许复制，请手动选中链接复制");
  }
}

export function ShareDialog({ target, open, onOpenChange }: { target: ShareTarget | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">{target && <ShareBody target={target} close={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function defaultTitle(t: ShareTarget): string {
  const s = t.kind === "summary" ? `买家之声 · ${t.period}` : t.kind === "topic" ? t.topic.title : t.kind === "monthly" ? `买家之声 ${t.month} 月报` : t.kind === "brief" ? `买家之声周简报 · ${t.week.slice(5)} 那周` : t.report.title;
  return Array.from(s).slice(0, VOC_TITLE_MAX).join("");
}

/** 这个团队在「发给谁」里有没有对应的一项（客服组长没有） */
const toOf = (team: VocTeam): VocShareTo[] => ((VOC_SHARE_TO as readonly string[]).includes(team) ? [team as VocShareTo] : []);

/** 默认发给谁：突增专题和团队版周简报选那个团队（客服组长那类不预选），其余选产品、市场 */
function defaultTo(t: ShareTarget): VocShareTo[] {
  if (t.kind === "spike") return toOf(t.report.team);
  if (t.kind === "brief" && t.team) return toOf(t.team);
  return ["product", "market"];
}

const ALL_TEAMS = "all";

const TO_EMPTY = "选一个要发给的团队";

function ShareBody({ target, close }: { target: ShareTarget; close: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(() => defaultTitle(target));
  const [to, setTo] = useState<VocShareTo[]>(() => defaultTo(target));
  /** 周简报出哪一版：null 是全部团队 */
  const [team, setTeam] = useState<VocTeam | null>(target.kind === "brief" ? target.team : null);
  const [error, setError] = useState<string>();
  const [toError, setToError] = useState<string>();
  const [key, setKey] = useState(newKey);
  const [made, setMade] = useState<VocShare | null>(null);
  const toBody = (t: string): VocShareBody =>
    target.kind === "summary"
      ? {
          kind: "summary",
          title: t,
          recipients: to,
          weeks: target.query.weeks,
          productIds: target.query.productIds,
          market: target.query.market,
          ...(target.query.from && target.query.to ? { from: target.query.from, to: target.query.to } : {}),
        }
      : target.kind === "topic"
        ? { kind: "topic", title: t, recipients: to, topicId: target.topic.id }
        : target.kind === "monthly"
          ? { kind: "monthly", title: t, recipients: to, month: target.month }
          : target.kind === "brief"
            ? { kind: "brief", title: t, recipients: to, week: target.week, ...(team ? { team } : {}) }
            : { kind: "spike", title: t, recipients: to, reportId: target.report.id };
  const check = (t: string) => {
    const r = vocShareBody.safeParse(toBody(t));
    return r.success ? undefined : (r.error.issues.find((i) => i.path[0] === "title")?.message ?? r.error.issues.find((i) => i.path[0] !== "recipients")?.message);
  };

  const create = useMutation({
    mutationFn: (body: VocShareBody) => api.post<VocShare>("/api/v1/voc/shares", body, key),
    onSuccess: (s) => {
      setMade(s);
      qc.invalidateQueries({ queryKey: ["voc", "shares"] });
    },
    onError: (e) => {
      setKey(newKey());
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      if (fields?.title) setError(fields.title);
      else if (fields?.recipients) setToError(fields.recipients);
      else toast.error(errorText(e));
    },
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    const msg = check(title);
    // 客服团队版在「发给谁」里没有对应的一项，可以不选
    const toMsg = to.length || (target.kind === "brief" && team === "cs") ? undefined : TO_EMPTY;
    setError(msg);
    setToError(toMsg);
    if (msg || toMsg) return;
    create.mutate(toBody(title.trim()));
  };

  if (made)
    return (
      <>
        <DialogHeader>
          <DialogTitle>分享链接已生成</DialogTitle>
          <DialogDescription>
            把链接发给{to.length ? to.map((x) => VOC_SHARE_TO_LABEL[x]).join("、") : "对方"}，打开就能看，不用登录；要 PDF 在网页上导出。不想再给人看时，到「报告与分享」里停止分享，停止后链接打不开。
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="voc-share-link">分享链接</FieldLabel>
          <div className="flex flex-wrap gap-2">
            <Input id="voc-share-link" readOnly value={made.url} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 basis-48" />
            <Button variant="outline" onClick={() => copyLink(made.url)}>
              <CopyIcon />
              复制
            </Button>
          </div>
        </Field>
        <DialogFooter>
          <Button asChild variant="outline">
            <a href={made.url} target="_blank" rel="noopener noreferrer">
              <ExternalLinkIcon />
              打开分享网页
            </a>
          </Button>
          <Button onClick={close}>完成</Button>
        </DialogFooter>
      </>
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{target.kind === "summary" ? "分享汇总" : target.kind === "topic" ? "分享这个专题" : target.kind === "monthly" ? "分享这份月报" : target.kind === "brief" ? "分享这周的周简报" : "分享这份专题分析"}</DialogTitle>
        <DialogDescription>
          {target.kind === "summary"
            ? `分享的是「${target.scope}」的汇总，内容在生成时定格，之后数据变了分享网页也不变。`
            : target.kind === "topic"
              ? `分享的是专题「${target.topic.title}」（${target.scope}），对方每次打开都按最新数据重算，范围是你生成链接时负责、并且现在仍负责的店铺。${target.dated ? "分享网页显示整个跟踪期，不按页面上选的时间截取。" : ""}`
              : target.kind === "monthly"
                ? `分享的是 ${target.month} 的月报，按你负责的店铺算，内容在生成链接时定格，之后纠错变了分享网页也不变。`
                : target.kind === "brief"
                  ? `分享的是 ${dateText(weekRange(target.week))} 这周的周简报，按你负责的店铺算，内容在生成链接时定格，之后数据变了分享网页也不变。`
                  : `分享的是「${target.report.title}」，数字停在专题生成时，之后数据变了也不变。`}
        </DialogDescription>
      </DialogHeader>
      <form id="voc-share" noValidate onSubmit={submit} className="flex flex-col gap-4">
        {target.kind === "brief" && (
          <Field>
            <FieldTitle id="voc-share-team-label">出哪一版</FieldTitle>
            <div>
              <ToggleGroup
                type="single"
                variant="segment"
                size="sm"
                value={team ?? ALL_TEAMS}
                onValueChange={(v) => {
                  if (!v) return;
                  const next = v === ALL_TEAMS ? null : (v as VocTeam);
                  setTeam(next);
                  // 「发给谁」跟着换成这个团队；全部团队版回到产品、市场
                  setTo(next ? toOf(next) : ["product", "market"]);
                  setToError(undefined);
                }}
                aria-labelledby="voc-share-team-label"
                aria-describedby="voc-share-team-msg"
              >
                <ToggleGroupItem value={ALL_TEAMS} className="px-3">
                  全部
                </ToggleGroupItem>
                {VOC_TEAMS.map((x) => (
                  <ToggleGroupItem key={x} value={x} className="px-3">
                    {TEAM_FILTER_LABEL[x]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <FieldDescription id="voc-share-team-msg">{team ? `${VOC_TEAM_LABEL[team]}这一版只含交给他们的事项，和跟他们有关的数。` : "全部团队的事项都在里面。只想给某个团队看和他们有关的，选那个团队。"}</FieldDescription>
          </Field>
        )}
        <Field data-invalid={Boolean(toError) || undefined}>
          <FieldTitle id="voc-share-to-label">发给谁</FieldTitle>
          <ToggleGroup
            type="multiple"
            variant="outline"
            value={to}
            onValueChange={(v) => {
              setTo(v as VocShareTo[]);
              if (toError && v.length) setToError(undefined);
            }}
            aria-labelledby="voc-share-to-label"
            aria-describedby="voc-share-to-msg"
            className="flex-wrap justify-start"
          >
            {VOC_SHARE_TO.map((x) => (
              <ToggleGroupItem key={x} value={x} className="px-3">
                {VOC_SHARE_TO_LABEL[x]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {toError ? <FieldError id="voc-share-to-msg">{toError}</FieldError> : <FieldDescription id="voc-share-to-msg">只用来记这份发给了谁；链接要你自己发到他们的群或邮箱。</FieldDescription>}
        </Field>
        <Field data-invalid={Boolean(error) || undefined}>
          <FieldLabel htmlFor="voc-share-title">分享名称</FieldLabel>
          <Input
            id="voc-share-title"
            value={title}
            autoComplete="off"
            aria-invalid={Boolean(error) || undefined}
            aria-describedby="voc-share-title-msg"
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(check(e.target.value));
            }}
          />
          {error ? (
            <FieldError id="voc-share-title-msg">{error}</FieldError>
          ) : (
            <FieldDescription id="voc-share-title-msg" className="tabular-nums">
              只在「已分享」列表里给本商户的人看，对方看不到；最多 {VOC_TITLE_MAX} 个字（已填 {charCount(title.trim())} 个）
            </FieldDescription>
          )}
        </Field>
        <section aria-labelledby="voc-share-preview" className="flex flex-col gap-2">
          <h3 id="voc-share-preview" className="text-sm font-medium">
            他们看到的内容
          </h3>
          <div className="rounded-(--semantic-radius-lg) bg-muted p-3 text-sm sm:p-4">
            <SharePreview target={target} team={team} />
          </div>
        </section>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-pretty text-muted-foreground marker:text-(--semantic-color-dashboard-pink-solid)">
          <li>拿到链接的人免登录就能打开；你可以随时停止分享，停止后链接打不开。</li>
          <li>{MASKED_TEXT}，不带会话链接；网页上不含买家、店铺、订单号、内部链接，也不含这里填的名称和专题标题。</li>
          <li>你被移出商户、停用或不再是组长、管理员时，链接按停止处理；负责的店铺变少后，汇总链接打不开，专题只算你还负责的店铺。</li>
        </ul>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" form="voc-share" aria-disabled={create.isPending || undefined}>
          {create.isPending ? <Spinner /> : <LinkIcon />}
          生成分享链接
        </Button>
      </DialogFooter>
    </>
  );
}

function SharePreview({ target, team }: { target: ShareTarget; /** 周简报出哪一版 */ team: VocTeam | null }) {
  if (target.kind === "summary") return <SummaryPreview query={target.query} scope={target.scope} />;
  if (target.kind === "topic")
    return (
      <p className="text-pretty">
        专题「{target.topic.title}」的逐周段数，问题类别、产品、市场的构成{target.topic.target.kind === "product" ? "，每周问题率和这周比上周" : ""}，买家拿它做什么、售前在问什么，功能口碑、买家想要的和拿来比的竞品，以及遮蔽后的买家原话。对方每次打开都是最新的数字。
      </p>
    );
  if (target.kind === "monthly")
    return (
      <p className="text-pretty">
        {target.month} 这个月对比上个月：买家拿它做什么、售前在问什么与问完下单的比例、功能口碑、买家想要的和拿来比的竞品，问题类别、产品、市场的段数，以及遮蔽后的买家原话。只有名称与数字。
      </p>
    );
  if (target.kind === "brief") return <BriefPreview week={target.week} team={team} />;
  const r = target.report;
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium [overflow-wrap:anywhere]">{r.title}</p>
      <p className="text-pretty tabular-nums">{conclusion(r.snapshot)}</p>
      {r.advice.length > 0 && <AdviceList advice={r.advice} />}
      <p className="text-xs text-muted-foreground tabular-nums">
        另附{r.snapshot.spike.productId === null && r.snapshot.products?.length ? "一起升的产品" : "趋势图"}
        {r.snapshot.concentration?.length ? "、集中在哪" : ""}
        {r.snapshot.quotes.length ? `和 ${r.snapshot.quotes.length} 条遮蔽后的买家原话` : ""}。
      </p>
    </div>
  );
}

/** 汇总预览：页面上同一份概览里会进分享的部分；概览没在缓存里时现取（只取不带洞察的那份） */
function SummaryPreview({ query, scope }: { query: VocQuery; scope: string }) {
  const qc = useQueryClient();
  const qs = overviewQs(query);
  const q = useQuery({
    queryKey: ["voc", "overview", qs],
    queryFn: async () => ({ qs, v: await api.get<VocOverview>(`/api/v1/voc?${qs}`) }),
    placeholderData: () => qc.getQueryData<{ qs: string; v: VocOverview }>(["voc", "overview", overviewQs(query, true)]),
  });
  if (q.isError && !q.data) return <p className="text-muted-foreground">预览没取到，不影响生成；生成后可以打开分享网页看。</p>;
  if (!q.data)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="sr-only">预览加载中</span>
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  const d = q.data.v;
  const n = namesOf(d);
  const spikeName = (categoryId: string, productId: string | null) => ofName(productId === null ? "全部产品" : n.product(productId), n.category(categoryId));
  const cats = [...d.categories].filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  const top = (d.topRates ?? []).slice(0, VOC_TOP_RATES);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="font-medium [overflow-wrap:anywhere]">{scope}</p>
        <p className="text-muted-foreground tabular-nums">
          买家来问客服的会话 {num(d.totals.segments)} 段{d.totals.prevSegments !== null && `，此前同长时段 ${num(d.totals.prevSegments)} 段`}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <p className="font-medium">突增{d.spikeWeek && <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">按 {d.spikeWeek} 那周判</span>}</p>
        {d.spikes.length ? (
          <ul className="flex flex-col gap-1">
            {d.spikes.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <SpikeTag state={s.state} />
                <span className="[overflow-wrap:anywhere]">{spikeName(s.categoryId, s.productId)}</span>
                <span className="text-muted-foreground tabular-nums">
                  {s.basis === "rate" && s.rate !== null && s.baseRate !== null ? `${permille(s.rate)}‰，前 ${VOC_SPIKE.baseline} 周平均 ${permille(s.baseRate)}‰` : `${num(s.count)} 段，前 ${VOC_SPIKE.baseline} 周平均 ${permille(s.base)} 段`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">那周没有突增。</p>
        )}
      </div>
      {top.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="font-medium">问题率最高的 {top.length} 项</p>
          <ol className="flex flex-col gap-0.5">
            {top.map((r) => (
              <li key={`${r.productId}:${r.categoryId}`} className="flex flex-wrap gap-x-2">
                <span className="[overflow-wrap:anywhere]">
                  {n.product(r.productId)} · {n.category(r.categoryId)}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {permille(r.rate)}‰（{num(r.count)} 段）
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {cats.length > 0 && (
        <p className="text-pretty tabular-nums">
          <span className="font-medium">问题类别逐周表：</span>
          {cats
            .slice(0, 5)
            .map((c) => `${n.category(c.categoryId)} ${num(c.total)} 段`)
            .join("、")}
          {cats.length > 5 ? ` 等 ${cats.length} 类` : ""}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        另有买家想要的功能与拿来比的竞品各前 {VOC_SHARE_FACETS} 项、产品与市场两张表，并附 {VOC_SHARE_QUOTES} 条遮蔽后的买家原话。
      </p>
    </div>
  );
}

/** 周简报预览：这一版的结论、要点和列进去的几件事；取的是页面上同一份周简报（按团队筛过） */
function BriefPreview({ week, team }: { week: string; team: VocTeam | null }) {
  const q = useBrief(week, { weeks: 1, ...(team ? { team } : {}) });
  if (q.isError && !q.data) return <p className="text-muted-foreground">预览没取到，不影响生成；生成后可以打开分享网页看。</p>;
  if (!q.data || q.isPlaceholderData)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="sr-only">预览加载中</span>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  const { facts, text } = q.data;
  return (
    <div className="flex flex-col gap-3">
      <BriefText text={text} refs={facts.refs} />
      <div className="flex flex-col gap-1">
        <p className="font-medium tabular-nums">{facts.top.length ? `最该处理的 ${facts.top.length} 件事` : "最该处理的事"}</p>
        {facts.top.length ? (
          <ol className="flex flex-col gap-0.5">
            {facts.top.map((x) => (
              <li key={x.ref} className="flex flex-wrap gap-x-2">
                <span className="[overflow-wrap:anywhere]">{x.item.title}</span>
                <span className="text-muted-foreground">交给{VOC_TEAM_LABEL[x.item.team]}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">{team ? `这周没有交给${VOC_TEAM_LABEL[team]}的事项。` : "上周没有需要处理的突增，也没有持续偏高的问题。"}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">另有四个关键数、变化最大的、买家想要的与售前卡在哪，每件事附一句遮蔽后的买家原话。</p>
    </div>
  );
}
