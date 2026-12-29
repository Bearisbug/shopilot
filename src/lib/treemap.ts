/** 矩形树图的排法：把一块长方形按数的大小切开，每块尽量接近正方形（squarified treemap，Bruls 等，2000） */
export type Box = { x: number; y: number; w: number; h: number };

/** 按 values 的顺序返回每一块；从大到小传，切出来最方 */
export function squarify(values: readonly number[], box: Box): Box[] {
  const total = values.reduce((a, b) => a + b, 0);
  const area = box.w * box.h;
  if (total <= 0 || area <= 0) return values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  const areas = values.map((v) => (v / total) * area);
  const out: Box[] = [];
  let { x, y, w, h } = box;
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    /** 一排里最扁的那块，长边是短边的几倍 */
    const worst = (row: number[]) => {
      const thick = row.reduce((a, b) => a + b, 0) / side;
      return Math.max(...row.map((a) => Math.max(thick / (a / thick), a / thick / thick)));
    };
    const row = [areas[i]];
    while (i + row.length < areas.length && worst([...row, areas[i + row.length]]) <= worst(row)) row.push(areas[i + row.length]);
    const thick = row.reduce((a, b) => a + b, 0) / side;
    let at = 0;
    for (const a of row) {
      const long = a / thick;
      out.push(w >= h ? { x, y: y + at, w: thick, h: long } : { x: x + at, y, w: long, h: thick });
      at += long;
    }
    if (w >= h) [x, w] = [x + thick, w - thick];
    else [y, h] = [y + thick, h - thick];
    i += row.length;
  }
  return out;
}
