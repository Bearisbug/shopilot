// 卖家 SKU 认产品：按已知编码拆套装，不认任何一家商户的编码格式
import { describe, expect, it } from "vitest";
import { buildResolver, type CatalogRow } from "./resolve";

const row = (id: string, code: string, x: Partial<CatalogRow> = {}): CatalogRow => ({ id, code, ...x });

describe("多规格产品加配件", () => {
  const r = buildResolver([
    row("cam", "CAM-W"),
    row("cam-g", "CAM-G", { parentId: "cam" }),
    row("cam-old", "CAM5", { parentId: "cam" }),
    row("mic", "MIC", { accessoryInBundle: true }),
    row("cable", "CABLE", { kind: "accessory" }),
    row("tripod", "TRIPOD", { kind: "accessory" }),
  ]);

  it("一串编码拆成几样，数量保留；算到主产品，配件不算", () => {
    expect(r.resolve("cam-g*1;cable*2")).toEqual({ type: "bundle", stored: false, items: [{ productId: "cam-g", qty: 1, role: "main" }, { productId: "cable", qty: 2, role: "accessory" }] });
    expect(r.products("CAM-G*1;CABLE*2")).toEqual(["cam"]);
    expect(r.resolve("CAM-G * MIC")).toEqual(r.resolve("CAM-G*1;MIC*1"));
    for (const sku of ["CAM-G+CABLE*2", "CAM-G CABLE*2", "CAM-G ; CABLE * 2", "CAM-G；CABLE*2；"]) expect(r.resolve(sku), sku).toEqual(r.resolve("CAM-G*1;CABLE*2"));
  });

  it("单个编码、编码*1 是单品；旧编码照样认", () => {
    expect(r.resolve(" cam-g ")).toEqual({ type: "single", id: "cam-g" });
    expect(r.resolve("CAM-G*1")).toEqual({ type: "single", id: "cam-g" });
    expect(r.products("CAM5")).toEqual(["cam"]);
  });

  it("单卖是主产品的，装进别的主产品的套装里算配件；只跟配件装在一起时还是主产品", () => {
    expect(r.products("CAM-W*1;MIC*1")).toEqual(["cam"]);
    expect(r.products("MIC")).toEqual(["mic"]);
    expect(r.products("MIC*1;CABLE*1")).toEqual(["mic"]);
    expect(r.products("CABLE*1;TRIPOD*1")).toEqual(["cable"]);
  });

  it("有一段不认得就整串不认，把认得的和不认得的分开给", () => {
    expect(r.resolve("CAM-W*1;NEW-1*2")).toBeNull();
    expect(r.partial("CAM-W*1;NEW-1*2")).toEqual({ items: [{ productId: "cam", qty: 1, role: "main" }], unknown: ["NEW-1*2"] });
    expect(r.partial("NEW-1")).toEqual({ items: [], unknown: [] });
  });

  it("套装表里的先于自动拆分；里面的产品删掉后不再认", () => {
    const items = [{ productId: "mic", qty: 1, role: "main" as const }];
    const saved = buildResolver([row("cam", "CAM-W"), row("mic", "MIC", { accessoryInBundle: true })], [{ sku: "cam-w*1;mic*1", items }, { sku: "GONE", items: [{ productId: "x", qty: 1, role: "main" }] }]);
    expect(saved.resolve("CAM-W*1;MIC*1")).toEqual({ type: "bundle", items, stored: true });
    expect(saved.resolve("GONE")).toBeNull();
  });

  it("两行编码去空白、不分大小写后相同：不猜，拆套装时也不用它", () => {
    const dup = buildResolver([row("a", "DUP"), row("b", "dup "), row("c", "C")]);
    expect(dup.ambiguous("Dup")).toBe(true);
    expect(dup.resolve("DUP")).toBeNull();
    expect(dup.resolve("DUP*1;C*1")).toBeNull();
  });
});

describe("别的类目", () => {
  it("手机配件：纯数字编码，编码本身带 + 或 * 时按整串认，不拆开", () => {
    const r = buildResolver([row("case", "10023"), row("film", "10024"), row("kit", "10023+10024"), row("cord", "2*1M"), row("hub", "USB 3.0 HUB")]);
    expect(r.resolve("10023+10024")).toEqual({ type: "single", id: "kit" });
    expect(r.resolve("2*1M")).toEqual({ type: "single", id: "cord" });
    expect(r.resolve("usb 3.0 hub")).toEqual({ type: "single", id: "hub" });
    // 拆的时候也先试更长的一段
    expect(r.resolve("2*1M*3;USB 3.0 HUB*1")).toEqual({ type: "bundle", stored: false, items: [{ productId: "cord", qty: 3, role: "main" }, { productId: "hub", qty: 1, role: "main" }] });
    expect(r.products("10024+10023")).toEqual(["film", "case"]);
    // 看着像套装、其实有一段不认得
    expect(r.resolve("10023+99999")).toBeNull();
  });

  it("美妆、食品：同一个 SKU 买几件算一个套装，数量留着，产品只算一次", () => {
    const r = buildResolver([row("s30", "SERUM-30ML"), row("s50", "SERUM-50ML", { parentId: "s30" }), row("mask", "MASK")]);
    expect(r.resolve("SERUM-50ML*3")).toEqual({ type: "bundle", stored: false, items: [{ productId: "s50", qty: 3, role: "main" }] });
    expect(r.resolve("MASK*2+MASK")).toEqual({ type: "bundle", stored: false, items: [{ productId: "mask", qty: 3, role: "main" }] });
    expect(r.products("SERUM-30ML*1+SERUM-50ML*1")).toEqual(["s30"]);
  });

  it("很长的乱串也很快：试过拆不开的位置不再试", () => {
    const r = buildResolver([row("a", "A"), row("aa", "A A")]);
    const at = performance.now();
    expect(r.resolve(`${"A ".repeat(38)}Z`)).toBeNull();
    expect(performance.now() - at).toBeLessThan(200);
  });
});
