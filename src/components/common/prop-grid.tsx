import { cn } from "@/lib/utils";

/**
 * 属性块：同类短信息（状态、负责人、时间、金额、编号）并成两三列，标签在上、值在下，列对齐，块里不再加框。
 * 列数跟着所在容器的宽度走（容器查询）：窄于 18rem 一列，18rem 起两列，cols=3 时 36rem 起三列；放不下先降列，不截断。
 * 长文本（描述、备注、地址）给 Prop 传 wide，独占一整行。
 */
export function PropGrid({ cols = 2, className, children }: { cols?: 2 | 3; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("@container min-w-0", className)}>
      <dl className={cn("grid grid-cols-1 gap-x-group gap-y-3 @2xs:grid-cols-2", cols === 3 && "@xl:grid-cols-3")}>{children}</dl>
    </div>
  );
}

/**
 * 属性块里的一项。label 是一两个词的名词，不带冒号；值自己能说明是什么时（状态徽章、店铺标签）可以不放进属性块。
 * numeric：数字、金额、计数用等宽数字。wide：长文本独占一行。hint 只给读屏补充说明。
 */
export function Prop({ label, children, wide, numeric, hint, className }: { label: React.ReactNode; children: React.ReactNode; wide?: boolean; numeric?: boolean; hint?: string; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-tight", wide && "col-span-full", className)}>
      <dt className="type-note">{label}</dt>
      <dd className={cn("min-w-0 text-sm [overflow-wrap:anywhere]", numeric && "tabular-nums")}>
        {children}
        {hint && <span className="sr-only">{hint}</span>}
      </dd>
    </div>
  );
}
