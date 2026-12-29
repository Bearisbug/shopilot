/** 关系图排布：先按连线拉近、互相推开算出大致位置，再把圆和右边的名字当成一个方块逐个推开，互不遮挡，也不出画布。同样的数据每次算出来都一样 */
export type GraphNode = { /** 圆的半径 */ r: number; /** 右边名字占的宽，含和圆的间隔 */ label: number };

const GAP = 6;

export function layoutGraph(nodes: readonly GraphNode[], links: readonly (readonly [number, number])[], width: number, height: number) {
  const n = nodes.length;
  // 起点沿螺旋线铺开，不用随机数
  const p = nodes.map((_, i) => ({ x: width / 2 + Math.cos(i * 2.4) * Math.sqrt((i + 0.5) / n) * width * 0.35, y: height / 2 + Math.sin(i * 2.4) * Math.sqrt((i + 0.5) / n) * height * 0.35 }));
  const k = 0.7 * Math.sqrt((width * height) / Math.max(n, 1));
  const keepIn = () =>
    nodes.forEach(({ r, label }, i) => {
      p[i].x = Math.max(r + 2, Math.min(width - r - label - 2, p[i].x));
      p[i].y = Math.max(r + 2, Math.min(height - r - 2, p[i].y));
    });

  for (let step = 0; step < 300; step++) {
    const move = p.map((a) => ({ x: (width / 2 - a.x) * 0.05, y: (height / 2 - a.y) * 0.05 }));
    const push = (i: number, j: number, force: (d: number) => number) => {
      const [dx, dy] = [p[i].x - p[j].x, p[i].y - p[j].y];
      const d = Math.hypot(dx, dy) || 1;
      const f = force(d) / d;
      move[i].x += dx * f;
      move[i].y += dy * f;
      move[j].x -= dx * f;
      move[j].y -= dy * f;
    };
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) push(i, j, (d) => (k * k) / d);
    links.forEach(([a, b]) => push(a, b, (d) => -(d * d) / k / 2));
    const most = (width / 10) * (1 - step / 300);
    move.forEach((m, i) => {
      const d = Math.hypot(m.x, m.y) || 1;
      p[i].x += (m.x / d) * Math.min(d, most);
      p[i].y += (m.y / d) * Math.min(d, most);
    });
    keepIn();
  }

  for (let pass = 0, moved = true; moved && pass < 500; pass++) {
    moved = false;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const [a, b] = [nodes[i], nodes[j]];
        const [ax, bx] = [p[i].x + a.label / 2, p[j].x + b.label / 2];
        const ox = a.r + b.r + (a.label + b.label) / 2 + GAP - Math.abs(ax - bx);
        const oy = a.r + b.r + GAP - Math.abs(p[i].y - p[j].y);
        if (ox <= 0.01 || oy <= 0.01) continue;
        moved = true;
        // 哪个方向挪得少就往哪边推
        const axis = ox < oy ? "x" : "y";
        const by = (Math.min(ox, oy) / 2) * ((axis === "x" ? ax < bx : p[i].y < p[j].y) ? -1 : 1);
        p[i][axis] += by;
        p[j][axis] -= by;
      }
    keepIn();
  }
  return p;
}
