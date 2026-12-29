"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, LockIcon, StoreIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import { NON_TEXT_QUIET_MS, RECEPTION_MODES, RECEPTION_MODE_LABEL, type ModesResult, type ReceptionMode, type ReceptionSettings, type ReceptionShop } from "@/contracts/reception";
import { PlatformBadge } from "@/components/common/platform-badge";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, LoadingRows, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ReceptionFrame, UnsavedMark } from "./reception-frame";

/** 表头与每一行共用同一组列：窄屏店名一行、两组模式上下排、开关一行，sm 起两组并排，lg 起四列 */
const ROW_GRID = "grid grid-cols-1 gap-x-6 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_17rem_17rem_8.5rem]";
const READ_NON_TEXT = "AI 读图片和卡片";

const MODE_HELP: Record<ReceptionMode, string> = {
  off: "不接待，只收消息；会话直接进待认领",
  shadow: "AI 生成但不发；影子回复只给管理员和组长在会话里看",
  assist: "AI 出草稿，客服确认后发",
  auto: "AI 直接发送；转人工时先回一句安抚（只对 TikTok 店开放）",
};

type Stage = "off" | "shadow" | "assist" | "partial_auto" | "full_auto";
const LADDER: Array<{ key: Exclude<Stage, "off">; label: string; desc: string }> = [
  { key: "shadow", label: "影子", desc: "AI 只生成不发送" },
  { key: "assist", label: "辅助", desc: "AI 出草稿，人工确认" },
  { key: "partial_auto", label: "部分时段自动", desc: "工作时间内或外有一段 AI 直接发" },
  { key: "full_auto", label: "全店自动", desc: "工作时间内外都由 AI 直接发" },
];

function stageOf(inHours: ReceptionMode, offHours: ReceptionMode): Stage {
  if (inHours === "auto" && offHours === "auto") return "full_auto";
  if (inHours === "auto" || offHours === "auto") return "partial_auto";
  if (inHours === "assist" || offHours === "assist") return "assist";
  if (inHours === "shadow" || offHours === "shadow") return "shadow";
  return "off";
}

function namesText(names: string[]) {
  if (names.length === 0) return "暂无店铺";
  return names.length <= 3 ? names.join("、") : `${names.slice(0, 2).join("、")} 等 ${names.length} 家`;
}

export function ModesClient({ me }: { me: Me }) {
  const data = useQuery({ queryKey: ["reception"], queryFn: () => api.get<Pick<ReceptionSettings, "shops">>("/api/v1/reception") });
  if (data.isError)
    return (
      <ReceptionFrame>
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      </ReceptionFrame>
    );
  if (!data.data)
    return (
      <ReceptionFrame>
        <LoadingRows />
      </ReceptionFrame>
    );
  return <ModesEditor shops={data.data.shops} canEdit={me.active.permissions.includes("reception.modes")} admin={me.active.permissions.includes("reception.manage")} />;
}

type Draft = Record<string, { in: ReceptionMode; off: ReceptionMode; read: boolean }>;

function ModesEditor({ shops, canEdit, admin }: { shops: ReceptionShop[]; canEdit: boolean; admin: boolean }) {
  const qc = useQueryClient();
  // 只记改动过的店；保存成功后清空，显示回落到服务端数据
  const [draft, setDraft] = useState<Draft>({});
  const mode = (s: ReceptionShop) => draft[s.shopId] ?? { in: s.modeInHours, off: s.modeOffHours, read: s.readNonText };
  const dirtyShops = shops.filter((s) => {
    const d = draft[s.shopId];
    return d && (d.in !== s.modeInHours || d.off !== s.modeOffHours || d.read !== s.readNonText);
  });

  const save = useMutation({
    mutationFn: () => api.put<ModesResult>("/api/v1/reception/modes", { shops: dirtyShops.map((s) => ({ shopId: s.shopId, modeInHours: mode(s).in, modeOffHours: mode(s).off, readNonText: mode(s).read })) }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["reception"] });
      setDraft({});
      toast.success(`已保存 ${r.changed} 家店，下一条入站消息起生效`);
      for (const w of r.warnings) toast.warning(w, { duration: 10_000 });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const setMode = (s: ReceptionShop, slot: "in" | "off", value: string) => {
    if (!value) return; // 单选分段控件不允许取消选中
    if (modeBlocked(s, value as ReceptionMode)) {
      toast.info(s.autoBlockedReason ?? `这家店不能设为 ${value}`);
      return;
    }
    setDraft((d) => ({ ...d, [s.shopId]: { ...mode(s), [slot]: value as ReceptionMode } }));
  };

  const stages = new Map<Stage, string[]>();
  for (const s of shops) {
    const st = stageOf(s.modeInHours, s.modeOffHours);
    stages.set(st, [...(stages.get(st) ?? []), s.name]);
  }
  const offCount = stages.get("off")?.length ?? 0;
  const facts =
    shops.length === 0
      ? admin
        ? "还没有接入店铺"
        : "还没有负责的店铺"
      : [`${shops.length} 家店`, ...LADDER.filter((l) => stages.get(l.key)?.length).map((l) => `${l.label} ${stages.get(l.key)!.length}`), ...(offCount ? [`未接待 ${offCount}`] : [])].join(" · ");

  return (
    <ReceptionFrame facts={facts} dirty={dirtyShops.length > 0}>
      {canEdit && shops.length > 0 && (
        <PageActions>
          <Button data-tour="modes-save" onClick={() => save.mutate()} disabled={dirtyShops.length === 0 || save.isPending}>
            {save.isPending ? <Spinner /> : <CheckIcon />}
            保存
          </Button>
        </PageActions>
      )}

      {shops.length > 0 && (
        <Panel>
          <PanelHeader title="放量阶梯" description={`${shops.length} 家店当前所处的阶段`} hint="按「影子 → 辅助 → 部分时段自动 → 全店自动」逐步放开，升档在下方手动保存" />
          {/* 四档：手机两两并排、靠留白分开，md 起四列，档与档之间一条细线。每档数字一列、文字一列，店名再长也在文字列里换行 */}
          <ol className="grid grid-cols-1 gap-x-group gap-y-group min-[360px]:grid-cols-2 md:grid-cols-4 md:gap-0 md:divide-x md:divide-border">
            {LADDER.map((l) => {
              const names = stages.get(l.key) ?? [];
              return (
                <li key={l.key} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 md:px-4 md:first:ps-0 md:last:pe-0">
                  <span className={cn("min-w-8 text-2xl leading-8 font-semibold tabular-nums", !names.length && "text-muted-foreground")}>{names.length}</span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{l.label}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-balance text-muted-foreground">{l.desc}</p>
                    <p className={cn("mt-1.5 text-sm leading-snug text-balance [overflow-wrap:anywhere]", !names.length && "text-muted-foreground")}>{namesText(names)}</p>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="mt-4 border-t border-border pt-3 text-xs leading-relaxed text-pretty text-muted-foreground">
            {offCount > 0 && <span className="text-foreground">另有 {offCount} 家未接待（工作时间内外都是不接待）。</span>}
            Shopee 平台规则不允许机器人自动回复，Shopee 店最高到辅助：AI 写草稿，客服确认后发送。
          </p>
        </Panel>
      )}

      <Panel>
        <PanelHeader title="店铺模式" description={canEdit ? `每家店的工作时间内、外各选一种模式；${admin ? "工作时间在「工作时间与转人工」里设" : "工作时间由管理员设"}` : "你负责的店现在用的模式，只能看；要改请联系管理员"} />
        {/* 四种模式的说明：模式名一列、说明一列，两列各自左对齐；lg 起两两并排 */}
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2.5 pb-5 lg:grid-cols-2">
          {RECEPTION_MODES.map((m) => (
            <div key={m} className="grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)] items-baseline gap-x-3">
              <dt>
                <span className="text-sm leading-snug font-medium">{RECEPTION_MODE_LABEL[m]}</span>
              </dt>
              <dd className="text-sm leading-snug text-balance">{MODE_HELP[m]}</dd>
            </div>
          ))}
        </dl>
        {shops.length === 0 ? (
          <EmptyState
            icon={StoreIcon}
            title={admin ? "还没有接入店铺" : "你还没有负责的店铺"}
            description={admin ? "接入 Shopee 或 TikTok 店铺后，在这里给每家店分别设工作时间内、外的接待模式。新接入的店按接入时选的 AI 初始方式开始。" : "请管理员在「团队与权限」给你分配店铺。"}
            action={
              admin && (
                <Button asChild data-tour="modes-empty">
                  <Link href="/shops/connect">去接入店铺</Link>
                </Button>
              )
            }
          />
        ) : (
          <>
            <div role="table" aria-label="店铺接待模式" className="mt-2">
              <div role="rowgroup" className="hidden lg:block">
                <div role="row" className={cn(ROW_GRID, "border-b border-border py-2 text-sm font-medium text-muted-foreground")}>
                  <span role="columnheader">店铺</span>
                  <span role="columnheader">工作时间内</span>
                  <span role="columnheader">工作时间外</span>
                  <span role="columnheader">{READ_NON_TEXT}</span>
                </div>
              </div>
              <ul role="rowgroup">
                {shops.map((s, i) => {
                  const m = mode(s);
                  const dirty = dirtyShops.includes(s);
                  return (
                    <li key={s.shopId} role="row" className={cn(ROW_GRID, "gap-y-3 border-b border-border py-4 last:border-0 lg:min-h-16 lg:items-center lg:py-3")}>
                      <div role="cell" className="min-w-0 sm:col-span-2 lg:col-span-1">
                        <p className="font-medium [overflow-wrap:anywhere]">{s.name}</p>
                        <p className="mt-1 flex items-center gap-2">
                          <PlatformBadge platform={s.platform} market={s.market} />
                          <UnsavedMark show={dirty} />
                        </p>
                      </div>
                      <div role="cell" data-tour={i === 0 ? "modes-shop" : undefined} className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-xs font-medium lg:hidden">工作时间内</span>
                        <ModeSegments shop={s} disabled={!canEdit} value={m.in} label="工作时间内" onChange={(v) => setMode(s, "in", v)} />
                      </div>
                      <div role="cell" className="flex min-w-0 flex-col gap-1.5">
                        <span className="text-xs font-medium lg:hidden">工作时间外</span>
                        <ModeSegments shop={s} disabled={!canEdit} value={m.off} label="工作时间外" onChange={(v) => setMode(s, "off", v)} />
                      </div>
                      <div role="cell" className="flex min-w-0 items-center justify-between gap-3 sm:col-span-2 lg:col-span-1 lg:justify-start">
                        <span className="text-xs font-medium lg:hidden">{READ_NON_TEXT}</span>
                        <Switch checked={m.read} disabled={!canEdit} onCheckedChange={(v) => setDraft((d) => ({ ...d, [s.shopId]: { ...m, read: v } }))} aria-label={`${s.name} ${READ_NON_TEXT}`} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-pretty text-muted-foreground">
              「{READ_NON_TEXT}」只对辅助和自动模式起作用：打开后，买家只发商品卡、订单卡或图片时，AI 先等 {NON_TEXT_QUIET_MS / 1000} 秒看买家是否补一句文字，再结合卡片或图片出稿；买家只发表情时不处理，等下一句；视频和其他类型仍转人工。关着时这些消息都直接转人工。
            </p>
            <p className="mt-2 text-xs leading-relaxed text-pretty text-muted-foreground">
              保存后从下一条入站消息起生效。TikTok 店改为工作时间内外都是不接待时同步关闭坐席接单，从都不接待改为接待时同步开启。
            </p>
          </>
        )}
      </Panel>
    </ReceptionFrame>
  );
}

/** auto 受平台规则限制；只读接入的店也不开放 auto（原因同样写在 autoBlockedReason） */
const modeBlocked = (shop: ReceptionShop, m: ReceptionMode) => m === "auto" && !shop.autoAllowed;

/**
 * 四档等宽，排在接待模块浅色的槽里（配色同底栏的当前模块）。当前档是抬起的白底加粗，不靠颜色也能认；
 * 不可用的档由状态层变淡，另带锁形。选中即时切换，不加过渡。
 */
const SEGMENT = "min-w-0 px-1 font-normal data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:shadow-field pointer-coarse:min-h-11";

function ModeSegments({ shop, value, label, disabled, onChange }: { shop: ReceptionShop; disabled: boolean; value: ReceptionMode; label: string; onChange: (v: string) => void }) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      spacing={0.5}
      className="grid w-full grid-cols-4 border border-(--semantic-color-dashboard-cyan-strong) bg-(--semantic-color-dashboard-cyan-soft) p-0.5"
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      aria-label={`${shop.name} ${label}的接待模式`}
    >
      {RECEPTION_MODES.map((m) =>
        modeBlocked(shop, m) ? (
          <Tooltip key={m}>
            <TooltipTrigger asChild>
              <ToggleGroupItem value={m} aria-disabled="true" aria-label={`${RECEPTION_MODE_LABEL[m]}（不可用：${shop.autoBlockedReason}）`} className={SEGMENT}>
                <LockIcon className="size-3" aria-hidden="true" />
                {RECEPTION_MODE_LABEL[m]}
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>{shop.autoBlockedReason}</TooltipContent>
          </Tooltip>
        ) : (
          <ToggleGroupItem key={m} value={m} className={SEGMENT}>
            {RECEPTION_MODE_LABEL[m]}
          </ToggleGroupItem>
        ),
      )}
    </ToggleGroup>
  );
}
