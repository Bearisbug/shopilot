"use client";

import { CircleAlertIcon, CircleCheckIcon, InfoIcon } from "lucide-react";
import Link from "next/link";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// 认证卡片里各页共用的部件：标题、字段、提示条、按钮与链接的样式、底部入口、加载占位。
// 外壳（衬底、卡片、标志）在 login/login-stage.tsx。

/** 卡片里的整行按钮，配 size="lg" 用。文字放不下时换行、按钮跟着长高，长邮箱和倒计时都不会被裁掉。 */
export const authAction = "h-auto min-h-10 w-full py-2 text-center whitespace-normal wrap-anywhere";

/** 卡片里的文字链接。 */
export const authLink = "focus-ring rounded-sm font-medium text-(--semantic-color-text-link) underline-offset-4 hover:underline";

/** 卡片标题和它下面的一句说明，居中。说明要被输入框引用（aria-describedby）时传 hintId。 */
export function AuthHeader({ title, hintId, children }: { title: React.ReactNode; hintId?: string; children?: React.ReactNode }) {
  return (
    <div className="text-center">
      <h1 className="text-2xl font-semibold tracking-tight text-balance wrap-anywhere">{title}</h1>
      {children && (
        <p id={hintId} className="mt-2 text-sm text-pretty wrap-anywhere text-muted-foreground">
          {children}
        </p>
      )}
    </div>
  );
}

/**
 * 一个字段：标签、控件、标签行右侧的附属项（aside）、控件下方的说明（hint）或报错（error）。
 * 报错的 id 是 `${id}-error`，说明的 id 是 `${id}-hint`，控件的 aria-describedby 由调用方按这两个 id 写。
 * aside 在视觉上和标签同排，在源码里排在控件后面：从上一个输入框按 Tab 直接进这个控件，不会先落到附属的按钮上。
 */
export function AuthField({ id, label, aside, hint, error, children }: { id: string; label: string; aside?: React.ReactNode; hint?: React.ReactNode; error?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Field data-invalid={Boolean(error)} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
      <FieldLabel htmlFor={id} className="col-start-1 row-start-1">
        {label}
      </FieldLabel>
      <div className="col-span-2 row-start-2">{children}</div>
      {aside && <div className="col-start-2 row-start-1 flex">{aside}</div>}
      {error ? (
        <FieldError id={`${id}-error`} className="col-span-2 row-start-3 wrap-anywhere">
          {error}
        </FieldError>
      ) : hint ? (
        <FieldDescription id={`${id}-hint`} className="col-span-2 row-start-3">
          {hint}
        </FieldDescription>
      ) : null}
    </Field>
  );
}

// 报错出现时把它滚到看得见的位置：短屏或软键盘弹起时，它可能在视口外
function reveal(el: HTMLElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}

/** 表单里的提示条。出错用 alert 立即读出；其余是进页面时就在的说明。 */
export function AuthNotice({ tone, id, children }: { tone: "error" | "done" | "info"; id?: string; children: React.ReactNode }) {
  const error = tone === "error";
  const Icon = error ? CircleAlertIcon : tone === "done" ? CircleCheckIcon : InfoIcon;
  return (
    <p id={id} role={error ? "alert" : "status"} ref={error ? reveal : undefined} className={cn("flex gap-2 rounded-md px-3 py-2.5 text-sm", error ? "bg-(--semantic-color-feedback-error-soft) text-destructive" : "bg-muted")}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

/** 卡片底部去另一个认证页的入口，如「还没有商户？注册商户」。触屏上链接的命中区上下各外扩到 44px，外形不变。 */
export function AuthFooter({ prompt, href, children }: { prompt: string; href: string; children: React.ReactNode }) {
  return (
    <p className="mt-6 text-center text-sm text-muted-foreground">
      {prompt}
      <Link href={href} className={cn(authLink, "relative pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-inset-y-3")}>
        {children}
      </Link>
    </p>
  );
}

/** 卡片内容还在取数时的占位：标题、说明、主按钮各一条，和取到之后的排布对位。 */
export function AuthPending() {
  const bar = "animate-none bg-muted motion-safe:animate-pulse";
  return (
    <div role="status" className="flex flex-col items-center">
      <span className="sr-only">加载中</span>
      <Skeleton aria-hidden="true" className={cn(bar, "h-8 w-40 max-w-full")} />
      <Skeleton aria-hidden="true" className={cn(bar, "mt-2 h-5 w-64 max-w-full")} />
      <Skeleton aria-hidden="true" className={cn(bar, "mt-7 h-10 w-full")} />
    </div>
  );
}
