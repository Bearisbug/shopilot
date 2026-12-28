import type { ComponentProps } from "react";

/** 一倍屏上的宽高。两倍屏另有一张，画面相同 */
export const SIZE = { vn: [204, 129], my: [134, 141], th: [181, 133], id: [216, 134], ph: [211, 142], sg: [251, 165] } as const;

export type Market = keyof typeof SIZE;
export const MARKETS = Object.keys(SIZE) as Market[];

/** 标志里最前面那只气泡，写着一个站点的买家怎么开口（PAGE-SITE）。装饰，读屏不念。图由 brand/render 出 */
export function Hi({ from, ...rest }: { from: Market } & Omit<ComponentProps<"img">, "src" | "srcSet" | "alt">) {
  const [width, height] = SIZE[from];
  return <img src={`/site/hi-${from}-1.webp`} srcSet={`/site/hi-${from}-1.webp 1x, /site/hi-${from}-2.webp 2x`} alt="" width={width} height={height} draggable={false} data-from={from} {...rest} />;
}
