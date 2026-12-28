"use client";

// 「报告与分享」面板（PAGE-VOC，voc2 方案 §4.1、§8）：右侧抽屉，定期出的报告和发出去的链接收在一处。
// 清单自上而下：周简报存档、月报、突增专题、已分享的链接。
// 「规则与推送」是另一个抽屉（RulesSheet）：怎么判突增、推送规则、团队与对接人、分类与清单（对接人与分类的修改只有管理员能做）、全部口径。
// 地址带 ?topic=、?report=、?month= 时直接显示那一份（跟踪专题、突增专题、月报的内容不变），左上角回到清单。
import { ArrowLeftIcon, ChevronRightIcon, Share2Icon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { QUALITY_VOC_FOCUS_PER_WEEK } from "@/contracts/quality";
import { VOC_SPIKE, VOC_TEAMS, VOC_TEAM_LABEL, type VocTeam } from "@/contracts/voc";
import { VOC_CONTACT_MAX, VOC_REVIEW, VOC_REVIEW_PLAIN, vocTeamContactsBody, type VocTeamContact } from "@/contracts/voc-v2";
import { errorText } from "@/lib/api";
import { ClusterDialog } from "./cluster-dialog";
import { FeatureCatalogDialog } from "./product-facets";
import { MonthlyListPanel, MonthlyReportPanel, useMonthParam } from "./monthly-panel";
import { SharesPanel } from "./shares-panel";
import { SpikeReportPanel } from "./spike-report";
import { SpikeReportsPanel, useReportParam } from "./spike-reports-panel";
import { TopicReportPanel } from "./topic-report";
import type { VocCtx } from "./voc-ctx";
import { useBrief, useFacets, useSaveTeamContacts, useTeamContacts } from "./voc-data";
import { weekRange } from "./voc-lib";
import { PanelHead, STACKED_GROUP } from "./voc-parts";
import { dateText } from "./voc-range";

/** 周简报存档先列这么多周，其余点「更早的」展开 */
const WEEKS_SHOWN = 6;
const NOTE_MAX = 100;

export function ReportsSheet({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const open = params.panel === "reports";
  return (
    <Sheet open={open} onOpenChange={(o) => !o && params.closePanel()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-3xl">{open && <Body ctx={ctx} />}</SheetContent>
    </Sheet>
  );
}

function Body({ ctx }: { ctx: VocCtx }) {
  const { params, tz, isAdmin } = ctx;
  const { report } = useReportParam();
  const { month } = useMonthParam();
  const topic = params.topic;
  const one = month ? "月报" : report ? "突增专题" : topic ? "持续关注的报告" : null;
  return (
    <>
      <SheetHeader className="border-b border-border pr-12 md:pl-5">
        {one && (
          <Button variant="ghost" size="sm" className="-ml-2 self-start text-muted-foreground" onClick={params.showPanelList}>
            <ArrowLeftIcon />
            全部报告
          </Button>
        )}
        <SheetTitle>{one ?? "报告与分享"}</SheetTitle>
        <SheetDescription>{one ? "下面是这一份的完整内容。" : "每周的结论、月报、专题分析和发出去的链接都收在这里。"}</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-5">
        {month ? (
          <MonthlyReportPanel key={month} month={month} />
        ) : report ? (
          <SpikeReportPanel key={report} id={report} tz={tz} />
        ) : topic ? (
          <TopicReportPanel key={topic} id={topic} tz={tz} range={null} onClearRange={() => {}} onShare={(t) => ctx.openShare({ kind: "topic", topic: t, scope: `${t.target.label}，${t.fromWeek} 起`, dated: false })} />
        ) : (
          <div className="[&_thead_th]:h-9 [&_thead_th]:text-xs [&_thead_th]:font-medium">
            <BriefArchive ctx={ctx} />
            <MonthlyListPanel selected={null} onSelect={(m) => params.openPanel("reports", { month: m })} />
            <SpikeReportsPanel selected={null} onSelect={(id) => params.openPanel("reports", { report: id })} />
            <SharesPanel tz={tz} isAdmin={isAdmin} />
          </div>
        )}
      </div>
    </>
  );
}

/** 规则与推送：怎么判、怎么推、交给谁、分类怎么管，口径入口放最后 */
export function RulesSheet({ ctx }: { ctx: VocCtx }) {
  const { params, isAdmin } = ctx;
  const open = params.panel === "rules";
  return (
    <Sheet open={open} onOpenChange={(o) => !o && params.closePanel()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b border-border pr-12 md:pl-5">
          <SheetTitle>规则与推送</SheetTitle>
          <SheetDescription>突增怎么判、什么会推给谁、每个团队找谁，都写在这里。</SheetDescription>
        </SheetHeader>
        {open && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-5">
            <JudgeRules onMetrics={() => params.openPanel("metrics")} />
            <PushRules isAdmin={isAdmin} />
            <TeamContacts isAdmin={isAdmin} />
            {isAdmin && <Catalogs ctx={ctx} />}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** 突增、回看怎么判：数字都取自同一份常量 */
function JudgeRules({ onMetrics }: { onMetrics: () => void }) {
  return (
    <section aria-label="怎么判" className={STACKED_GROUP}>
      <PanelHead title="怎么判" description="规则对所有店铺一样，不能单独改。">
        <Button variant="outline" size="sm" onClick={onMetrics}>
          看全部口径
        </Button>
      </PanelHead>
      <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm text-pretty marker:text-muted-foreground">
        <li>
          突增：这一周的问题率达到平时的 {VOC_SPIKE.multiple} 倍，并且不少于 {VOC_SPIKE.minCount} 段。平时是前 {VOC_SPIKE.baseline} 个整周的平均。只有一周达到是「观察中」，连续 {VOC_SPIKE.confirm} 周是「确认突增」。
        </li>
        <li>样本少：不到 {VOC_SPIKE.minCount} 段的数字变灰，不写结论，也不进每页最上面的三条。</li>
        <li>突增的事解决后满 {VOC_REVIEW.weeks} 个整周回看：回到平时的 {VOC_REVIEW.effectiveMultiple} 倍以内算有用。</li>
        <li>
          需求、场景、竞品这类转来的事，解决后拿前后各 {VOC_REVIEW.weeks} 个整周的同一个数比：段数少了 {VOC_REVIEW_PLAIN.lessBy * 100}% 以上，或比例高了 {VOC_REVIEW_PLAIN.upPp} 个百分点以上，算有用；否则写「没有明显变化」。
        </li>
      </ul>
    </section>
  );
}

/** 周简报存档：有数据的完整周，新的在前；点一周回到「本周」视图看那一周，旁边可以直接分享 */
function BriefArchive({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const brief = useBrief(params.week, params.weekQuery);
  const [all, setAll] = useState(false);
  const weeks = brief.data?.weeks ?? [];
  const shown = all ? weeks : weeks.slice(0, WEEKS_SHOWN);
  return (
    <section aria-label="周简报存档" className={STACKED_GROUP}>
      <PanelHead title="周简报存档" description="每周一自动出上一周的结论和最该处理的三件事。" />
      {brief.isError && !brief.data ? (
        <ErrorState error={brief.error} onRetry={() => brief.refetch()} />
      ) : !brief.data ? (
        <LoadingRows rows={3} />
      ) : weeks.length === 0 ? (
        <p className="text-sm text-pretty text-muted-foreground">还没有周简报。有了已提取问题的会话后，下一个周一会出第一份。</p>
      ) : (
        <>
          <ul className="-mx-2 flex flex-col gap-1" aria-label="周简报存档">
            {shown.map((w) => {
              const text = dateText(weekRange(w));
              return (
                <li key={w} className="flex min-w-0 items-center gap-1">
                  <button type="button" onClick={() => params.leavePanel({ view: "week", week: w })} aria-label={`看 ${text} 这周的周简报`} className="state-layer focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2.5 text-left">
                    <span className="min-w-0 truncate text-sm font-medium tabular-nums">{text} 这周</span>
                    {w === params.week && params.view === "week" && (
                      <Badge variant="secondary" className="shrink-0">
                        正在看
                      </Badge>
                    )}
                    <ChevronRightIcon aria-hidden className="ms-auto size-4 shrink-0 text-(--semantic-color-text-secondary)" />
                  </button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`分享 ${text} 这周的周简报`} onClick={() => ctx.openShare({ kind: "brief", week: w, team: null })}>
                        <Share2Icon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>分享这周的周简报</TooltipContent>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
          {!all && weeks.length > WEEKS_SHOWN && (
            <Button variant="ghost" size="sm" className="mt-1 -ml-2 text-muted-foreground" onClick={() => setAll(true)}>
              更早的 {weeks.length - WEEKS_SHOWN} 周
            </Button>
          )}
        </>
      )}
    </section>
  );
}

/** 团队与对接人：每个团队在品牌方那边找谁，新建的事项默认带上；管理员能改，组长只看 */
function TeamContacts({ isAdmin }: { isAdmin: boolean }) {
  const q = useTeamContacts();
  return (
    <section aria-label="团队与对接人" className={STACKED_GROUP}>
      <PanelHead title="团队与对接人" description="每个团队在品牌方那边找谁。新建的事项默认带上这里的对接人，已有的事项不变。" />
      {q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <LoadingRows rows={4} />
      ) : isAdmin ? (
        <ContactsForm initial={q.data.items} />
      ) : (
        <>
          <dl className="grid grid-cols-[5em_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            {VOC_TEAMS.map((t) => {
              const c = q.data.items.find((x) => x.team === t);
              return (
                <div key={t} className="contents">
                  <dt className="text-muted-foreground">{VOC_TEAM_LABEL[t]}</dt>
                  <dd className="[overflow-wrap:anywhere]">
                    {c?.name ?? <span className="text-muted-foreground">没填</span>}
                    {c?.note && <span className="text-muted-foreground">（{c.note}）</span>}
                  </dd>
                </div>
              );
            })}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">对接人由管理员维护。</p>
        </>
      )}
    </section>
  );
}

/** 推送规则（REQ-OPS-002、任务 voc.weekly）：什么会推、推给谁、质检为什么会多抽，组长在页面上就能看到 */
function PushRules({ isAdmin }: { isAdmin: boolean }) {
  return (
    <section aria-label="推送规则" className={STACKED_GROUP}>
      <PanelHead title="推送规则" description="每周一商户当地 9 点判定上一周，按下面的规则推送。规则固定，只有飞书那一项能开关。" />
      <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm text-pretty marker:text-muted-foreground">
        <li>只推确认突增（连续 {VOC_SPIKE.confirm} 周达到），每商户每周只推一次。</li>
        <li>负责范围里有这条突增、能看买家之声的成员收到站内通知，通知里写明交给哪个团队和对接人。产品、市场、运营团队没有账号，由收到通知的人发专题分析或分享链接给对接人。</li>
        <li>观察中（只有一周达到）不推送，也不交质检加抽；下周再达到就转为确认。</li>
        <li>确认突增的会话交质检加抽，每商户每周最多 {QUALITY_VOC_FOCUS_PER_WEEK} 段。加抽只用来找问题，不算合格率，所以那一周质检抽样会比平时多。</li>
        <li>
          接了飞书、设了默认群，并且管理员打开「每周一买家之声突增推送」时，再往默认群发一张周简报卡。这个开关每商户一个，默认关
          {isAdmin ? (
            <>
              ，在
              <Link href="/settings/notify" className="focus-ring mx-0.5 rounded-sm link-underline hover:text-foreground">
                通知设置
              </Link>
              里改。
            </>
          ) : (
            "，由管理员在通知设置里改。"
          )}
        </li>
        <li>没有买家之声权限的成员看不到这里，也不收这些推送。</li>
      </ul>
    </section>
  );
}

type ContactDraft = Record<VocTeam, { name: string; note: string }>;
const draftOf = (items: VocTeamContact[]) => Object.fromEntries(VOC_TEAMS.map((t) => [t, { name: items.find((x) => x.team === t)?.name ?? "", note: items.find((x) => x.team === t)?.note ?? "" }])) as ContactDraft;

function ContactsForm({ initial }: { initial: VocTeamContact[] }) {
  const save = useSaveTeamContacts();
  const [saved, setSaved] = useState(() => draftOf(initial));
  const [draft, setDraft] = useState(saved);
  const [errors, setErrors] = useState<Partial<Record<VocTeam, string>>>({});
  const dirty = VOC_TEAMS.some((t) => draft[t].name.trim() !== saved[t].name || draft[t].note.trim() !== saved[t].note);
  const set = (t: VocTeam, patch: Partial<{ name: string; note: string }>) => {
    setDraft((d) => ({ ...d, [t]: { ...d[t], ...patch } }));
    if (errors[t]) setErrors((e) => ({ ...e, [t]: undefined }));
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending || !dirty) return;
    const body = { items: VOC_TEAMS.map((t) => ({ team: t, name: draft[t].name.trim() || null, note: draft[t].note.trim() || null })) };
    const r = vocTeamContactsBody.safeParse(body);
    if (!r.success) {
      const found: Partial<Record<VocTeam, string>> = {};
      for (const i of r.error.issues) {
        const t = VOC_TEAMS[Number(i.path[1])];
        if (t) found[t] ??= i.path[2] === "name" ? `对接人最多 ${VOC_CONTACT_MAX} 个字` : `备注最多 ${NOTE_MAX} 个字`;
      }
      return setErrors(found);
    }
    save.mutate(r.data, {
      onSuccess: (data) => {
        const next = draftOf(data.items);
        setSaved(next);
        setDraft(next);
        toast.success("对接人已保存，之后新建的事项会带上。");
      },
      onError: (err) => toast.error(errorText(err)),
    });
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <div role="group" aria-label="各团队的对接人" className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-[5em_minmax(0,12rem)_minmax(0,1fr)] sm:items-start">
        {VOC_TEAMS.map((t) => (
          <div key={t} className="contents">
            <span id={`voc-contact-${t}`} className="text-sm font-medium sm:pt-1.5 sm:font-normal sm:text-muted-foreground">
              {VOC_TEAM_LABEL[t]}
            </span>
            <Input value={draft[t].name} autoComplete="off" placeholder="对接人，例如：张工" aria-label={`${VOC_TEAM_LABEL[t]}的对接人`} aria-invalid={Boolean(errors[t]) || undefined} aria-describedby={errors[t] ? `voc-contact-${t}-msg` : undefined} onChange={(e) => set(t, { name: e.target.value })} />
            <div className="flex min-w-0 flex-col gap-1 max-sm:mb-2">
              <Input value={draft[t].note} autoComplete="off" placeholder="备注，例如：固件问题找他" aria-label={`${VOC_TEAM_LABEL[t]}对接人的备注`} aria-invalid={Boolean(errors[t]) || undefined} onChange={(e) => set(t, { note: e.target.value })} />
              {errors[t] && (
                <p id={`voc-contact-${t}-msg`} role="alert" className="text-xs text-destructive">
                  {errors[t]}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!dirty || save.isPending}>
          {save.isPending && <Spinner />}
          保存对接人
        </Button>
        {dirty && !save.isPending && (
          <Button type="button" variant="ghost" size="sm" onClick={() => (setDraft(saved), setErrors({}))}>
            放弃修改
          </Button>
        )}
      </div>
    </form>
  );
}

/** 分类与清单（管理员）：功能清单、「其他」的聚类建议在这里直接打开；二级类别在一类问题的详情里就地维护，这里给入口 */
function Catalogs({ ctx }: { ctx: VocCtx }) {
  const { params } = ctx;
  const [clusters, setClusters] = useState(false);
  const [features, setFeatures] = useState(false);
  // 功能清单的内容跟在功能口碑那份数据里
  const facets = useFacets(params.query);
  const rows: Array<{ title: string; text: string; action: string; disabled?: boolean; run: () => void }> = [
    { title: "功能清单", text: "AI 认功能用的名单，按产品类目列，可以加、可以删。", action: "维护", disabled: !facets.data, run: () => setFeatures(true) },
    { title: "「其他」的聚类建议", text: "把归不进任何类别的会话按说的事分组，哪组该单独成类就建成新的问题类别。", action: "看建议", run: () => setClusters(true) },
    { title: "二级类别", text: "一类问题往下再分几种。在售后页「哪里变了」里点开一类，在详情的「拆开看」里加。", action: "去维护", run: () => params.leavePanel({ view: "after", at: "a-change" }) },
  ];
  return (
    <section aria-label="分类与清单" className={STACKED_GROUP}>
      <PanelHead title="分类与清单" description="只有管理员能改。改动只影响之后提取的会话，已提取的不重算。" />
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.title} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-sm font-medium">{r.title}</p>
              <p className="type-note text-pretty">{r.text}</p>
            </div>
            <Button variant="outline" size="sm" disabled={r.disabled} onClick={r.run}>
              {r.action}
            </Button>
          </li>
        ))}
      </ul>
      <ClusterDialog open={clusters} onOpenChange={setClusters} query={params.query} canManage />
      {facets.data && <FeatureCatalogDialog f={facets.data} open={features} onOpenChange={setFeatures} />}
    </section>
  );
}
