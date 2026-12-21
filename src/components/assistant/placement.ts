// 助手圆按钮放在哪（DESIGN §8「悬浮助手」「位置与避让」）：默认在右下角、底栏之上；碰到要避开的区域时，
// 它不宽于视口一半、左边也放得下时挪到它左边，否则抬到它上面；抬到离顶部不足 64px 时这次不显示。
// 要避开的：新手指南的清单卡或药丸、工作台输入框（[data-guide-avoid]）、开着的对话框与抽屉、标了 [data-assistant-avoid] 的区域。

export type Box = { left: number; top: number; right: number; bottom: number };
export type Spot = { left: number; top: number };

export const LAUNCHER_SIZE = 44;
const MARGIN = 24;
const GAP = 12;
const TOP_MIN = 64;

const hits = (a: Box, b: Box) => a.left < b.right + GAP && a.right > b.left - GAP && a.top < b.bottom + GAP && a.bottom > b.top - GAP;

/** floor：底栏的上沿（没有底栏时为视口高度） */
export function placeLauncher(view: { width: number; height: number }, floor: number, avoid: Box[], size = LAUNCHER_SIZE): Spot | null {
  const margin = view.width < 640 ? 16 : MARGIN;
  let spot: Spot = { left: view.width - margin - size, top: floor - GAP - size };
  for (let i = 0; i <= avoid.length; i++) {
    const me = { left: spot.left, top: spot.top, right: spot.left + size, bottom: spot.top + size };
    const hit = avoid.find((b) => b.right > b.left && b.bottom > b.top && hits(me, b));
    if (!hit) return spot.top >= TOP_MIN ? spot : null;
    const leftOf = hit.left - GAP - size;
    const narrow = hit.right - hit.left <= view.width / 2;
    spot = narrow && leftOf >= margin ? { left: leftOf, top: spot.top } : { left: spot.left, top: hit.top - GAP - size };
    if (spot.top < TOP_MIN) return null;
  }
  return null;
}
