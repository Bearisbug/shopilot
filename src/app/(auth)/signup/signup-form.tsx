"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { signupBody, type SignupBody } from "@/contracts/auth";
import { TIMEZONES } from "@/contracts/common";
import { PasswordInput } from "@/components/forms/password-input";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api } from "@/lib/api";
import { TIMEZONE_LABEL } from "@/lib/format";
import { AuthField, AuthFooter, AuthHeader, AuthNotice, authAction, authLink } from "../auth-parts";

// 一句说明按词组换行：词组之间放 <wbr>，只在这些位置断行，各行长度相近，词不拆开，末行不剩一两个字。
// 字放大到一个词组也放不下时，仍可在词内断开，不横向溢出。
const phrased = "block text-balance break-keep wrap-anywhere";

/**
 * 时区选项的文字，如「Asia/Kuala_Lumpur（UTC+8）」。放不下时在时区名和偏移之间换行，偏移那一段不拆开。
 * 下拉框里显示的选中值是同一段内容；下拉框给选中值设了单行截断，外层的 whitespace-normal 把它改回可换行。
 */
function TimezoneLabel({ tz }: { tz: string }) {
  const [name, offset] = TIMEZONE_LABEL[tz].split(/(?=（)/);
  return (
    <span className="whitespace-normal">
      {name}
      <wbr />
      <span className="whitespace-nowrap">{offset}</span>
    </span>
  );
}

export function SignupForm() {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<SignupBody>({
    resolver: zodResolver(signupBody),
    mode: "onTouched",
    defaultValues: { email: "", password: "", name: "", merchantName: "", timezone: "Asia/Kuala_Lumpur" },
  });

  async function onSubmit(values: SignupBody) {
    setFormError(null);
    try {
      await api.post("/api/v1/signup", values);
      router.replace("/shops/connect");
    } catch (e) {
      if (e instanceof ApiError && e.type === "duplicate") form.setError("email", { type: "duplicate", message: "这个邮箱已经注册过，请直接登录。" }, { shouldFocus: true });
      else setFormError(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : "注册没有成功，请重试。");
    }
  }

  const text = (name: "email" | "name" | "merchantName", label: string, opts: { type?: string; autoComplete: string; placeholder?: string }) => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <AuthField
          id={name}
          label={label}
          error={
            fieldState.error && (
              <>
                {fieldState.error.message}
                {fieldState.error.type === "duplicate" && (
                  <Link href={`/login?email=${encodeURIComponent(field.value)}`} className={`${authLink} ms-1`}>
                    去登录
                  </Link>
                )}
              </>
            )
          }
        >
          <Input {...field} id={name} type={opts.type ?? "text"} autoComplete={opts.autoComplete} placeholder={opts.placeholder} aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? `${name}-error` : undefined} />
        </AuthField>
      )}
    />
  );

  return (
    <>
      <AuthHeader title="注册商户">
        <span className={phrased}>
          注册人成为<wbr />商户的管理员<wbr />和账号所有者。
        </span>
      </AuthHeader>
      {/* 当前步是实心圆点加粗字，下一步是空心圆点 */}
      <ol aria-label="开通步骤" className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm">
        <li aria-current="step" className="flex items-center gap-1.5 font-medium">
          <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-xs text-primary-foreground tabular-nums">
            1
          </span>
          创建商户
        </li>
        <li className="flex items-center gap-1.5 text-muted-foreground before:me-0.5 before:h-px before:w-5 before:bg-(--aui-border-strong)">
          <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full border border-(--aui-border-strong) text-xs tabular-nums">
            2
          </span>
          接入店铺
        </li>
      </ol>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="mt-7 flex flex-col gap-5">
        <FieldGroup className="gap-4 min-[30rem]:gap-5">
          {text("email", "工作邮箱", { type: "email", autoComplete: "email" })}
          <Controller
            name="password"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField id="password" label="密码" aside={<FieldDescription id="password-hint">至少 10 位</FieldDescription>} error={fieldState.error?.message}>
                <PasswordInput {...field} id="password" autoComplete="new-password" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "password-hint password-error" : "password-hint"} />
              </AuthField>
            )}
          />
          {text("name", "你的姓名", { autoComplete: "name" })}
          {text("merchantName", "商户名", { autoComplete: "organization", placeholder: "公司或店铺品牌名" })}
          <Controller
            name="timezone"
            control={form.control}
            render={({ field }) => (
              <AuthField
                id="timezone"
                label="商户时区"
                hint={
                  <span className={phrased}>
                    用于看板切日<wbr />与接待时间，<wbr />之后可在商户设置里改。
                  </span>
                }
              >
                <Select value={field.value} onValueChange={field.onChange}>
                  {/* 选中值一行放不下时换行，下拉框跟着长高；一行放得下时仍是和输入框一样的高度 */}
                  <SelectTrigger id="timezone" className="w-full text-start data-[size=default]:h-auto" aria-describedby="timezone-hint">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEZONES.map((tz) => (
                      <SelectItem key={tz} value={tz} className="pointer-coarse:min-h-11">
                        <TimezoneLabel tz={tz} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </AuthField>
            )}
          />
        </FieldGroup>
        {formError && <AuthNotice tone="error">{formError}</AuthNotice>}
        <Button type="submit" size="lg" className={authAction} disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner aria-hidden="true" />}创建商户
        </Button>
      </form>
      <AuthFooter prompt="已有账号？" href="/login">
        登录
      </AuthFooter>
    </>
  );
}
