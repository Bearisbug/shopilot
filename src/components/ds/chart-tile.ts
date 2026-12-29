import { BubbleController, Chart, Element, type ChartComponent, type ChartType, type UpdateMode } from "chart.js";

/* 矩形树图的 Chart.js 图表类型：借气泡图的直角坐标，每个数据是一块长方形。x、y 是中心，位置和大小由外面排好，单位是像素 */
declare module "chart.js" {
  interface ChartTypeRegistry {
    tile: ChartTypeRegistry["bubble"];
  }
}

export type Tile = { x: number; y: number; r: number; w: number; h: number; /** 提示指向的高度，不写指向中心；块里有字链时往上挪，不盖住它 */ tipY?: number };

class TileElement extends Element<Tile, { backgroundColor: string }> {
  static id = "tile";
  static defaults = {};
  static defaultRoutes = { backgroundColor: "backgroundColor" };
  declare x: number;
  declare y: number;
  declare w: number;
  declare h: number;
  declare tipY: number | undefined;

  draw(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = this.options.backgroundColor;
    ctx.fillRect(this.x - this.w / 2, this.y - this.h / 2, this.w, this.h);
  }

  inRange(mx: number, my: number) {
    return Math.abs(mx - this.x) <= this.w / 2 && Math.abs(my - this.y) <= this.h / 2;
  }

  getCenterPoint() {
    return { x: this.x, y: this.y };
  }

  tooltipPosition() {
    return { x: this.x, y: this.tipY ?? this.y };
  }
}

class TileController extends BubbleController {
  static id = "tile";
  static defaults = { datasetElementType: false, dataElementType: "tile" };
  static overrides = { scales: { x: { type: "linear" }, y: { type: "linear" } } };

  getMaxOverflow() {
    return 0;
  }

  updateElements(items: Element[], start: number, count: number, mode: UpdateMode) {
    const data = this.getDataset().data as unknown as Tile[];
    for (let i = start; i < start + count; i++) this.updateElement(items[i], i, { ...data[i], options: this.resolveDataElementOptions(i, mode) }, mode);
  }
}

Chart.register(TileController as unknown as ChartComponent, TileElement as unknown as ChartComponent);
export const TILE = "tile" satisfies ChartType;
