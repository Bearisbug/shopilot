import { PersonAvatar as BasePersonAvatar } from "@/components/common/person-avatar";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Media } from "./media";

/** 黄色提示条：字 12/16，单行高 24，多行时文字离上下边各 4（3 加 1px 描边）；用 as="span" 放进按钮这类只收行内内容的地方 */
export function Notice({ as: Tag = "p", className, ...props }: { as?: "p" | "span" } & React.HTMLAttributes<HTMLElement>) {
  return <Tag className={cn("flex min-h-6 items-center gap-4 rounded-md border border-(--ui-notice-border) bg-(--ui-notice) px-2 py-[3px] text-xs", className)} {...props} />;
}

const TAG_TONE = {
  neutral: "font-normal",
  solid: "bg-(--ui-tag-solid) font-medium text-white",
  overdue: "rounded-sm border-(--ui-overdue-line) bg-(--ui-overdue) font-medium text-white",
} as const;

const TAG_SIZE = { s: "h-4.5 px-1.5", m: "h-6 px-2", l: "h-7 rounded-lg px-4 text-base font-medium" } as const;

/** 标签：字 12/16，默认高 24，跟在一行文字后面用 s（高 18），单独占一列用 l（高 28、字 16）。neutral 浅灰标来源，solid 深灰标事件状态，overdue 红底深红描边标超时 */
export function Tag({ tone = "neutral", size = "m", className, ...props }: { tone?: keyof typeof TAG_TONE; size?: keyof typeof TAG_SIZE } & React.ComponentProps<typeof Badge>) {
  return <Badge variant="secondary" className={cn("rounded-md text-xs", TAG_TONE[tone], TAG_SIZE[size], className)} {...props} />;
}

/** 黑色小胶囊：高 18，全圆角，字 12/16，用在一行文字开头做来源标记 */
export function Pill({ className, ...props }: React.ComponentProps<typeof Badge>) {
  return <Badge className={cn("h-4.5 rounded-full bg-(--ui-solid) px-1.5 font-normal text-background", className)} {...props} />;
}

const AVATAR_SIZE = {
  sm: "size-8",
  md: "size-9",
  xl: "size-18",
} as const;

/** 人的头像：sm 32、md 36、xl 72；买家用圆角 10，自己的账号用 round 圆形。有自定义头像（src）用自定义的，没有就按名字生成默认头像 */
export function PersonAvatar({ size = "md", round, className, ...props }: { name: string; src?: string | null; size?: keyof typeof AVATAR_SIZE; round?: boolean; className?: string }) {
  return <BasePersonAvatar className={cn(AVATAR_SIZE[size], round ? "rounded-full" : "rounded-lg", className)} {...props} />;
}

/** 白卡片：圆角 24、内边距 24，用来收一组信息（如右栏的工单与订单） */
export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-3xl bg-card p-6", className)} {...props} />;
}

/** 气泡底：1px 描边、圆角 10、内边距 12。我方是卡片底；对方（from="buyer"）的底色只留 10%；没发出去（failed）整块变红，描边 50%，底色 5%，里面不要再放灰字，看不清 */
export function Bubble({ from = "agent", failed, className, ...props }: { from?: "buyer" | "agent"; failed?: boolean } & React.ComponentProps<"div">) {
  return <div className={cn("rounded-lg border p-3 transition-colors", failed ? "border-(--ui-overdue)/50 bg-(--ui-overdue)/5 text-foreground" : from === "buyer" ? "bg-card/10" : "bg-card", className)} {...props} />;
}

/** 同一个人连着发的一组消息：头像在气泡外侧，买家在左、我方在右，顶边和第一条齐平，滚动时吸顶，跟着这一组走。
    头像 36，离气泡和栏边各 16，对面留出同样宽，双方气泡左右对齐；栏窄于 448 时间距收到 8，对面不留 */
export function MessageGroup({ from, avatar, children, className }: { from: "buyer" | "agent"; avatar: React.ReactNode; children: React.ReactNode; className?: string }) {
  const buyer = from === "buyer";
  return (
    <div className="@container">
      <div className={cn("flex gap-2 @md:gap-4", buyer ? "@md:pr-13" : "flex-row-reverse @md:pl-13", className)}>
        <div className={cn(PINNED, "shrink-0 self-start")}>{avatar}</div>
        <div className={cn("flex min-w-0 flex-1 flex-col gap-2", buyer ? "items-start" : "items-end")}>{children}</div>
      </div>
    </div>
  );
}

/** 消息里的图片和视频：一张是 100 见方；连着几张排成宫格，视频的 src 给封面，右下角标时长；间隔 4，2 张和 4 张排两列，其余排三列，地方不够时一起缩小。点一张打开看大图；data-anchor 用来从链接找回这一张 */
export function ImageGrid({ images, alt, onOpen }: { images: readonly { id: string; src: string; /** 视频才有 */ duration?: string }[]; alt: string; onOpen: (id: string) => void }) {
  const count = images.length;
  const cols = count === 4 ? 2 : Math.min(count, 3);
  return (
    <div style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, width: cols * 104 - 4 }} className="grid max-w-full gap-1">
      {images.map(({ id, src, duration }, i) => (
        <button key={id} type="button" data-anchor={id} aria-label={duration && `播放视频，时长 ${duration}`} onClick={() => onOpen(id)} className="state-layer focus-ring relative aspect-square cursor-pointer overflow-hidden rounded-xl">
          <Media src={src} alt={count > 1 ? `${alt}，第 ${i + 1} 张` : alt} />
          {duration && <Duration>{duration}</Duration>}
        </button>
      ))}
    </div>
  );
}

/** 视频封面右下角的时长 */
export function Duration({ children }: { children: string }) {
  return <span className="t-micro absolute right-1.5 bottom-1.5 rounded-sm bg-black/50 px-1 text-white tabular-nums">{children}</span>;
}

/** 浮在滚动内容上面的底：70% 的页面底色加 20 的背景模糊，后面的内容隐约透出来。筛选栏、输入区、日期胶囊都用它，不用实底 */
export const FROST = "bg-background/70 backdrop-blur-[20px]";

/** 吸顶，离滚动区顶边 8；上面浮着提示条时，滚动区写 --pin（提示条占多高），跟着往下让 */
const PINNED = "sticky top-[calc(0.5rem+var(--pin,0px))] transition-[top] duration-(--motion-duration-move) ease-(--motion-ease-move) motion-reduce:transition-none";

/** 日期：居中小胶囊，滚动时吸顶 */
export function DayLabel({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn(PINNED, FROST, "t-micro z-10 mx-auto w-fit rounded-full px-2 py-0.5 text-muted-foreground", className)} {...props} />;
}

/** 商品图：圆角 10，图片边缘压一圈 1px 半透明黑线，浅色图也有清楚的边；下面带一层柔和阴影。尺寸用 size-* 给 */
export function ProductImage({ src, className, ref }: { src: string; className?: string; ref?: React.Ref<HTMLSpanElement> }) {
  return (
    <span ref={ref} data-product-image="" className={cn("relative shrink-0 overflow-hidden rounded-lg shadow-(--ui-shadow-sm) after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/15 in-data-[theme=dark]:after:border-white/15", className)}>
      <Media src={src} />
    </span>
  );
}

/** 商品卡：高 78，外圆角 14 = 图片圆角 10 + 四周留白 4（含 1px 描边）。标题最多 3 行、贴着图片上沿，价格贴着下沿 */
export function ProductCard({ image, title, price, className, ref }: { image: string; title: string; price: string; className?: string; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className={cn("ui-crdc flex w-fit max-w-[min(100%,18.5rem)] gap-2.5 rounded-[14px] border bg-card p-[3px] pr-2", className)}>
      <ProductImage src={image} className="size-17.5" />
      <div className="flex min-w-0 flex-col justify-between">
        <p className="t-micro line-clamp-3">{title}</p>
        <p className="text-xs font-medium tabular-nums">{price}</p>
      </div>
    </div>
  );
}

/** 竖线分隔：高 14，在工具条和按钮组里隔开两组；深色底上用 tone="inverse" */
export function VDivider({ tone = "default", className }: { tone?: "default" | "inverse"; className?: string }) {
  return <Separator orientation="vertical" className={cn("data-[orientation=vertical]:h-3.5 data-[orientation=vertical]:self-center", tone === "inverse" && "bg-white/30", className)} />;
}

/** 阶段条：圆点之间等分，已过的段实线、未到的段点线，空心点填页面底色；当前点外面有一圈直径 20 的脉冲光圈。文字对准各自的圆点，两端贴边 */
export function StepTrack({ steps, current }: { steps: readonly string[]; current: number }) {
  const last = steps.length - 1;
  return (
    <div className="[--dot:0.75rem]">
      <div aria-hidden="true" className="flex items-center">
        {steps.map((s, i) => (
          <span key={s} className={cn("flex items-center", i > 0 && "flex-1")}>
            {i > 0 && <span className={cn("flex-1 border-t-2 border-(--ui-solid-line)", i > current && "border-dotted")} />}
            <span className="relative size-(--dot) shrink-0">
              {i === current && <span className="ds-halo absolute -inset-1 rounded-full bg-(--ui-halo)" />}
              <span className={cn("absolute inset-0 rounded-full border-2", i <= current ? "border-(--ui-solid) bg-(--ui-solid)" : "border-(--ui-solid-line) bg-background")} />
            </span>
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

/** 骨架块：加载时按真内容的大小摆，圆角 7，大块自己写圆角 */
export function Bone({ className }: { className?: string }) {
  return <Skeleton className={cn("rounded-md", className)} />;
}

/** 平台事件：夹在消息中间的一行小字，第二行灰字是平台原文 */
export function EventNote({ text, time, original }: { text: string; time: string; original: string }) {
  return (
    <p className="t-micro my-2 text-center">
      {text} · {time}
      <br />
      <span className="text-muted-foreground">原文 </span>
      <span lang="en">{original}</span>
    </p>
  );
}
