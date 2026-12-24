## 套在内容外面

`Metal` 把里面不透明的部分当成形状，按轮廓做成金属。SVG、透明底的图片、带底色的 div、文字都用同一个写法。

```tsx
import { Metal } from "@/components/ds/metal";

<Metal><svg className="size-24">…</svg></Metal>
<Metal><img src="/logo.png" alt="Logo" className="h-20 w-auto" /></Metal>
<Metal><div className="h-24 w-48 rounded-3xl bg-foreground" /></Metal>
<Metal><span className="t-metric font-semibold">43</span></Metal>
```

## 只做一圈边

传 `outline`，只沿轮廓留一条金属边，中间是空的，可以叠在卡片或头像上当边框。

```tsx
<Metal options={{ outline: 0.08 }}><div className="size-24 rounded-full bg-foreground" /></Metal>
```

## 只用着色器

不依赖 React。先从画布的透明度读出形状，再画到同样大的画布上；形状不变时可以反复画，只换参数。

```ts
import { drawMetal, readShape } from "@/lib/metal/metal-shader";

const shape = readShape(maskContext);
if (shape) drawMetal(targetContext, shape, { angle: 30 });
```

## 参数

不传就用 `src/lib/metal/defaults.ts` 的 `METAL_DEFAULTS`。长度类的参数是比例，按形状短边折算，细笔画按笔画粗细收，所以大小图形用同一组参数。`angle` 是度数，侧壁总是朝背光的一侧。

## 限制

形状只看透明度，白底的图片会变成一整块方形，要用透明底的 PNG 或 SVG。原来的颜色不保留，叠在底色上的文字也会并进同一个形状。跨域图片要允许 CORS。结果是静态的，不跟指针动。不支持 WebGL2 时显示原来的内容。
