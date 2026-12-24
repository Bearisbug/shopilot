# 官网上的立体气泡

`public/site/*.webp` 从这里出：六只写着招呼的气泡（`hi-*`）、三片叠着的标志（`symbol-*`）、订单拆层图最上面那只（`order`）。形状照 `brand/assets/symbol.svg` 的圆弧，颜色照 `brand/DESIGN.md` 的标志色。用 `sculta` 建模，在 Google Chrome 里路径追踪，编码成 WebP。

改了形状、颜色、打光，或者要加一句招呼，改 `render.mjs` 后重出：

```bash
cd brand/render
pnpm install --ignore-workspace --ignore-scripts
node render.mjs          # 全部，约 2 分钟
node render.mjs hi-vn    # 只出点到名的
```

要先装好 `sculta`、ImageMagick（`magick`）和 Google Chrome；字体从 Google Fonts 取，要能上网。`hi-*` 的宽高变了，同步改 `src/components/site/site-hi.tsx` 的 `SIZE`；`order` 的取景框和 `src/components/site/site-figures.ts` 里 `<image>` 的四个数是同一组。分享图 `public/og/shopilot-*.svg` 里嵌着六只气泡的一倍图，气泡换了要一起换。
