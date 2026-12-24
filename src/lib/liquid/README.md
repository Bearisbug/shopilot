## 几块融成一块

`Liquid` 的第一块是主体，其余是副块。改 `blobs` 里的位置和大小，形状就流过去；同一个 `id` 是同一块，多出来的从主体里长出来，去掉的缩回去。坐标是容器里的像素。

```tsx
import { Liquid } from "@/components/ds/liquid";

<Liquid
  className="h-48 w-80"
  blobs={[
    { id: "body", x: 0, y: 48, width: 240, height: 88, radius: 24, children: <Message /> },
    { id: "tip", x: 220, y: 72, width: 88, height: 40, radius: 14, children: "分享" },
  ]}
/>
```

## 只用着色器

不依赖 React，适合自己管动画的地方：每帧把当前的几块传进去。颜色是 0–1 的 RGBA。

```ts
import { drawLiquid } from "@/lib/liquid/liquid-shader";

drawLiquid(ctx, [{ x: 0, y: 0, width: 240, height: 88, radius: 24 }], [1, 1, 1, 1], devicePixelRatio, { blend: 40 });
```

## 参数

不传就用 `src/lib/liquid/defaults.ts` 的 `LIQUID_DEFAULTS`。流动的快慢和回弹用全局弹簧，在「全局配置」里调。`fill` 是底色，写 CSS 颜色或变量，默认是卡片色。

## 限制

最多 8 块，每块都是圆角矩形，圆形就是圆角等于半高。整块只有一种底色。容器要比形状大一圈，给浮动和投影留位置。看不见时停止绘制；系统开了「减少动态效果」时直接到位、不浮动。不支持 WebGL2 时只显示内容，没有底。
