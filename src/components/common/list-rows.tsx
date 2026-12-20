import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * 行列表：行与行之间一条细线，不给每行单独加框；选中行用浅底。外面要不要套面板由页面决定，套了就不要再给行加框。
 * 行可以拖动或当作对象挑选时才改用带框的卡片（Card）。
 */
export function ListRows({ className, children, ...rest }: React.ComponentProps<"ul">) {
  return (
    <ul className={cn("divide-y divide-line", className)} {...rest}>
      {children}
    </ul>
  );
}

/**
 * 一行：四角固定含义。左上 title（是什么），右上 status（状态、优先级），左下 meta（时间、编号、店铺），右下 trailing（负责人或下一步操作）。
 * leading 放头像或图标，对着两行居中。href：整行都是链接（标题上的链接盖住整行），行里其他按钮照样能单独点。
 * 同一种对象在各页都按这四个位置放，就不用再写「状态：」「负责人：」这类前缀。
 */
export function ListRow({ title, status, meta, trailing, leading, href, selected, className }: { title: React.ReactNode; status?: React.ReactNode; meta?: React.ReactNode; trailing?: React.ReactNode; leading?: React.ReactNode; href?: string; selected?: boolean; className?: string }) {
  return (
    <li
      aria-current={selected ? "true" : undefined}
      className={cn("relative flex min-w-0 items-center gap-3 px-2 py-3", href && "state-layer", selected && "bg-accent", className)}
    >
      {leading && <span className="flex shrink-0 items-center">{leading}</span>}
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5">
        <div className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {href ? (
            <Link href={href} className="focus-ring rounded-sm after:absolute after:inset-0 after:content-['']">
              {title}
            </Link>
          ) : (
            title
          )}
        </div>
        <div className="relative z-[1] flex shrink-0 items-center justify-end gap-2 text-sm">{status}</div>
        {(meta || trailing) && (
          <>
            <div className="min-w-0 type-note">{meta}</div>
            <div className="relative z-[1] flex shrink-0 items-center justify-end gap-2 text-sm">{trailing}</div>
          </>
        )}
      </div>
    </li>
  );
}
