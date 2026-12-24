/* 液态融合的默认参数。快慢和回弹用全局弹簧，在 lib/ds-config.ts */
export const LIQUID_DEFAULTS = {
  /** 两块靠多近开始粘连，连接处的弧有多大，像素；0 是不粘连 */
  blend: 36,
  /** 停下来之后，副块轻轻浮动的幅度，像素；0 是不动 */
  drift: 5,
  /** 浮动一个来回几秒 */
  period: 2.4,
  /** 整块的投影 */
  shadow: 0,
};
export type LiquidOptions = typeof LIQUID_DEFAULTS;
