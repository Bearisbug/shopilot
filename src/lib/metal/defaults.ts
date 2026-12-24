/* 金属轮廓的默认参数。长度类的参数都是比例，按形状的大小折算（见 metal-shader.ts 的 unit），所以同一组参数大小图形都能用 */
export const METAL_DEFAULTS = {
  /** 只留轮廓时线有多粗；0 是整块都做成金属 */
  outline: 0,
  /** 最外圈亮边的宽度 */
  rim: 0.022,
  /** 亮边和弧面之间那道暗槽的宽度 */
  groove: 0.01,
  /** 弧面从边缘往里鼓多宽 */
  bevel: 0.19,
  /** 弧面圆滑的程度，越大转角和细节越融在一起 */
  smooth: 0.036,
  /** 明暗分界的位置：越大，背光面留的黑越少 */
  horizon: 0.22,
  /** 明暗分界有多柔 */
  soft: 0.1,
  /** 黑色部分里反上来的光 */
  bounce: 0.14,
  /** 侧壁厚度 */
  depth: 0.04,
  /** 光从哪边来，度数，0 是正上方，顺时针 */
  angle: 0,
};
export type MetalOptions = typeof METAL_DEFAULTS;
