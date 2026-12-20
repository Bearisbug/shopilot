// 质检概览的统计（FLOW-QUALITY、REQ-OPS-001）：合格率与 95% Wilson 区间。样本少时区间宽，两边区间重叠就说明分不出高低。
import type { QualityRateBand } from "@/contracts/quality";

const Z = 1.96;

/** Wilson 得分区间；total = 0 时是 [0, 1] */
export function wilson(pass: number, total: number): [number, number] {
  if (total === 0) return [0, 1];
  const p = pass / total;
  const d = 1 + (Z * Z) / total;
  const c = (p + (Z * Z) / (2 * total)) / d;
  const h = (Z * Math.sqrt((p * (1 - p)) / total + (Z * Z) / (4 * total * total))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export function rateBand(pass: number, total: number): QualityRateBand {
  const [low, high] = wilson(pass, total);
  return { pass, total, rate: total > 0 ? pass / total : null, low, high };
}

/** 两个区间是否重叠 */
export const bandsOverlap = (a: QualityRateBand, b: QualityRateBand) => a.low <= b.high && b.low <= a.high;
