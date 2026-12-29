import { expect, test } from "vitest";
import { layoutGraph } from "./graph-layout";

const NODES = [30, 26, 24, 22, 20, 19, 18, 17, 16, 15, 14].map((r, i) => ({ r, label: 40 + (i % 3) * 14 }));
const LINKS = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 5], [1, 6], [2, 7], [2, 8], [3, 9], [4, 10], [5, 6], [7, 10]] as const;

test.each([[720, 380], [343, 420]])("%i×%i：圆和名字互不遮挡，也不出画布", (w, h) => {
  const scale = Math.min(1, w / 560);
  const nodes = NODES.map((n) => ({ ...n, r: n.r * scale }));
  const at = layoutGraph(nodes, LINKS, w, h);
  at.forEach((p, i) => {
    const { r, label } = nodes[i];
    expect(p.x - r).toBeGreaterThanOrEqual(0);
    expect(p.x + r + label).toBeLessThanOrEqual(w);
    expect(p.y - r).toBeGreaterThanOrEqual(0);
    expect(p.y + r).toBeLessThanOrEqual(h);
    for (let j = i + 1; j < at.length; j++) {
      const q = at[j];
      const apart = p.x + r + label <= q.x - nodes[j].r || q.x + nodes[j].r + nodes[j].label <= p.x - r || Math.abs(p.y - q.y) >= r + nodes[j].r;
      expect(apart, `${i} 和 ${j} 叠在一起`).toBe(true);
    }
  });
  expect(layoutGraph(nodes, LINKS, w, h)).toEqual(at);
});
