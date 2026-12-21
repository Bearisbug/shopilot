// 影响估算的参考汇率（voc2 §7.2）：1 单位外币折合多少人民币。只用来把订单金额折成「约 ¥」，不用于结算。
// 来源：中国外汇交易中心 2026-12-21 人民币汇率中间价（USD、SGD、MYR、THB、MXN）；PHP、VND、IDR、TWD、BRL 没有直接报价，
// 用同日美元中间价 × 当日市场美元兑该币种汇率交叉。每次发版时顺手更新，并改 FX_AS_OF。
import type { VocMoney } from "@/contracts/voc-v2";

export const FX_AS_OF = "2026-12-21";

export const FX_TO_CNY: Record<string, number> = {
  USD: 6.7083,
  SGD: 5.151,
  MYR: 1.60311,
  THB: 0.195909,
  MXN: 0.333500,
  PHP: 0.104568,
  VND: 0.000257448,
  IDR: 0.000364077,
  TWD: 0.202589,
  BRL: 1.18172,
  CNY: 1,
};

/** 各币种原值折成人民币：参考表里没有的币种不折，列进 unconverted；cny 四舍五入到元，原值保留两位小数 */
export function toCny(byCurrency: Record<string, number>): VocMoney {
  let cny = 0;
  const unconverted: string[] = [];
  const kept: Record<string, number> = {};
  for (const [code, value] of Object.entries(byCurrency)) {
    if (!value) continue;
    kept[code] = Math.round(value * 100) / 100;
    const rate = FX_TO_CNY[code.toUpperCase()];
    if (rate === undefined) unconverted.push(code);
    else cny += value * rate;
  }
  return { cny: Math.round(cny), byCurrency: kept, unconverted: unconverted.sort() };
}

/** 往按币种的累计里加一笔 */
export function addMoney(acc: Record<string, number>, currency: string, value: number): void {
  if (!Number.isFinite(value) || value === 0) return;
  acc[currency] = (acc[currency] ?? 0) + value;
}
