"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRightIcon, Building2Icon, CheckIcon, CopyIcon, HistoryIcon, KeyRoundIcon, PencilLineIcon, ScrollTextIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { Me } from "@/contracts/auth";
import { TIMEZONES, zEmail } from "@/contracts/common";
import type { DeletionResult, MerchantView, OwnershipTransferResult } from "@/contracts/settings";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageActions } from "@/components/shell/app-shell";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CardContent, CardFooter } from "@/components/ui/card-clean";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { keepFocus } from "@/components/ui/overlay-lifecycle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { autoPrefetch } from "@/lib/constrained-network";
import { inTz, TIMEZONE_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SettingRow, SettingsCard, SettingsFrame, settingsReads, useMerchant } from "./settings-frame";

const schema = z.object({
  name: z.string().trim().min(1, "请填写商户名").max(80, "商户名最多 80 个字"),
  timezone: z.enum(TIMEZONES),
  billingEmail: z.string().trim().refine((v) => v === "" || zEmail.safeParse(v).success, "邮箱格式不对，例如 billing@example.com"),
});
type Values = z.infer<typeof schema>;

const toValues = (m: MerchantView): Values => ({ name: m.name, timezone: m.timezone as Values["timezone"], billingEmail: m.billingEmail ?? "" });

export function ProfileClient({ me }: { me: Me }) {
  const merchant = useMerchant();
  const m = merchant.data;
  const facts = m ? `${m.name} · 账号所有者 ${m.owner.name} · 创建于 ${inTz(m.createdAt, me.active.timezone, "yyyy-MM-dd")}` : undefined;
  if (merchant.isError) {
    return (
      <SettingsFrame me={me}>
        <SettingsCard>
          <CardContent className="text-sm">
            <ErrorState error={merchant.error} onRetry={() => merchant.refetch()} />
          </CardContent>
        </SettingsCard>
      </SettingsFrame>
    );
  }
  if (!m) {
    return (
      <SettingsFrame me={me}>
        <SettingsCard>
          <LoadingRows rows={5} />
        </SettingsCard>
      </SettingsFrame>
    );
  }
  return <ProfileEditor key={m.id} me={me} merchant={m} facts={facts} />;
}

function ProfileEditor({ me, merchant, facts }: { me: Me; merchant: MerchantView; facts?: string }) {
  const qc = useQueryClient();
  const form = useForm<Values>({ resolver: zodResolver(schema), mode: "onTouched", values: toValues(merchant), resetOptions: { keepDirtyValues: true } });
  const current = useWatch({ control: form.control }) as Values;
  const saved = toValues(merchant);
  const emailInvalid = !schema.shape.billingEmail.safeParse(current.billingEmail ?? "").success;
  const changes = [
    current.name?.trim() !== saved.name && { key: "name", text: `商户名称：${saved.name} → ${current.name?.trim() || "（空）"}` },
    current.timezone !== saved.timezone && { key: "timezone", text: `默认时区：${saved.timezone} → ${current.timezone}` },
    (current.billingEmail ?? "").trim() !== saved.billingEmail && {
      key: "billingEmail",
      text: emailInvalid ? "账单邮箱：格式不对，需要先改正" : `账单邮箱：${saved.billingEmail || "（空）"} → ${current.billingEmail?.trim() || "（空）"}`,
      error: emailInvalid,
    },
  ].filter(Boolean) as Array<{ key: string; text: string; error?: boolean }>;

  const save = useMutation({
    mutationFn: (v: Values) =>
      api.put<MerchantView>("/api/v1/merchant", {
        ...(v.name !== saved.name ? { name: v.name } : {}),
        ...(v.timezone !== saved.timezone ? { timezone: v.timezone } : {}),
        ...(v.billingEmail !== saved.billingEmail ? { billingEmail: v.billingEmail || null } : {}),
      }),
    onSuccess: (next, v) => {
      qc.setQueryData(["merchant"], next);
      form.reset(toValues(next));
      toast.success(v.timezone !== saved.timezone ? "已保存。看板与接待时间已按新时区计算。" : "已保存");
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
    },
    onError: (e) => {
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      if (fields) for (const [k, msg] of Object.entries(fields)) if (k in saved) form.setError(k as keyof Values, { message: msg });
      toast.error(errorText(e));
    },
  });

  return (
    <SettingsFrame
      me={me}
      facts={facts}
      aside={
        <>
          <SettingsCard
            side
            icon={PencilLineIcon}
            title="未保存的修改"
            action={
              <Badge variant="ghost" className={cn("tabular-nums", changes.length ? "bg-(--semantic-color-feedback-warning-soft) text-(--console-text-warning)" : "bg-secondary text-muted-foreground")}>
                {changes.length} 项
              </Badge>
            }
          >
            {changes.length === 0 ? (
              <CardContent className="text-sm">
                <p className="text-muted-foreground">表单与已保存的内容一致。</p>
              </CardContent>
            ) : (
              <>
                <CardContent className="text-sm">
                  <ul className="flex flex-col gap-2">
                    {changes.map((c) => (
                      <li key={c.key} className="flex gap-2">
                        <span aria-hidden className={cn("mt-1.75 size-1.5 shrink-0 rounded-full", c.error ? "bg-destructive" : "bg-(--semantic-color-feedback-warning)")} />
                        <span className={cn("min-w-0", c.error && "text-destructive")}>{c.text}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
                <CardFooter>
                  <Button
                    variant="outline"
                    className="w-full"
                    onMouseDown={keepFocus}
                    onClick={(event) => {
                      // 修改清零后这颗按钮随即卸载。键盘操作时焦点在它身上，交给表单第一项，不让焦点掉到 body；
                      // 鼠标点按时焦点留在正在编辑的字段，不挪动。
                      // 要在 reset 之前交：reset 会清空字段登记，到下一次渲染才补回，这之间 setFocus 找不到字段
                      if (document.activeElement === event.currentTarget) form.setFocus("name");
                      form.reset(saved, { keepDirtyValues: false });
                    }}
                  >
                    放弃修改
                  </Button>
                </CardFooter>
              </>
            )}
          </SettingsCard>
          <RecentChanges me={me} />
        </>
      }
    >
      <PageActions>
        <Button type="submit" form="merchant-form" disabled={changes.length === 0 || emailInvalid || save.isPending}>
          {save.isPending ? <Spinner /> : <CheckIcon />}
          {emailInvalid && changes.length ? "账单邮箱改正后才能保存" : "保存修改"}
        </Button>
      </PageActions>

      <SettingsCard icon={Building2Icon} title="商户资料" description="商户名称会出现在邀请邮件与账单上">
        <CardContent className="pt-1 pb-2 text-sm">
          <form id="merchant-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
            <Controller
              name="name"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="merchant-name">商户名称</FieldLabel>
                  <Input {...field} id="merchant-name" autoComplete="organization" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "merchant-name-error" : undefined} />
                  {fieldState.error && <FieldError id="merchant-name-error">{fieldState.error.message}</FieldError>}
                </Field>
              )}
            />
            <Controller
              name="timezone"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="merchant-tz">默认时区</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="merchant-tz" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TIMEZONES.map((tz) => (
                        <SelectItem key={tz} value={tz}>
                          {TIMEZONE_LABEL[tz] ?? tz}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription className="text-balance">看板与接待时间按这个时区切日，保存后立即生效</FieldDescription>
                </Field>
              )}
            />
            <Controller
              name="billingEmail"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="merchant-billing">账单邮箱</FieldLabel>
                  <Input {...field} id="merchant-billing" type="email" inputMode="email" autoComplete="email" placeholder="billing@example.com" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "merchant-billing-error" : "merchant-billing-desc"} />
                  {fieldState.error ? <FieldError id="merchant-billing-error">{fieldState.error.message}</FieldError> : <FieldDescription id="merchant-billing-desc">账单与扣款通知发到这里</FieldDescription>}
                </Field>
              )}
            />
            <Field>
              <FieldLabel htmlFor="merchant-lang">界面语言</FieldLabel>
              <Input id="merchant-lang" value="简体中文" readOnly aria-readonly="true" className="bg-muted" />
              <FieldDescription>本期只提供简体中文</FieldDescription>
            </Field>
          </form>
        </CardContent>
        {/* 页脚：商户 ID 是只读的标识，和上面可编辑的字段分开，复制按钮靠行尾 */}
        <CardFooter className="border-t border-border pt-3">
          <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-baseline gap-x-2">
            <p className="font-medium text-foreground">商户 ID</p>
            <p className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
              <span className="font-mono">{merchant.id}</span> · <span className="whitespace-nowrap">创建于 {inTz(merchant.createdAt, me.active.timezone, "yyyy-MM-dd")}</span>
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="ms-auto"
            onClick={() =>
              navigator.clipboard
                .writeText(merchant.id)
                .then(() => toast.success("商户 ID 已复制"))
                .catch(() => toast.error("复制没有成功，请手动选中复制"))
            }
          >
            <CopyIcon />
            复制
          </Button>
        </CardFooter>
      </SettingsCard>

      <OwnerActions me={me} merchant={merchant} />
    </SettingsFrame>
  );
}

function RecentChanges({ me }: { me: Me }) {
  const recent = useQuery(settingsReads.recentChanges.query);
  return (
    <SettingsCard
      side
      icon={HistoryIcon}
      title="最近修改"
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/settings/audit?module=settings" prefetch={autoPrefetch()}>
            <ScrollTextIcon />
            审计日志
          </Link>
        </Button>
      }
    >
      <CardContent className="text-sm">
        {recent.isPending ? (
          <LoadingRows rows={3} />
        ) : recent.isError ? (
          <ErrorState error={recent.error} onRetry={() => recent.refetch()} />
        ) : recent.data.items.length === 0 ? (
          <p className="text-muted-foreground">近 90 天没有修改商户设置。</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border border-t border-border">
            {recent.data.items.map((item) => (
              <li key={item.id} className="py-3 last:pb-0">
                <p className="text-pretty">{item.summary}</p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {item.actorName ?? "系统"} · {inTz(item.createdAt, me.active.timezone)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </SettingsCard>
  );
}

/** 只给所有者的操作：非所有者看到置灰与原因（TC-SET-016） */
function OwnerGate({ me, owner, children }: { me: Me; owner: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLSpanElement>(null);
  const held = useRef(false);
  const pointer = useRef<string | null>(null);
  if (me.active.isOwner) return <>{children}</>;
  const release = () => {
    held.current = false;
    setOpen(false);
  };
  // 气泡只重复 aria-label、里面没有可点内容，不必让指针移进去：指针离开入口即收起。保留可悬停时 Radix 会留一块「入口到气泡」的过渡区，
  // 指针一步跳到另一个入口时它还没清掉，那边的第一次移动打不开提示。
  // 键盘或触屏聚焦时由这里持有打开状态，到失焦、Esc 或点按别处才放手：聚焦会让浏览器把入口滚进视口，Radix 遇到滚动就收起气泡，
  // 触屏点按后紧跟的 click 也会收起，焦点还在入口上却读不到原因。鼠标点按带来的聚焦不持有，悬停的开合仍由 Radix 驱动。
  // 入口用 group 角色带上名称与禁用态：裸 span 的 aria-label 读屏不保证会读
  return (
    <Tooltip
      disableHoverableContent
      open={open}
      onOpenChange={(next) => {
        if (next || !held.current) setOpen(next);
      }}
    >
      <TooltipTrigger asChild>
        <span
          ref={trigger}
          role="group"
          aria-disabled="true"
          tabIndex={0}
          className="focus-ring inline-flex cursor-not-allowed rounded-lg"
          aria-label={`只有账号所有者 ${owner} 能操作`}
          onPointerDown={(e) => {
            pointer.current = e.pointerType;
          }}
          onFocus={() => {
            if (pointer.current === "mouse") return;
            held.current = true;
            setOpen(true);
          }}
          onBlur={() => {
            pointer.current = null;
            release();
          }}
          // Esc 在入口上处理：Radix 只把 Esc 交给最后打开的那个气泡，鼠标正悬停另一个入口时轮不到这一个
          onKeyDown={(e) => {
            if (e.key === "Escape") release();
          }}
        >
          <span className="pointer-events-none inline-flex items-center gap-2" aria-hidden>
            {children}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent
        // 触屏点别处不一定失焦，要在这里放手；再点入口自己不放手：焦点没动，放手后没有新的 focus 把它重新打开
        onPointerDownOutside={(e) => {
          if (!trigger.current?.contains(e.target as Node)) release();
        }}
      >
        只有账号所有者 {owner} 能操作
      </TooltipContent>
    </Tooltip>
  );
}

function OwnerActions({ me, merchant }: { me: Me; merchant: MerchantView }) {
  const qc = useQueryClient();
  const members = useQuery(settingsReads.members.query);
  const candidates = (members.data?.members ?? []).filter((x) => x.role === "admin" && x.status === "active" && !x.isOwner);
  const [toId, setToId] = useState("");
  const target = candidates.find((c) => c.membershipId === toId) ?? null;
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [transferKey, setTransferKey] = useState(newKey);
  const [deleting, setDeleting] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const pending = merchant.status === "pending_deletion";
  const shopCount = me.active.shops.length;

  const transfer = useMutation({
    mutationFn: () => api.post<OwnershipTransferResult>("/api/v1/merchant/ownership-transfers", { toMembershipId: toId }, transferKey),
    onSuccess: (r) => {
      toast.success(`已向 ${r.toName} 发出确认邮件，对方 7 天内确认后生效`);
      setConfirmTransfer(false);
      setTransferKey(newKey());
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
    },
    onError: (e) => {
      toast.error(errorText(e));
      setConfirmTransfer(false);
      setTransferKey(newKey());
    },
  });
  const remove = useMutation({
    mutationFn: () => api.post<DeletionResult>("/api/v1/merchant/deletion", { confirmName }),
    onSuccess: (r) => {
      toast.success(`已申请删除，${inTz(r.purgeAt, me.active.timezone, "yyyy-MM-dd HH:mm")} 清除数据；之前可以撤销`);
      setDeleting(false);
      setConfirmName("");
      qc.invalidateQueries({ queryKey: ["merchant"] });
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["members"] });
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 422) setNameError(e.problem.detail ?? "名称不一致");
      else toast.error(errorText(e));
    },
  });

  return (
    <SettingsCard icon={KeyRoundIcon} title="所有者操作" description={`只有账号所有者（${merchant.owner.name}）能做；所有者不能被停用或降级，要先转让`}>
      <CardContent className="text-sm">
        <div className="divide-y divide-border border-t border-border">
          <SettingRow title="转让所有权" desc="转给已开两步验证的启用管理员，对方确认后生效">
            <OwnerGate me={me} owner={merchant.owner.name}>
              {candidates.length === 0 && me.active.isOwner && !members.isPending ? (
                <p className="text-sm text-muted-foreground">
                  没有其他启用的管理员，先在
                  <Link href="/team" prefetch={autoPrefetch()} className="focus-ring rounded-sm text-(--semantic-color-text-link)">
                    团队与权限
                  </Link>
                  邀请或提升一位
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={toId} onValueChange={setToId} disabled={!me.active.isOwner || members.isPending}>
                    <SelectTrigger className="max-w-full min-w-44" aria-label="转让给">
                      <SelectValue placeholder={members.isPending ? "正在加载管理员…" : "选择管理员"} />
                    </SelectTrigger>
                    {/* 弹出位置跟随触发器：候选人全部不可选、又没有选中值时，按选项对齐的定位会把列表放到屏幕外 */}
                    <SelectContent position="popper">
                      {/* 未开两步验证的管理员不能接收所有权：置灰并写明原因 */}
                      {candidates.map((c) => (
                        <SelectItem key={c.membershipId} value={c.membershipId} disabled={!c.twoFactorEnabled}>
                          {c.twoFactorEnabled ? c.name : `${c.name}（未开两步验证，开启后才能接收）`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button variant="outline" disabled={!me.active.isOwner || !target || transfer.isPending} onClick={() => setConfirmTransfer(true)}>
                    <ArrowLeftRightIcon />
                    转让
                  </Button>
                </div>
              )}
            </OwnerGate>
          </SettingRow>
          <SettingRow title="删除商户" desc={pending ? "已申请删除，见页面顶部的清除日期" : `解绑全部 ${shopCount} 家店并停用其他成员，30 天后清除数据`}>
            {!pending && !deleting && (
              <OwnerGate me={me} owner={merchant.owner.name}>
                <Button variant="destructive" disabled={!me.active.isOwner} onClick={() => setDeleting(true)}>
                  <Trash2Icon />
                  删除商户
                </Button>
              </OwnerGate>
            )}
          </SettingRow>
        </div>
        {deleting && !pending && (
          <form
            noValidate
            className="flex flex-col gap-3 rounded-md bg-(--semantic-color-feedback-error-soft) p-4"
            onSubmit={(e) => {
              e.preventDefault();
              setNameError(null);
              remove.mutate();
            }}
          >
            <Field data-invalid={Boolean(nameError)}>
              <FieldLabel htmlFor="confirm-name">输入商户名称 {merchant.name} 确认删除</FieldLabel>
              <Input
                id="confirm-name"
                value={confirmName}
                autoComplete="off"
                onChange={(e) => {
                  setConfirmName(e.target.value);
                  setNameError(null);
                }}
                aria-invalid={Boolean(nameError)}
                aria-describedby="confirm-name-desc"
                className="bg-card"
                autoFocus
              />
              {nameError ? (
                <FieldError id="confirm-name-desc">{nameError}</FieldError>
              ) : (
                <FieldDescription id="confirm-name-desc">
                  先在
                  <Link href="/settings/data" prefetch={autoPrefetch()} className="focus-ring rounded-sm text-(--semantic-color-text-link) no-underline">
                    数据与隐私
                  </Link>
                  导出数据。30 天内可以撤销，之后全部清除，不能恢复。
                </FieldDescription>
              )}
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDeleting(false);
                  setConfirmName("");
                  setNameError(null);
                }}
              >
                取消
              </Button>
              <Button type="submit" variant="destructive" disabled={!confirmName.trim() || remove.isPending}>
                {remove.isPending && <Spinner />}
                确认删除
              </Button>
            </div>
          </form>
        )}
        <ConfirmDialog
          open={confirmTransfer}
          onOpenChange={setConfirmTransfer}
          title={`把账号所有权转给 ${target?.name ?? ""}？`}
          desc={`系统会给 ${target?.email ?? "对方"} 发确认邮件，链接 7 天有效；对方确认前你仍是所有者，确认后你保留管理员身份。再次发起转让会让之前的链接作废。`}
          confirmText="发送确认邮件"
          pending={transfer.isPending}
          onConfirm={() => transfer.mutate()}
        />
      </CardContent>
    </SettingsCard>
  );
}
