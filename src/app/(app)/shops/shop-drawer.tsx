"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, CheckCircle2Icon, MessageSquareIcon, RefreshCwIcon, SlidersHorizontalIcon, StethoscopeIcon, UnplugIcon, XCircleIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { ShopDetail } from "@/contracts/shops";
import { MoreMenu } from "@/components/common/more-menu";
import { PlatformBadge } from "@/components/common/platform-badge";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";
import { inTz, relative } from "@/lib/format";
import { DiagnoseList, metricText, MODE_LABEL, rateSub, rateText, StatusText, useDiagnose, useOpenDialog } from "./shop-ui";
import { Prop, PropGrid } from "@/components/common/prop-grid";

const CARD_LABEL: Record<string, string> = { order_card: "订单卡", logistics_card: "物流卡", return_card: "退货退款卡", product_card: "商品卡" };
const EVENT_LABEL: Record<string, string> = {
  connected: "接入",
  authorized: "授权接入",
  reauthorized: "续期授权",
  completed: "完成接入",
  disconnected: "断开",
  refresh_failed: "刷新授权失败",
  deauthorized: "取消授权",
  auth_expiring: "授权快到期",
  setup_failed: "设置失败",
  penalty: "平台处罚通知",
};


/** stated：文案本身已写明状态（如「买家姓名地址被平台隐藏」），读屏不再追加「可用 / 不可用」 */
function Cap({ ok, children, reason, stated }: { ok: boolean; children: React.ReactNode; reason?: string; stated?: boolean }) {
  return (
    <li className="flex items-start gap-2 py-1 text-sm">
      {ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-success)" aria-hidden /> : <XCircleIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="min-w-0">
        {children}
        {!stated && <span className="sr-only">{ok ? "：可用" : "：不可用"}</span>}
        {reason && <span className="block text-xs text-muted-foreground">{reason}</span>}
      </span>
    </li>
  );
}

function backfillText(b: ShopDetail["backfill"]) {
  if (b.state === "pending") return "排队中";
  if (b.state === "running") return `进行中 · 会话 ${b.conversations} · 订单 ${b.orders}`;
  if (b.state === "done") return `已完成 · 会话 ${b.conversations} · 订单 ${b.orders}`;
  return `失败：${b.error ?? "平台接口出错"}`;
}

export function ShopDrawer({ me, shopId, period, onClose }: { me: Me; shopId: string | null; period: string; onClose: () => void }) {
  // 关闭时地址里的 shop 先清空；面板滑出期间仍渲染最后打开的那家店，标题和内容不提前消失
  const [shown, setShown] = useState(shopId);
  if (shopId && shopId !== shown) setShown(shopId);
  return (
    <Sheet open={Boolean(shopId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overscroll-contain data-[side=right]:sm:max-w-xl" aria-describedby={undefined}>
        {shown && <DrawerBody key={shown} me={me} shopId={shown} period={period} />}
      </SheetContent>
    </Sheet>
  );
}

function DrawerBody({ me, shopId, period }: { me: Me; shopId: string; period: string }) {
  const tz = me.active.timezone;
  const openDialog = useOpenDialog();
  const router = useRouter();
  const diagnose = useDiagnose();
  const q = useQuery({ queryKey: ["shop", shopId, period], queryFn: () => api.get<ShopDetail>(`/api/v1/shops/${shopId}?period=${period}`) });
  const s = q.data;
  if (q.isError)
    return (
      <>
        <SheetHeader>
          <SheetTitle>店铺详情</SheetTitle>
        </SheetHeader>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </>
    );
  if (!s)
    return (
      <>
        <SheetHeader>
          <SheetTitle>店铺详情</SheetTitle>
        </SheetHeader>
        <div className="px-4">
          <LoadingRows rows={5} />
        </div>
      </>
    );
  const m = s.metrics;
  const manage = me.active.permissions.includes("shops.manage");
  const canReception = me.active.permissions.includes("reception.view");
  const c = s.capabilities;
  // 已断开的店：回复率、接待模式、授权到期都不再有意义
  const gone = s.status === "disconnected";
  return (
    <>
      <SheetHeader className="border-b border-border pr-12">
        <SheetTitle className="text-lg [overflow-wrap:anywhere]">{s.name}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-2">
          <PlatformBadge platform={s.platform} market={s.market} />
          <span className="min-w-0 tabular-nums [overflow-wrap:anywhere]">店铺 ID {s.externalShopId}</span>
        </SheetDescription>
      </SheetHeader>
      <div className="scroll-y flex min-h-0 flex-1 flex-col gap-5 px-4 pb-4">
        {s.issues.length > 0 && (
          <div role="status" className="flex flex-col gap-1 rounded-md bg-(--semantic-color-feedback-warning-soft) px-3 py-2.5">
            {s.issues.map((i) => (
              <p key={i.key} className="flex items-start gap-2 text-sm">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
                <span className="min-w-0 text-pretty">
                  {i.text}
                  {manage && i.key === "push_unsubscribed" && (
                    <Link href={`/shops/connect/${s.platform}`} className="focus-ring mt-0.5 block w-fit rounded-sm font-medium text-(--semantic-color-text-link)">
                      重新校验 Shopee 应用
                    </Link>
                  )}
                </span>
              </p>
            ))}
          </div>
        )}
        <section aria-labelledby="sd-conn">
          <h3 id="sd-conn" className="mb-2 text-sm font-semibold">
            连接
          </h3>
          <PropGrid>
            <Prop label="状态">
              <StatusText row={s} />
            </Prop>
            <Prop label="授权到期">
              {gone ? "—" : inTz(s.authExpiresAt, tz, "yyyy-MM-dd")}
              {!gone && s.platform === "shopee" && s.mainAccountId ? `（主账号 ${s.mainAccountId} 授权）` : ""}
            </Prop>
            <Prop label="最近入站" wide>{s.lastInboundAt ? `${relative(s.lastInboundAt)} · ${inTz(s.lastInboundAt, tz)}` : "从未"}</Prop>
            <Prop label="历史回补">{backfillText(s.backfill)}</Prop>
            {s.appKey && <Prop label="应用">{`${s.platform === "shopee" ? "Partner ID" : "App Key"} ${s.appKey}`}</Prop>}
            {s.readOnly && <Prop label="接入方式" wide>只读接入：凭证借用自其他系统，消息每 30 秒拉取一次，不能从 Shopilot 发送或操作平台</Prop>}
            {s.connectedAt && <Prop label="接入于">{inTz(s.connectedAt, tz, "yyyy-MM-dd HH:mm")}</Prop>}
            {s.disconnectedAt && s.status === "disconnected" && <Prop label="断开于">{inTz(s.disconnectedAt, tz, "yyyy-MM-dd HH:mm")}</Prop>}
          </PropGrid>
        </section>
        <section aria-labelledby="sd-metric">
          <h3 id="sd-metric" className="mb-2 text-sm font-semibold">
            平台指标
          </h3>
          <PropGrid>
            <Prop label="回复率">
              <span className="tabular-nums">{gone ? "—" : rateText(m)}</span>
              {!gone && <span className="ml-2 text-xs text-muted-foreground">{rateSub(m)}</span>}
            </Prop>
            <Prop label="口径" wide>{m ? `${m.platformLabel}：${m.basis}` : "等待首次同步（每小时一次）"}</Prop>
            <Prop label="其他" wide>{metricText(m)}</Prop>
            {s.metricsAt && <Prop label="同步于">{inTz(s.metricsAt, tz)}</Prop>}
          </PropGrid>
        </section>
        <section aria-labelledby="sd-caps">
          <h3 id="sd-caps" className="mb-2 text-sm font-semibold">
            能力
          </h3>
          <ul className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-4">
            <Cap ok={c.chat} reason={c.chat ? undefined : c.chatReason}>
              收发聊天
            </Cap>
            <Cap ok={c.orders} reason={c.orders ? undefined : c.ordersReason}>
              查订单
            </Cap>
            <Cap ok={!c.piiMasked} stated>
              {c.piiMasked ? "买家姓名地址被平台隐藏" : "买家姓名地址可见"}
            </Cap>
            <Cap ok={c.productScope}>商品权限</Cap>
            <Cap ok={c.cards.length > 0}>{c.cards.length ? `卡片：${c.cards.map((x) => CARD_LABEL[x] ?? x).join("、")}` : "卡片：不支持"}</Cap>
            <Cap ok={c.coupons}>优惠券</Cap>
            <Cap ok={c.endSession}>结束会话同步到平台</Cap>
            <Cap ok>文字上限 {c.maxTextLength} 字</Cap>
          </ul>
        </section>
        <section aria-labelledby="sd-modes">
          <h3 id="sd-modes" className="mb-2 text-sm font-semibold">
            接待模式
          </h3>
          <PropGrid>
            <Prop label="工作时间内">{gone ? "—" : (MODE_LABEL[s.modes.inHours] ?? s.modes.inHours)}</Prop>
            <Prop label="工作时间外">{gone ? "—" : (MODE_LABEL[s.modes.offHours] ?? s.modes.offHours)}</Prop>
          </PropGrid>
        </section>
        {s.status !== "disconnected" && (
          <section aria-labelledby="sd-diag">
            <div className="mb-1 flex items-center justify-between gap-2">
              <h3 id="sd-diag" className="text-sm font-semibold">
                检查连接
              </h3>
              <Button
                variant="outline"
                size="sm"
                aria-disabled={diagnose.isPending || undefined}
                onClick={() => !diagnose.isPending && diagnose.mutate([s.id], { onError: (e) => toast.error(errorText(e)) })}
              >
                {diagnose.isPending ? <Spinner /> : <StethoscopeIcon />}
                检查连接
              </Button>
            </div>
            {diagnose.data ? <DiagnoseList result={diagnose.data} compact /> : <p className="text-xs text-muted-foreground">按店调店铺信息、会话列表、订单列表，并核对推送配置。</p>}
          </section>
        )}
        <section aria-labelledby="sd-events">
          <h3 id="sd-events" className="mb-2 text-sm font-semibold">
            连接事件
          </h3>
          {s.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">没有事件。</p>
          ) : (
            <ol className="flex flex-col">
              {s.events.map((e) => (
                <li key={e.id} className="flex gap-3 border-b border-border py-2 text-sm last:border-0">
                  <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">{inTz(e.createdAt, tz)}</span>
                  <span className="min-w-0">
                    <span className="font-medium">{EVENT_LABEL[e.kind] ?? "其他事件"}</span>
                    <span className="block text-xs text-muted-foreground">{e.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      {/* 主操作靠右；接待设置与断开收进左侧「更多」，断开照旧先弹确认 */}
      <SheetFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t border-border">
        {s.status === "disconnected" ? (
          manage && (
            <Button asChild variant="outline">
              <Link href={`/shops/connect/${s.platform}/auth`}>
                <RefreshCwIcon />
                重新接入
              </Link>
            </Button>
          )
        ) : (
          <>
            {(manage || canReception) && (
              <MoreMenu
                variant="outline"
                size="icon"
                align="start"
                className="me-auto"
                label={`${s.name} 更多操作`}
                actions={[
                  ...(canReception ? [{ label: "接待设置", icon: SlidersHorizontalIcon, run: () => router.push("/reception") }] : []),
                  ...(manage ? [{ label: "断开", icon: UnplugIcon, destructive: true, run: () => openDialog("disconnect", { shop: s.id }) }] : []),
                ]}
              />
            )}
            <Button asChild variant="outline">
              <Link href="/wb">
                <MessageSquareIcon />
                打开工作台
              </Link>
            </Button>
            <Button variant="outline" onClick={() => openDialog("reauth", { shop: s.id })}>
              <RefreshCwIcon />
              续期授权
            </Button>
          </>
        )}
      </SheetFooter>
    </>
  );
}
