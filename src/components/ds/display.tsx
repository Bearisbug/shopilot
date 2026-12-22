import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

/** 黄色提示条：字 12/16，单行高 24，多行时文字离上下边各 4（3 加 1px 描边）；用 as="span" 放进按钮这类只收行内内容的地方 */
export function Notice({ as: Tag = "p", className, ...props }: { as?: "p" | "span" } & React.HTMLAttributes<HTMLElement>) {
  return <Tag className={cn("flex min-h-6 items-center gap-4 rounded-md border border-(--ui-notice-border) bg-(--ui-notice) px-2 py-[3px] text-xs", className)} {...props} />;
}

/** 灰标签：高 24，字 12/16 */
export function Tag({ className, ...props }: React.ComponentProps<typeof Badge>) {
  return <Badge variant="secondary" className={cn("h-6 rounded-md px-2 text-xs font-normal", className)} {...props} />;
}

/** 黑色小胶囊：高 18，全圆角，字 12/16，用在一行文字开头做来源标记 */
export function Pill({ className, ...props }: React.ComponentProps<typeof Badge>) {
  return <Badge className={cn("h-4.5 rounded-full bg-foreground px-1.5 font-normal text-background", className)} {...props} />;
}

const AVATAR_SIZE = {
  sm: "size-8 rounded-lg after:rounded-lg",
  md: "size-9 rounded-lg after:rounded-lg",
  xl: "size-18 rounded-lg after:rounded-lg",
} as const;

/** 人物头像：sm 32、md 36、xl 72，圆角都是 10；图片由调用方传入 */
export function PersonAvatar({ src, size = "md", className }: { src: string; size?: keyof typeof AVATAR_SIZE; className?: string }) {
  return (
    <Avatar className={cn(AVATAR_SIZE[size], className)}>
      <AvatarImage src={src} alt="" className="rounded-[inherit]" />
    </Avatar>
  );
}

/** 账号头像：36 圆、账号色底，白色首字母 */
export function AccountAvatar({ letter, className }: { letter: string; className?: string }) {
  return (
    <Avatar className={cn("size-9 after:hidden", className)}>
      <AvatarFallback className="bg-(--ui-account) text-sm font-semibold text-white">{letter}</AvatarFallback>
    </Avatar>
  );
}

/** 白卡片：圆角 24、内边距 24，用来收一组信息（如右栏的工单与订单） */
export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-3xl bg-card p-6", className)} {...props} />;
}

/** 气泡底：白底、1px 描边、圆角 10、内边距 12 */
export function Bubble({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-lg border bg-card p-3", className)} {...props} />;
}

/** 竖线分隔：高 14，在工具条和按钮组里隔开两组；深色底上用 tone="inverse" */
export function VDivider({ tone = "default", className }: { tone?: "default" | "inverse"; className?: string }) {
  return <Separator orientation="vertical" className={cn("data-[orientation=vertical]:h-3.5 data-[orientation=vertical]:self-center", tone === "inverse" && "bg-white/30", className)} />;
}

/** 阶段条：圆点之间等分，已过的段实线、未到的段点线，空心点填页面底色；文字对准各自的圆点，两端贴边 */
export function StepTrack({ steps, current }: { steps: readonly string[]; current: number }) {
  const last = steps.length - 1;
  return (
    <div className="[--dot:0.75rem]">
      <div aria-hidden="true" className="flex items-center">
        {steps.map((s, i) => (
          <span key={s} className={cn("flex items-center", i > 0 && "flex-1")}>
            {i > 0 && <span className={cn("flex-1 border-t-2 border-foreground", i > current && "border-dotted")} />}
            <span className={cn("size-(--dot) shrink-0 rounded-full border-2 border-foreground", i <= current ? "bg-foreground" : "bg-background")} />
          </span>
        ))}
      </div>
      <ol className="relative mt-2 h-4 text-xs font-semibold">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            style={{ left: `calc(var(--dot) / 2 + ${i} * (100% - var(--dot)) / ${last})` }}
            className={cn("absolute top-0 -translate-x-1/2 whitespace-nowrap", i === 0 && "translate-x-[calc(var(--dot)/-2)]", i === last && "-translate-x-[calc(100%-var(--dot)/2)]")}
          >
            {s}
          </li>
        ))}
      </ol>
    </div>
  );
}
