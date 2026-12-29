import { Chart, Element, RadarController, type ChartComponent, type ChartType, type RadialLinearScale, type UpdateMode } from "chart.js";

/* 花瓣图的 Chart.js 图表类型：借雷达图的圆形坐标，每个数据画成一片从圆心向外变宽、末端圆头的花瓣。
   一个分类占一格扇区，同一格里几个系列并排 */
declare module "chart.js" {
  interface ChartTypeRegistry {
    petal: ChartTypeRegistry["radar"];
  }
}

type Props = { x: number; y: number; /** 花瓣朝向 */ angle: number; /** 圆心到末端的长度 */ length: number };

/** 相邻两片的夹角最多 13°，花瓣占其中的 77%；格子里两头留白 */
const MAX_STEP = (13 * Math.PI) / 180;
const HALF = 0.77 / 2;

class PetalElement extends Element<Props, { backgroundColor: string }> {
  static id = "petal";
  static defaults = {};
  static defaultRoutes = { backgroundColor: "backgroundColor" };
  declare x: number;
  declare y: number;
  declare angle: number;
  declare length: number;
  half = 0;

  draw(ctx: CanvasRenderingContext2D) {
    if (this.length <= 0) return;
    // 圆头和两条边相切，圆头的最外点正好落在数值上
    const s = Math.sin(this.half);
    const center = this.length / (1 + s);
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(center, 0, center * s, -Math.PI / 2 - this.half, Math.PI / 2 + this.half);
    ctx.closePath();
    ctx.fillStyle = this.options.backgroundColor;
    ctx.fill();
    ctx.restore();
  }

  inRange(mx: number, my: number) {
    const d = Math.hypot(mx - this.x, my - this.y);
    const off = Math.atan2(my - this.y, mx - this.x) - this.angle;
    return d <= this.length + 4 && Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= this.half * 1.3;
  }

  getCenterPoint() {
    return this.tooltipPosition();
  }

  tooltipPosition() {
    return { x: this.x + Math.cos(this.angle) * this.length * 0.8, y: this.y + Math.sin(this.angle) * this.length * 0.8 };
  }
}

class PetalController extends RadarController {
  static id = "petal";
  static defaults = { datasetElementType: false, dataElementType: "petal", indexAxis: "r" };
  static overrides = { aspectRatio: 1, scales: { r: { type: "radialLinear" } } };

  update(mode: UpdateMode) {
    const { data } = this._cachedMeta;
    this.updateElements(data, 0, data.length, mode);
  }

  updateElements(items: Element[], start: number, count: number, mode: UpdateMode) {
    const scale = this._cachedMeta.rScale as RadialLinearScale;
    const sets = this.chart.data.datasets.length;
    const step = Math.min((((Math.PI * 2) / items.length) * 0.64) / sets, MAX_STEP);
    for (let i = start; i < start + count; i++) {
      const angle = scale.getIndexAngle(i) - Math.PI / 2 + (this.index - (sets - 1) / 2) * step;
      (items[i] as PetalElement).half = step * HALF;
      const length = scale.getDistanceFromCenterForValue((this.getParsed(i) as unknown as { r: number }).r);
      this.updateElement(items[i], i, { x: scale.xCenter, y: scale.yCenter, angle, length, options: this.resolveDataElementOptions(i, mode) }, mode);
    }
  }
}

Chart.register(PetalController as unknown as ChartComponent, PetalElement as unknown as ChartComponent);
export const PETAL = "petal" satisfies ChartType;
