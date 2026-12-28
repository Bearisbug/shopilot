"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, EyeOffIcon, KeyRoundIcon, MessageSquareOffIcon, PackageXIcon, PlusIcon, RefreshCwIcon, StethoscopeIcon, StoreIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { OAuthReason, ShopsResponse } from "@/contracts/shops";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { Facts } from "@/components/common/facts";
import { MoreMenu } from "@/components/common/more-menu";
import { PlatformBadge } from "@/components/common/platform-badge";
import { Prop, PropGrid } from "@/components/common/prop-grid";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, LoadingRows, PageHeader, PageScroll, Panel, PanelHeader } from "@/components/shell/page";
import { CopyValue, PlatformMark } from "./connect/connect-ui";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorText } from "@/lib/api";
import { inTz, kpiValue, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ShopDrawer } from "./shop-drawer";
import { DisconnectDialog, ReauthDialog, RotateKeyDialog } from "./shops-dialogs";
import { DiagnoseList, metricText, MODE_LABEL, PERIODS, rateSub, rateText, ShopRating, StatusText, useDiagnose, useOpenDialog, useQueryParam } from "./shop-ui";

/** 续期没成功的原因，按平台授权回跳带回来的代码 */
const RENEW_ERROR: Record<OAuthReason, string> = {
  state_invalid: "授权链接已过期：5 分钟内有效，而且只能用一次。重新点「续期授权」。",
  secret_or_redirect_mismatch: "应用密钥错误或 Redirect URL 不一致，请管理员检查平台应用。",
  sub_account: "用的是店铺子账号或单店授权。换开店时的主账号登录 Shopee，再续期一次。",
  denied: "在平台授权页点了拒绝。需要时重新点「续期授权」并确认。",
  shop_limit: "店铺数超过套餐上限，请管理员处理。",
  platform_error: "平台返回错误，或授权的不是这家店。稍后用这家店的账号再试一次。",
};

const PLATFORM_LABEL = { shopee: "Shopee", tiktok: "TikTok Shop" } as const;
const PLATFORM_SHORT = { shopee: "Shopee", tiktok: "TikTok" } as const;

export function ShopsClient({ me }: { me: Me }) {
  const [period, setPeriod] = useQueryParam("period", "7d");
  const [platform, setPlatform] = useQueryParam("platform", "all");
  const [status, setStatus] = useQueryParam("status", "all");
  const [shopParam, setShop] = useQueryParam("shop", "");
  const params = useSearchParams();
  const router = useRouter();
  const openDialog = useOpenDialog();
  const colors = useBrandColors();
  const diagnose = useDiagnose();

  // 只按周期取全量；平台、状态筛选在前端做（规则同 API-SHOP-001），页头的店铺数与断开数保持全局值
  const data = useQuery({
    queryKey: ["shops", period],
    queryFn: () => api.get<ShopsResponse>(`/api/v1/shops?period=${period}`),
  });

  // 从平台续期回来（API-SHOP-005 302 带 renewed=1）：提示一次后去掉参数；固定 id 防止重复弹出
  const renewed = params.get("renewed");
  useEffect(() => {
    if (!renewed) return;
    toast.success("授权已续期，店铺恢复收发", { id: "shop-renewed" });
    const next = new URLSearchParams(params.toString());
    next.delete("renewed");
    router.replace(`/shops?${next.toString()}`, { scroll: false });
  }, [renewed, params, router]);

  // 续期没成功（API-SHOP-005 302 带 renewError=原因）：同样提示一次
  const renewError = params.get("renewError");
  useEffect(() => {
    if (!renewError) return;
    toast.error("授权没有续期成功", { id: "shop-renew-error", description: RENEW_ERROR[renewError as OAuthReason] ?? RENEW_ERROR.platform_error, duration: 10_000 });
    const next = new URLSearchParams(params.toString());
    next.delete("renewError");
    router.replace(`/shops?${next.toString()}`, { scroll: false });
  }, [renewError, params, router]);

  const manage = me.active.permissions.includes("shops.manage");
  const d = data.data;
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? "近 7 天";
  const items = (d?.items ?? []).filter(
    (s) =>
      (platform === "all" || s.platform === platform) &&
      (status === "all" || (status === "attention" ? s.status !== "disconnected" && s.issues.length > 0 : s.status === "connected" && s.issues.length === 0)),
  );
  const liveCount = d?.items.filter((s) => s.status !== "disconnected").length ?? 0;
  const disconnectedCount = d?.items.filter((s) => s.status === "disconnected").length ?? 0;
  // 图表与上方最低回复率同一口径：筛选后、未断开、有回复率的店
  const rated = items.filter((s) => s.status !== "disconnected" && typeof s.metrics?.responseRate === "number");
  const lowest = rated.reduce<(typeof rated)[number] | null>((lo, s) => (!lo || Number(s.metrics!.responseRate) < Number(lo.metrics!.responseRate) ? s : lo), null);
  // 横轴短名：站点（同平台同站点多家店时带序号），前面加平台
  const marketName = (s: (typeof rated)[number]) => {
    const same = rated.filter((x) => x.platform === s.platform && x.market === s.market);
    return same.length > 1 ? `${s.market} ${same.indexOf(s) + 1}` : s.market;
  };
  // 窄屏柱子窄：依次试「平台 站点」一行、拆两行、只写站点（平台看图例）、站点拆两行，取每根柱子都放得下的第一种（宽度由 canvas 实测）
  const axisLabels = (fits: (text: string) => boolean): Array<string | string[]> => {
    const tiers = [
      rated.map((s) => `${PLATFORM_SHORT[s.platform]} ${marketName(s)}`),
      rated.map((s) => [PLATFORM_SHORT[s.platform], ...marketName(s).split(" ")]),
      rated.map((s) => marketName(s)),
      rated.map((s) => marketName(s).split(" ")),
    ];
    return tiers.find((t) => t.every((l) => (Array.isArray(l) ? l : [l]).every(fits))) ?? tiers[tiers.length - 1];
  };
  const needShopee = d?.items.filter((s) => s.platform === "shopee" && s.status !== "disconnected" && s.caps.piiMasked) ?? [];
  const needTiktok = d?.items.filter((s) => s.platform === "tiktok" && s.status !== "disconnected" && !s.caps.productScope) ?? [];
  const needChat = d?.items.filter((s) => s.status === "connected" && !s.caps.chat) ?? [];
  const runDiagnose = () => diagnose.mutate(undefined, { onError: (e) => toast.error(errorText(e)) });

  return (
    <PageScroll>
      {manage && (
        <PageActions>
          <Button asChild data-tour="shops-connect">
            <Link href="/shops/connect">
              <PlusIcon />
              接入平台应用
            </Link>
          </Button>
        </PageActions>
      )}
      <PageHeader
        title="店铺与连接"
        facts={
          d ? (
            <Facts
              items={[
                me.active.merchantName,
                manage && `${d.apps.length} 个平台应用`,
                `${d.summary.total} 家店（Shopee ${d.summary.byPlatform.shopee}，TikTok Shop ${d.summary.byPlatform.tiktok}）`,
                disconnectedCount ? `另有 ${disconnectedCount} 家已断开` : null,
                d.summary.metricsAt ? `指标更新于 ${inTz(d.summary.metricsAt, me.active.timezone)}` : null,
              ]}
            />
          ) : (
            " "
          )
        }
      />
      {data.isError ? (
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      ) : !d ? (
        <LoadingRows />
      ) : d.summary.total === 0 && d.items.length === 0 ? (
        <EmptyState
            size="page"
            icon={StoreIcon}
            title={manage ? "还没有接入店铺" : "你还没有负责的店铺"}
            description={manage ? "先在 Shopee 或 TikTok Shop 建一个应用，再把店铺授权给 Shopilot；接入后买家消息进工作台。" : "请管理员在「团队与权限」给你分配店铺。"}
            action={
              manage && (
                <Button asChild variant="outline">
                  <Link href="/shops/connect">去接入平台应用</Link>
                </Button>
              )
            }
          />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Panel>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  {lowest ? (
                    <>
                      <p className="text-[1.875rem] leading-tight font-semibold tabular-nums">{rateText(lowest.metrics)}</p>
                      <p className="text-sm text-balance text-muted-foreground">
                        最低平台回复率 · {lowest.name}（{PLATFORM_LABEL[lowest.platform]}）{platform !== "all" || status !== "all" ? " · 筛选条件下" : ""}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="type-section-title">店铺概况</p>
                      <p className="mt-0.5 text-sm text-balance text-muted-foreground">{items.length === 0 ? "筛选条件下没有店铺，清除筛选后再看。" : "平台回复率还没有数据，接入后每小时同步一次。"}</p>
                    </>
                  )}
                </div>
                <Select value={period} onValueChange={(v) => setPeriod(v)}>
                  <SelectTrigger size="sm" aria-label="指标周期">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PERIODS.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {/* 三项统计并成一个属性块：标签在上、数在下，列之间只靠留白 */}
              <PropGrid cols={3} className="mt-group border-t border-line pt-group">
                <Prop label="授权有效" numeric>
                  <span className="text-xl font-semibold">
                    {d.summary.authValid} / {d.summary.total}
                  </span>{" "}
                  <span className="font-medium">家</span>
                  <span className="mt-0.5 block type-note">
                    {(["shopee", "tiktok"] as const)
                      .map((p) => ({ p, at: d.items.filter((s) => s.platform === p && s.status !== "disconnected" && s.authExpiresAt).map((s) => s.authExpiresAt!).sort()[0] }))
                      .filter((x) => x.at)
                      .map((x) => `${PLATFORM_LABEL[x.p]} 最早到期 ${inTz(x.at, me.active.timezone, "yyyy-MM-dd")}`)
                      .join("；") || "—"}
                  </span>
                </Prop>
                <Prop label="需处理" numeric>
                  <span className="text-xl font-semibold">{d.summary.attention}</span> <span className="font-medium">家店</span>
                  {d.summary.attentionText.length > 0 && (
                    <span className="mt-0.5 flex items-start gap-1 text-xs text-(--semantic-color-feedback-warning)">
                      <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                      {d.summary.attentionText.join(" · ")}
                    </span>
                  )}
                </Prop>
                <Prop label="今日入站" numeric>
                  <span className="text-xl font-semibold">{d.summary.todayInbound}</span> <span className="font-medium">段</span>
                  <span className="mt-0.5 block type-note">{d.summary.lastInbound ? `最近 ${relative(d.summary.lastInbound.at)} · ${d.summary.lastInbound.shopName}` : "还没有入站消息"}</span>
                </Prop>
              </PropGrid>
              {rated.length > 0 && colors && (
                <div className="mt-group border-t border-line pt-group">
                  <BrandChart
                    type="bar"
                    height={220}
                    label={`各店平台回复率（${periodLabel}，Shopee 为当期值）：${rated.map((s) => `${s.name} ${rateText(s.metrics)}`).join("，")}`}
                    data={{
                      labels: rated.map((s) => s.name),
                      datasets: (["shopee", "tiktok"] as const)
                        .filter((p) => rated.some((s) => s.platform === p))
                        .map((p, i) => ({
                          label: PLATFORM_LABEL[p],
                          data: rated.map((s) => (s.platform === p ? Number(s.metrics!.responseRate) : null)),
                          backgroundColor: i === 0 ? stripes(colors.series[0], colors.surface) : colors.series[1],
                          skipNull: true,
                        })),
                    }}
                    options={{
                      plugins: { legend: { display: true, position: "top", align: "end" } },
                      scales: {
                        x: {
                          grid: { display: false },
                          border: { display: false },
                          // 每根柱子都标短名，放不下时逐级收短（见 axisLabels）；tooltip 仍是店铺全名
                          ticks: {
                            color: colors.muted,
                            font: { size: 12 },
                            autoSkip: false,
                            maxRotation: 0,
                            callback(_v, i) {
                              if (!rated[i]) return "";
                              const room = (this.chart.chartArea?.width ?? this.chart.width) / rated.length - 6;
                              const ctx = this.chart.ctx;
                              ctx.save();
                              ctx.font = `12px ${this.chart.options.font?.family ?? "sans-serif"}`;
                              const labels = axisLabels((t) => ctx.measureText(t).width <= room);
                              ctx.restore();
                              return labels[i];
                            },
                          },
                        },
                        y: { min: 0, max: 100, grid: { color: colors.grid }, border: { display: false }, ticks: { color: colors.muted, font: { size: 12 }, callback: (v) => `${v}%` } },
                      },
                    }}
                  />
                </div>
              )}
            </Panel>

            {(diagnose.data || diagnose.isPending) && (
              <Panel aria-live="polite">
                <PanelHeader title="连接检查" description={diagnose.data ? `检查于 ${inTz(diagnose.data.checkedAt, me.active.timezone, "HH:mm:ss")} · 按店调店铺信息、会话列表、订单列表，并核对推送配置` : "正在逐店检查……"}>
                  <Button variant="ghost" size="icon-sm" aria-label="收起检查结果" onClick={() => diagnose.reset()}>
                    <XIcon />
                  </Button>
                </PanelHeader>
                {diagnose.isPending ? <LoadingRows rows={3} /> : diagnose.data && <DiagnoseList result={diagnose.data} />}
              </Panel>
            )}

            <Panel>
              <PanelHeader title="店铺" description="点一行看详情" hint="回复率按平台口径分开写：Shopee 取账户健康当期值；TikTok 为所选周期内 24 小时首次响应的会话占比">
                <Select value={platform} onValueChange={(v) => setPlatform(v)}>
                  <SelectTrigger size="sm" aria-label="按平台筛选">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部平台</SelectItem>
                    <SelectItem value="shopee">Shopee</SelectItem>
                    <SelectItem value="tiktok">TikTok Shop</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={status} onValueChange={(v) => setStatus(v)}>
                  <SelectTrigger size="sm" aria-label="按状态筛选">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态</SelectItem>
                    <SelectItem value="attention">需处理</SelectItem>
                    <SelectItem value="ok">正常</SelectItem>
                  </SelectContent>
                </Select>
              </PanelHeader>
              {items.length === 0 ? (
                <EmptyState
                  icon={StoreIcon}
                  title="没有符合筛选条件的店铺"
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        setPlatform("all");
                        setStatus("all");
                      }}
                    >
                      清除筛选
                    </Button>
                  }
                />
              ) : (
                <>
                  {/* 窄屏：一店一行，状态与回复率放在名字下方，不横向滚表格 */}
                  <ul className="-mx-2 flex flex-col md:hidden" aria-label="店铺">
                    {items.map((s) => {
                      const gone = s.status === "disconnected";
                      return (
                        <li key={s.id} className="border-b border-border last:border-0">
                          <button
                            type="button"
                            onClick={() => setShop(s.id, "push")}
                            aria-current={s.id === shopParam || undefined}
                            className={cn("state-layer focus-ring flex w-full flex-col gap-1.5 rounded-md px-2 py-3 text-left", s.id === shopParam && "bg-accent")}
                          >
                            <span className="flex w-full items-start justify-between gap-3">
                              <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{s.name}</span>
                              <span className={cn("shrink-0 text-xs", s.zeroInbound7d ? "text-(--semantic-color-feedback-warning)" : "text-muted-foreground")}>{s.lastInboundAt ? relative(s.lastInboundAt) : "从未入站"}</span>
                            </span>
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <PlatformBadge platform={s.platform} market={s.market} />
                              <StatusText row={s} />
                              {!gone && <span className="text-sm tabular-nums">回复率 {rateText(s.metrics)}</span>}
                              {!gone && s.metrics?.kpis?.shopRating && <span className={cn("text-sm tabular-nums", s.metrics.kpis.shopRating.met === false && "text-(--console-text-warning)")}>评分 {kpiValue(s.metrics.kpis.shopRating)}</span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="hidden md:block">
                    <Table className="[&_tr>*:first-child]:ps-0 [&_tr>*:last-child]:pe-0">
                      <TableHeader>
                        <TableRow>
                          <TableHead>店铺</TableHead>
                          <TableHead>连接</TableHead>
                          <TableHead numeric className="pr-6">平台回复率</TableHead>
                          <TableHead numeric className="pr-6">店铺评分</TableHead>
                          <TableHead className="hidden min-[1440px]:table-cell">平台指标</TableHead>
                          <TableHead>接待模式</TableHead>
                          <TableHead>最近入站</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {items.map((s) => {
                          const gone = s.status === "disconnected";
                          return (
                            <TableRow key={s.id} className={cn("state-layer h-14 cursor-pointer", s.id === shopParam && "bg-accent")} onClick={() => setShop(s.id, "push")}>
                              <TableCell className="max-w-64 whitespace-normal">
                                <button type="button" className="focus-ring rounded-sm text-left text-sm font-medium [overflow-wrap:anywhere]" onClick={(e) => (e.stopPropagation(), setShop(s.id, "push"))}>
                                  {s.name}
                                </button>
                                <span className="mt-1 flex">
                                  <PlatformBadge platform={s.platform} market={s.market} />
                                </span>
                              </TableCell>
                              <TableCell>
                                <StatusText row={s} />
                                <span className="block text-xs text-muted-foreground tabular-nums">{s.status === "disconnected" ? "授权已删除" : `授权至 ${inTz(s.authExpiresAt, me.active.timezone, "yyyy-MM-dd")}`}</span>
                              </TableCell>
                              {/* 平台指标还没同步过来时只写一句「等待首次同步」，不在两列里各放一个「—」 */}
                              <TableCell numeric className="pr-6">
                                {gone ? (
                                  <span className="text-muted-foreground">—</span>
                                ) : s.metrics ? (
                                  <>
                                    <span className="block text-sm">{rateText(s.metrics)}</span>
                                    <span className="block text-xs text-muted-foreground">{rateSub(s.metrics)}</span>
                                  </>
                                ) : (
                                  <span className="text-xs text-muted-foreground">{rateSub(s.metrics)}</span>
                                )}
                              </TableCell>
                              <TableCell numeric className="pr-6">
                                <ShopRating m={gone ? null : s.metrics} />
                              </TableCell>
                              <TableCell className="hidden max-w-48 text-sm whitespace-normal text-muted-foreground min-[1440px]:table-cell">{gone || !s.metrics ? "" : metricText(s.metrics)}</TableCell>
                              <TableCell className="text-sm">
                                {gone ? (
                                  "—"
                                ) : (
                                  <>
                                    <span>
                                      {MODE_LABEL[s.modes.inHours] ?? s.modes.inHours} / {MODE_LABEL[s.modes.offHours] ?? s.modes.offHours}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">工作时间内 / 外</span>
                                  </>
                                )}
                              </TableCell>
                              <TableCell className={cn("text-sm", s.zeroInbound7d ? "text-(--semantic-color-feedback-warning)" : "text-muted-foreground")}>{s.lastInboundAt ? relative(s.lastInboundAt) : "从未"}</TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </Panel>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <Panel>
              <PanelHeader title={manage ? "平台应用" : "连接"} hint={manage ? "你在平台建的应用，密钥由 Shopilot 加密保存" : undefined} description={manage ? undefined : "检查你负责的店能不能正常收发；授权快到期时在这里续期"}>
                {/* 添加店铺走页头的「接入平台应用」；这里一个常用操作，续期与换密钥收进更多 */}
                <Button variant="outline" size="sm" onClick={diagnose.isPending ? undefined : runDiagnose} disabled={liveCount === 0} aria-disabled={diagnose.isPending || undefined}>
                  {diagnose.isPending ? <Spinner /> : <StethoscopeIcon aria-hidden />}
                  检查连接
                </Button>
                <MoreMenu
                  variant="outline"
                  label="平台应用更多操作"
                  actions={[
                    { label: "续期授权", icon: RefreshCwIcon, run: () => openDialog("reauth"), disabled: liveCount === 0 },
                    ...(manage ? [{ label: "更新应用密钥", icon: KeyRoundIcon, run: () => openDialog("rotate-key"), disabled: d.apps.length === 0 }] : []),
                  ]}
                />
              </PanelHeader>
              {!manage ? null : d.apps.length === 0 ? (
                <p className="mb-3 text-sm text-muted-foreground">还没有平台应用。</p>
              ) : (
                <ul className="flex flex-col">
                  {d.apps.map((a) => (
                    <li key={a.id} className="border-t border-border pt-4 first:border-t-0 first:pt-0">
                      <div className="flex items-center gap-3">
                        <PlatformMark platform={a.platform} />
                        <div className="min-w-0">
                          <p className="text-xs text-muted-foreground">{PLATFORM_LABEL[a.platform]} 应用</p>
                          <p className="text-sm font-medium [overflow-wrap:anywhere]">
                            {a.platform === "shopee" ? "Partner ID" : "App Key"} {a.appKey}
                          </p>
                        </div>
                      </div>
                      <p className="mt-2 type-note tabular-nums">
                        <Facts
                          items={[
                            `${a.shopCount} 家店`,
                            a.authExpiresAt && `最早授权至 ${inTz(a.authExpiresAt, me.active.timezone, "yyyy-MM-dd")}`,
                            a.keyExpiresAt && `应用密钥至 ${a.keyExpiresAt}`,
                            a.status !== "verified" && "凭证未校验",
                          ]}
                        />
                      </p>
                      {!a.pushSubscribed && (
                        <p className="mt-1 flex items-start gap-1 text-xs text-(--semantic-color-feedback-warning)">
                          <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                          <span>
                            推送没有订阅到 Shopilot，订单、物流、售后状态要等每小时同步才更新。
                            <Link href={`/shops/connect/${a.platform}`} className="focus-ring ml-1 rounded-sm font-medium text-(--semantic-color-text-link)">
                              重新校验
                            </Link>
                          </span>
                        </p>
                      )}
                      <CopyValue label="推送地址（本商户专属）" value={a.webhookUrl} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            {manage && (needShopee.length > 0 || needTiktok.length > 0 || needChat.length > 0) && (
              <Panel>
                <PanelHeader title="需要你在平台后台处理" description="只能由你本人在平台控制台操作" />
                <ul className="flex flex-col">
                  {needChat.length > 0 && (
                    <TodoItem
                      icon={MessageSquareOffIcon}
                      title={`${needChat.map((s) => s.name).join("、")} 不能收发聊天`}
                      desc="平台没有给这些店聊天接口权限；申请批下来后续期授权即可。"
                      href={`/shops/connect/${needChat[0].platform}/guide#item-4`}
                    />
                  )}
                  {needShopee.length > 0 && (
                    <TodoItem icon={EyeOffIcon} title="买家姓名地址被隐藏" desc={`${needShopee.length} 家 Shopee 店的订单收件人打码，开票时带不出收件信息；在 Shopee 控制台开 IP 白名单后可见。`} href="/shops/connect/shopee/guide#item-5" />
                  )}
                  {needTiktok.length > 0 && (
                    <TodoItem icon={PackageXIcon} title="TikTok 店铺没给商品权限" desc={`${needTiktok.length} 家店商品卡选不了商品；在 Partner Center 勾选商品权限后让店铺续期授权即可补上，不影响接客服。`} href="/shops/connect/tiktok/guide#item-4" />
                  )}
                </ul>
              </Panel>
            )}

            <Panel>
              <PanelHeader title="连接事件" description="近 7 天" />
              {d.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">近 7 天没有连接事件。</p>
              ) : (
                <ul className="flex flex-col">
                  {d.events.map((e) => (
                    <li key={e.id} className="border-b border-border py-2.5 last:border-0">
                      <button type="button" onClick={() => setShop(e.shopId, "push")} className="focus-ring rounded-sm text-left text-sm font-medium">
                        {e.shopName}
                      </button>
                      <p className="text-sm">{e.text}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">{inTz(e.createdAt, me.active.timezone)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
      <ShopDrawer me={me} shopId={shopParam || null} period={period} onClose={() => setShop(null)} />
      {manage && <RotateKeyDialog apps={d?.apps ?? []} />}
      <ReauthDialog me={me} shops={d?.items ?? []} />
      {manage && <DisconnectDialog shops={d?.items ?? []} />}
    </PageScroll>
  );
}

function TodoItem({ icon: Icon, title, desc, href }: { icon: React.ComponentType<{ className?: string }>; title: string; desc: string; href: string }) {
  return (
    <li className="flex items-start gap-3 border-b border-border py-3 last:border-0">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md bg-(--semantic-color-feedback-warning-soft) text-(--semantic-color-feedback-warning)">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-2">
          <span className="text-sm font-medium text-balance">{title}</span>
          <Link href={href} className="focus-ring shrink-0 rounded-sm text-sm font-medium text-(--semantic-color-text-link)">
            查看方法
          </Link>
        </span>
        <span className="mt-0.5 block text-xs text-balance text-muted-foreground">{desc}</span>
      </span>
    </li>
  );
}
