// 标志里最前面那片的形状：照 brand/assets/symbol.svg 的圆弧重画一遍，好按圆弧往里收，得到四周圆润的厚边。
// 坐标同 symbol.svg 的 96 网格，y 朝下
const DEG = Math.PI / 180;

/** 圆弧表，一条是 [圆心 x, 圆心 y, 半径, 起角, 止角]，止角比起角小的往里凹。w、h 是身子的宽高 */
export function outline(w = 60, h = 46, tail = true) {
  const r = 18;
  const tip = 3.8;
  const [x0, y1] = [8, 80];
  const [x1, y0] = [x0 + w, y1 - h];
  const c = [x0 + r, y1 - r];
  const arcs = [
    [x0 + r, y0 + r, r, 180, 270],
    [x1 - r, y0 + r, r, 270, 360],
    [x1 - r, y1 - r, r, 0, 90],
  ];
  if (!tail) return [...arcs, [...c, r, 90, 180]];
  // 尾巴：从底边拐出去、尖上的圆角、再拐回左边那段圆角。d2、d3 是两条直边的方向
  const d2 = [-0.8805, 0.4741];
  const d3 = [0.3716, -0.9285];
  const bend = Math.acos(-d2[0]) / DEG;
  arcs.push([36.93 + 5 * Math.tan((bend / 2) * DEG), 85, 5, 270, 270 - bend]);
  const t = tip * Math.tan(70.05 * DEG);
  arcs.push([5.707 - d2[0] * t - d2[1] * tip, 96.812 - d2[1] * t + d2[0] * tip, tip, Math.atan2(-d2[0], d2[1]) / DEG, Math.atan2(-d3[0], d3[1]) / DEG + 360]);
  const q = 3;
  const n = [d3[1], -d3[0]];
  const a = [14.2 + n[0] * q - c[0], 75.59 + n[1] * q - c[1]];
  const along = a[0] * d3[0] + a[1] * d3[1];
  const u = -along - Math.sqrt(along * along - a[0] ** 2 - a[1] ** 2 + (r + q) ** 2);
  const o = [c[0] + a[0] + d3[0] * u, c[1] + a[1] + d3[1] * u];
  const to = Math.atan2(c[1] - o[1], c[0] - o[0]) / DEG;
  arcs.push([...o, q, Math.atan2(-n[1], -n[0]) / DEG, to], [...c, r, to + 180, 180]);
  return arcs;
}

/** 往里收 d 之后取点。点数不随 d 变，一圈圈才能连成面 */
const ring = (arcs, d) =>
  arcs.flatMap(([x, y, r, a, b]) => {
    const n = Math.max(3, Math.ceil(Math.abs(b - a) / 6));
    const R = b > a ? r - d : r + d;
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = (a + ((b - a) * i) / n) * DEG;
      return [x + R * Math.cos(t), y + R * Math.sin(t)];
    });
  });

/** 一块厚 deep 的板，前面朝 +z。棱是椭圆的：往里收 inset，纵深 rim。map 把标志坐标换成模型坐标，返回 sculta 的一段 */
export function slab(arcs, { deep, rim, inset, steps = 9, scale, map }) {
  const edge = Array.from({ length: steps + 1 }, (_, i) => {
    const t = (i / steps) * 90 * DEG;
    return [rim * (1 - Math.cos(t)), inset * (1 - Math.sin(t))];
  });
  const f = (v) => (v * scale).toFixed(5);
  const layers = [...edge, ...edge.map(([z, d]) => [deep - z, d]).reverse()];
  const section = ([z, d]) => {
    const points = ring(arcs, d).map(([x, y]) => map(x, y));
    return `(${f(z)}, [${points.map(([x, y]) => `(${f(x)}, ${f(y)})`).join(", ")}])`;
  };
  return `loft([${layers.map(section).join(", ")}])`;
}
