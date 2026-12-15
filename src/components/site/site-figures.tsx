import { ListChecks, type LucideIcon, Package, Users } from "lucide-react";
import { cn } from "@/lib/utils";

/* 官网中后段的装饰线稿（PAGE-SITE）：订单、知识库、团队三张轴测薄片。
   整张图不带文字、不含可聚焦元素，自带 aria-hidden；线稿按 120 × 120 的平面画，轴测倾斜由 site-sections.css 的 .site-plate-face 负责。 */

export type PlateKind = "orders" | "knowledge" | "security";

const PLATE_KINDS: readonly PlateKind[] = ["orders", "knowledge", "security"];

const PINS: Record<PlateKind, LucideIcon> = { orders: Package, knowledge: ListChecks, security: Users };

const SHOP_DOTS = [36, 60, 84];

function Glyph({ kind }: { kind: PlateKind }) {
  return (
    <svg viewBox="0 0 120 120" focusable="false" className="site-glyph">
      {kind === "orders" && (
        <>
          {/* 一条配送路线：走过的一段是实线，剩下的是虚线，终点是包裹；下面两行是订单 */}
          <path className="site-glyph-quiet" strokeDasharray="1 7" d="M26 34h30a8 8 0 0 1 8 8v20a8 8 0 0 0 8 8h12" />
          <path className="site-glyph-signal" d="M26 34h30a8 8 0 0 1 8 8v20a8 8 0 0 0 8 8" />
          <circle className="site-glyph-solid" cx="26" cy="34" r="4.5" />
          <rect x="84" y="60" width="20" height="20" rx="4" />
          <path className="site-glyph-quiet" d="M26 92h34M26 102h20" />
        </>
      )}
      {kind === "knowledge" && (
        <>
          {/* 一张经验卡：第一步在上，三个分支挂在同一根竖线下面 */}
          <path className="site-glyph-bar" d="M26 30h40" />
          <path className="site-glyph-signal" d="M32 40v44M32 56h10M32 70h10M32 84h10" />
          <path className="site-glyph-bar site-glyph-quiet" d="M50 56h44M50 70h30M50 84h38" />
        </>
      )}
      {kind === "security" && (
        <>
          {/* 九家店铺；外框是全部店铺，内框是分给一位成员的那几家 */}
          <rect className="site-glyph-quiet" x="22" y="22" width="76" height="76" rx="12" />
          <rect className="site-glyph-signal" x="28" y="28" width="40" height="64" rx="9" />
          {SHOP_DOTS.flatMap((x) => SHOP_DOTS.map((y) => <circle key={`${x}-${y}`} className="site-glyph-solid" cx={x} cy={y} r="3.6" />))}
        </>
      )}
    </svg>
  );
}

/** 一张轴测薄片：底层是纸色线稿，上层是点亮后的橙底线稿，两层同形，点亮只改上层的不透明度；图钉保持正立 */
export function Plate({ kind, className }: { kind: PlateKind; className?: string }) {
  const Pin = PINS[kind];
  return (
    <div aria-hidden="true" className={cn("site-plate", className)} data-plate={kind}>
      <div className="site-plate-face">
        <Glyph kind={kind} />
        <div className="site-plate-lit">
          <Glyph kind={kind} />
        </div>
      </div>
      <span className="site-plate-pin">
        <Pin className="size-4" />
      </span>
    </div>
  );
}

/** 三张薄片叠成一摞，订单在最上。读到哪一章，哪一张抬起并点亮（滚动驱动，见 site-sections.css） */
export function PlateStack() {
  return (
    <div className="site-plates">
      {PLATE_KINDS.map((kind) => (
        <Plate key={kind} kind={kind} />
      ))}
    </div>
  );
}
