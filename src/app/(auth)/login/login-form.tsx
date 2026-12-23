"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { Me } from "@/contracts/auth";
import { PasswordInput } from "@/components/forms/password-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api } from "@/lib/api";
import { homePath } from "@/lib/home";
import { cn } from "@/lib/utils";
import { AuthField, AuthFooter, AuthHeader, AuthNotice, authAction } from "../auth-parts";

const schema = z.object({
  email: z.string().trim().email("请输入正确的邮箱"),
  password: z.string().min(1, "请输入密码"),
  rememberMe: z.boolean(),
});
type Values = z.infer<typeof schema>;

function safeNext(raw: string | null): string | null {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : null;
}

function lockFor(email: string, seconds: number) {
  const at = Date.now();
  return { email: email.trim().toLowerCase(), at, until: at + seconds * 1000 };
}

function mmss(seconds: number) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// 锁定提示由 locked 决定显示，不写进 formError：formError 到下次提交才清，换了邮箱或倒计时结束后它还会留在页面上
const LOCK_NOTICE = "连续输错密码次数过多，这个账号暂时不能登录。忘了密码可以先点「忘记密码」重置。";

/** next、email、notice 来自地址参数，由页面在服务端读好传入：登录后的去向、预填的邮箱、进页面时就要显示的说明。 */
export function LoginForm({ next, email: presetEmail, notice }: { next: string | null; email: string; notice: "reset" | "expired" | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  // 登录失败的说明记着是哪个邮箱提交的，只在邮箱框里还是那个邮箱时显示：换了邮箱不显示，回包晚到、邮箱已经改掉时也不会挂到别的邮箱下面
  const [loginError, setLoginError] = useState<{ email: string; text: string } | null>(null);
  const [step, setStep] = useState<"password" | "totp">("password");
  // 两步验证：验证器的 6 位码，或开启时保存的备用码（每个只能用一次）
  const [method, setMethod] = useState<"totp" | "backup">("totp");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // 找回密码的请求没回来之前不发第二个。拦截看 ref：连点时第二下早于重渲染，只看 state 拦不住；state 只管按钮上的等待显示
  const forgotPending = useRef(false);
  const [forgotBusy, setForgotBusy] = useState(false);
  // 连续输错被锁定（423）：按服务端给的剩余秒数倒计时，只锁这一个邮箱
  const [lock, setLock] = useState<{ email: string; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: presetEmail, password: "", rememberMe: true } });
  const email = useWatch({ control: form.control, name: "email" });
  const emailKey = email.trim().toLowerCase();
  const lockLeft = lock && lock.email === emailKey ? (lock.until - now) / 1000 : 0;
  const locked = lockLeft > 0;
  // 当前显示哪一屏。进页面的那一屏不做入场；之后每换一屏（密码、验证码、备用码），新内容淡入一次
  const view = step === "password" ? "password" : method;
  const [swapped, setSwapped] = useState(false);
  const swap = swapped ? "auth-swap" : undefined;

  // 进页面时把焦点放进第一个要填的框：邮箱已预填就落在密码。只在鼠标键盘设备上做，触屏上聚焦会直接弹出软键盘。
  // 聚焦本身不带滚动：短窗口里从注册页底部切过来时，视口正由 LoginFrame 平滑带回页首，浏览器为了露出输入框的那一下会一帧跳过去。
  // 页面停在页首时（直接打开）再把这个框露出来，窗口很矮、落在密码框时它可能在视口下方
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const el = document.getElementById(form.getValues("email") ? "password" : "email");
    el?.focus({ preventScroll: true });
    if (!window.scrollY) el?.scrollIntoView({ block: "nearest" });
  }, [form]);

  useEffect(() => {
    if (!lock) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= lock.until) setLock(null);
    }, 1000);
    return () => clearInterval(t);
  }, [lock]);

  async function afterLogin() {
    // 身份变了：清掉登录前缓存的数据（如邀请页「请先登录」的预览），回跳后的页面重新取数
    qc.clear();
    const me = await api.get<Me>("/api/v1/me");
    const target = safeNext(next) ?? homePath(me.active.permissions);
    // 商户要求先开两步验证：带上原目标，开好后回到那里（如飞书卡片的认领链接）
    router.replace(me.twoFactorRequired ? `/account/security?next=${encodeURIComponent(target)}` : target);
  }

  async function onSubmit(values: Values) {
    setLoginError(null);
    setBusy(true);
    try {
      const res = await api.post<{ twoFactorRedirect?: boolean }>("/api/auth/sign-in/email", values);
      if (res.twoFactorRedirect) {
        setCode("");
        setMethod("totp");
        setSwapped(true);
        setStep("totp");
        return;
      }
      await afterLogin();
    } catch (e) {
      const retryAfter = e instanceof ApiError && e.type === "locked" ? Number(e.problem.extra?.retryAfter) : 0;
      if (retryAfter > 0) {
        const l = lockFor(values.email, retryAfter);
        setNow(l.at);
        setLock({ email: l.email, until: l.until });
      } else {
        setLoginError({ email: values.email.trim().toLowerCase(), text: e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : "登录没有成功，请重试。" });
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifySecondFactor(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      if (method === "backup") await api.post("/api/auth/two-factor/verify-backup-code", { code: code.trim(), trustDevice: false });
      else await api.post("/api/auth/two-factor/verify-totp", { code, trustDevice: false });
      await afterLogin();
    } catch (err) {
      const fallback = method === "backup" ? "备用码不正确或已经用过。" : "验证码不正确。";
      // 认证服务对备用码错误只回英文原文（invalid_backup_code），这里换成中文说明
      const badBackup = err instanceof ApiError && method === "backup" && err.problem.code === "invalid_backup_code";
      setFormError(err instanceof ApiError ? (badBackup ? fallback : (err.problem.detail ?? fallback)) : "验证没有成功，请重试。");
    } finally {
      setBusy(false);
    }
  }

  function switchMethod() {
    setMethod((m) => (m === "totp" ? "backup" : "totp"));
    setCode("");
    setFormError(null);
  }

  function backToPassword() {
    setStep("password");
    setCode("");
    setFormError(null);
    form.setValue("password", "");
  }

  async function forgot() {
    if (forgotPending.current) return;
    forgotPending.current = true;
    try {
      // 邮箱没填对：焦点回到邮箱框，错误留在框下，不发请求
      if (!(await form.trigger("email", { shouldFocus: true }))) return;
      const email = form.getValues("email");
      setForgotBusy(true);
      await api.post("/api/v1/password/forgot", { email });
      toast.success(`如果 ${email} 已注册，重置链接已发到这个邮箱，30 分钟内有效。`);
    } catch (e) {
      toast.error(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : "发送没有成功，请重试。");
    } finally {
      forgotPending.current = false;
      setForgotBusy(false);
    }
  }

  if (step === "totp") {
    const backup = method === "backup";
    // 验证码多于 6 位才提示检查位数；1 到 5 位是还没输完，不算错
    const tooLong = !backup && code.length > 6;
    return (
      <div key={view} className={swap}>
        <AuthHeader title="两步验证" hintId="second-factor-hint">
          {backup ? "输入开启两步验证时保存的备用码，每个备用码只能用一次。" : "打开验证器 App，输入 6 位验证码。"}
        </AuthHeader>
        <form onSubmit={verifySecondFactor} noValidate className="mt-7 flex flex-col gap-5">
          {formError && (
            <AuthNotice tone="error" id="second-factor-error">
              {formError}
            </AuthNotice>
          )}
          <AuthField id="totp" label={backup ? "备用码" : "验证码"} error={tooLong ? `验证码是 6 位数字，现在有 ${code.length} 位，请检查位数并删掉多出的部分。` : undefined}>
            {backup ? (
              <Input id="totp" name="code" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="done" required placeholder="例如 Ab1cD-2eF3g" aria-describedby={formError ? "second-factor-hint second-factor-error" : "second-factor-hint"} className="font-mono" value={code} onChange={(e) => setCode(e.target.value.replace(/\s/g, ""))} autoFocus />
            ) : (
              // 这里不能设 maxLength：浏览器会先按它截断粘贴的内容，「123 456」只剩「123 45」，七位数字被悄悄截成六位。超过六位的原样留在框里并提示检查位数，按钮保持禁用
              <Input id="totp" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" enterKeyHint="done" required aria-invalid={tooLong} aria-describedby={`second-factor-hint${tooLong ? " totp-error" : ""}${formError ? " second-factor-error" : ""}`} className="font-mono text-base tracking-[0.25em] md:text-base" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
            )}
          </AuthField>
          <Button type="submit" size="lg" className={authAction} disabled={busy || (backup ? code.length === 0 : code.length !== 6)}>
            {busy && <Spinner aria-hidden="true" />}验证并登录
          </Button>
        </form>
        {/* 两个文字按钮上下相邻：触屏上各占 44px 高、不留间隙，命中区不重叠 */}
        <div className="mt-6 flex flex-col items-center gap-2 pointer-coarse:mt-4 pointer-coarse:gap-0">
          <Button type="button" variant="link" className="py-1 text-center whitespace-normal pointer-coarse:min-h-11" onClick={switchMethod}>
            {backup ? "改用验证器验证码" : "手机不在身边？改用备用码"}
          </Button>
          <Button type="button" variant="link" className="py-1 pointer-coarse:min-h-11" onClick={backToPassword}>
            <ArrowLeftIcon aria-hidden="true" />
            返回重新输入密码
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div key={view} className={swap}>
      <AuthHeader title="登录 Shopilot">用工作邮箱进入你的店铺与会话</AuthHeader>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="mt-7 flex flex-col gap-5">
        {notice === "reset" ? <AuthNotice tone="done">密码已重置，其他设备上的登录已全部退出。请用新密码登录。</AuthNotice> : notice === "expired" ? <AuthNotice tone="info">登录已失效或已在其他设备退出，请重新登录。</AuthNotice> : null}
        {locked && <AuthNotice tone="error">{LOCK_NOTICE}</AuthNotice>}
        {!locked && loginError && loginError.email === emailKey && <AuthNotice tone="error">{loginError.text}</AuthNotice>}
        <FieldGroup className="gap-4 min-[30rem]:gap-5 pointer-coarse:gap-5">
          <Controller
            name="email"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField id="email" label="邮箱" error={fieldState.error?.message}>
                <Input
                  {...field}
                  // 「忘记密码」报出的邮箱错误不经过登录提交，表单不会随输入重验：改对了当场撤掉，只看邮箱、不碰密码框
                  onChange={(e) => {
                    field.onChange(e);
                    if (fieldState.error && schema.shape.email.safeParse(e.target.value).success) form.clearErrors("email");
                  }}
                  id="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required placeholder="工作邮箱" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "email-error" : undefined} />
              </AuthField>
            )}
          />
          <Controller
            name="password"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField
                id="password"
                label="密码"
                error={fieldState.error?.message}
                aside={
                  // 触屏上命中区向上外扩到 44px 左右，往下只留到密码框上沿，不盖住密码框
                  // 等回复时转圈挂在按钮前面、按钮盒子之外：按钮的文字、宽高和位置都不变。不用 disabled，焦点留在按钮上
                  <Button type="button" variant="link" aria-busy={forgotBusy || undefined} className="-my-1.5 py-1 aria-busy:cursor-progress pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-top-3.5 pointer-coarse:before:-bottom-0.5" onClick={forgot}>
                    {forgotBusy && <Spinner aria-hidden="true" className="absolute inset-y-0 end-full my-auto me-1.5" />}
                    忘记密码
                  </Button>
                }
              >
                <PasswordInput {...field} id="password" autoComplete="current-password" enterKeyHint="done" required autoFocus={swapped} aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "password-error" : undefined} />
              </AuthField>
            )}
          />
          <Controller
            name="rememberMe"
            control={form.control}
            render={({ field }) => (
              <label className="flex cursor-pointer items-center gap-2 self-start py-1 text-sm pointer-coarse:min-h-11">
                <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />7 天内保持登录
              </label>
            )}
          />
        </FieldGroup>
        <Button type="submit" size="lg" className={cn(authAction, "tabular-nums")} disabled={busy || locked}>
          {busy && <Spinner aria-hidden="true" />}
          {locked ? `登录（${mmss(lockLeft)} 后可再试）` : "登录"}
        </Button>
      </form>
      <AuthFooter prompt="还没有商户？" href="/signup">
        注册商户
      </AuthFooter>
    </div>
  );
}
