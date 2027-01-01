## 选中块切换

选项容器设成 `relative`，第一个子元素放 `GlassSlide`；选中的选项里放一个带 `data-glass-block` 的底块。`value` 一变，底块就化成玻璃滑过去。要折射到容器外面的背景，在外层加 `data-glass-layer`。

```tsx
import { GlassSlide } from "@/components/ds/glass-slide";

<div role="radiogroup" className="group/glass relative flex">
  <GlassSlide value={value} />
  {items.map((item) => (
    <button key={item} role="radio" aria-checked={item === value} className="relative isolate">
      {item === value && <span data-glass-block className="absolute inset-0 -z-10 rounded-full bg-white/20 group-data-glass/glass:opacity-0" />}
      {item}
    </button>
  ))}
</div>
```

## 盖在任意一层上

父元素设成 `relative`，`GlassLayer` 放最后。它把父元素的内容画成底图，再画出玻璃，不挡点击。下层是图片、视频或 canvas 时用 `source` 直接传进去。

```tsx
import { GlassLayer } from "@/components/ds/glass-layer";

<div className="relative">
  …
  <GlassLayer lens={{ x: 120, y: 60, width: 160, height: 80, radius: 40 }} />
</div>
```

## 只用着色器

不依赖 React，画到任意 2D 画布上。位置和大小用 CSS 像素，`clear` 从 0（平底色）到 1（完全的玻璃）。

```ts
import { drawGlass } from "@/lib/glass/glass-shader";

drawGlass(ctx, image, { x: 120, y: 60, width: 160, height: 80, radius: 40, clear: 1, tint: [1, 1, 1, 0.08] }, devicePixelRatio);
```

## 参数

不传就用全局默认，定义在 `src/lib/glass/defaults.ts` 的 `GLASS_DEFAULTS`。滑动的快慢和回弹用全局弹簧，在 `src/lib/ds-config.ts`。只想改一处，传 `options`，没写的项仍用默认。

```tsx
<GlassSlide value={value} options={{ refract: 0.6, growHeight: 0.2 }} />
<GlassLayer lens={lens} options={{ dispersion: 0 }} />
```

## 限制

底图画得出底色、圆角、描边、文字、图标、图片、视频和 canvas，画不出阴影、渐变和伪元素，这些层用 `source` 传图。浮在整页上面的东西（如提示条 `components/ds/toast.tsx`）给 `paintLayer` 传 `page: true`，会多认滚动区裁切、不透明度和背景模糊，渐变按第一个颜色画。跨域图片要允许 CORS。设备不支持 WebGL2 或系统开了「减少动态效果」时，`GlassSlide` 直接换位；不支持 WebGL2 时 `GlassLayer` 不显示。
