import { z } from "zod";
import { zUuid } from "./common";
import { charCount } from "./reception";

// 产品清单（DESIGN §8.8 API-KB-020 至 API-KB-025）：官方产品名称与物料编码一一对应，
// 平台商品按卖家 SKU（= 物料编码）自动对应到产品。读要求 knowledge.manage，写要求 products.manage（只给管理员）。
// 店铺卖家 SKU 关联（API-KB-046、API-KB-047）：管理员把某家店的卖家 SKU 关联到已有产品，人工关联优先于按编码的自动对应。

export const PRODUCT_CODE_MAX = 64;
export const PRODUCT_NAME_MAX = 200;
export const PRODUCT_ALIASES_MAX = 20;
export const PRODUCT_ALIAS_MAX = 100;
/** 系列、类目各最多 60 个字；卖家 SKU 的颜色最多 40 个字 */
export const PRODUCT_SERIES_MAX = 60;
export const PRODUCT_CATEGORY_MAX = 60;
export const SKU_COLOR_MAX = 40;
/** 一次导入最多 2,000 行、20 万字 */
export const PRODUCT_IMPORT_ROWS_MAX = 2000;
export const PRODUCT_IMPORT_TEXT_MAX = 200_000;
export const PRODUCT_LIMIT = 5000;
/** 卖家 SKU 关联的候选取最近多少天的本店订单 */
export const SKU_BINDING_ORDER_DAYS = 270;
export const SKU_BINDING_PAGE = 50;
export const SKU_BINDING_PAGE_MAX = 100;
/** 一次最多保存多少组关联 */
export const SKU_BINDING_BATCH_MAX = 100;
export const SKU_BINDING_SKU_MAX = 200;
/** 规格：一款产品最多几个属性（颜色、尺码、容量…），名称和取值各最多几个字 */
export const PRODUCT_ATTRS_MAX = 5;
export const PRODUCT_ATTR_NAME_MAX = 20;
export const PRODUCT_ATTR_VALUE_MAX = 40;
/** 编码（一款产品的各规格、各编码都算）最多多少行；产品最多 PRODUCT_LIMIT 款 */
export const PRODUCT_CODE_LIMIT = 20_000;
/** 产品库、套装一次给几条 */
export const PRODUCT_LIBRARY_PAGE = 50;
/** 产品库的订单数看最近多少天 */
export const PRODUCT_ORDER_DAYS = 90;
export const BUNDLE_NAME_MAX = 40;
export const BUNDLE_ITEMS_MAX = 20;
export const BUNDLE_QTY_MAX = 999;
export const SKU_BINDING_STATES = ["unmapped", "manual", "automatic", "suggested", "all"] as const;

const zName = z
  .string()
  .trim()
  .refine((s) => charCount(s) >= 1, "请填写产品名称")
  .refine((s) => charCount(s) <= PRODUCT_NAME_MAX, `产品名称最多 ${PRODUCT_NAME_MAX} 个字`);
export const zProductAliases = z
  .array(z.string().trim().min(1, "别名不能为空").max(PRODUCT_ALIAS_MAX, `每个别名最多 ${PRODUCT_ALIAS_MAX} 个字`))
  .max(PRODUCT_ALIASES_MAX, `别名最多 ${PRODUCT_ALIASES_MAX} 个`)
  .refine((a) => new Set(a).size === a.length, "别名不能重复");

/** 可清空的短文本：去首尾空白，空串和 null 都表示清空（存 null） */
const zClearable = (label: string, max: number) =>
  z
    .string()
    .trim()
    .refine((s) => charCount(s) <= max, `${label}最多 ${max} 个字`)
    .nullable()
    .transform((s) => s || null);
export const zProductSeries = zClearable("系列", PRODUCT_SERIES_MAX);
export const zProductCategory = zClearable("类目", PRODUCT_CATEGORY_MAX);
export const zSkuColor = zClearable("颜色", SKU_COLOR_MAX);

// ── 请求 ──

/**
 * API-KB-021：粘贴的 CSV / TSV 文本。每行「编码,产品名称[,别名;别名[,规格[,系列[,类型]]]]」（制表符分隔也可）；
 * 首行像表头（含「编码」「code」）时跳过；空行跳过；按编码新增或更新，后几列为空时不改原有内容。
 * 规格写「颜色:黑色;尺码:XL」：填了规格的行，名称相同的归到同一款产品。类型写「主产品」或「配件」。
 */
export const productImportBody = z.object({
  text: z
    .string()
    .refine((s) => s.trim().length > 0, "请粘贴要导入的内容")
    .refine((s) => s.length <= PRODUCT_IMPORT_TEXT_MAX, `一次最多导入 ${PRODUCT_IMPORT_TEXT_MAX.toLocaleString("en-US")} 个字符`),
});
export type ProductImportBody = z.infer<typeof productImportBody>;

// ── 产品档案（REQ-KB-018）：卖点、参数、不能说的话；管理员维护，出稿带进提示词 ──

export const PRODUCT_POINTS_MAX = 10;
export const PRODUCT_PARAMS_MAX = 30;
export const PRODUCT_DONT_SAY_MAX = 20;
export const PRODUCT_PROFILE_TEXT_MAX = 200;
export const PRODUCT_POINT_SRC_MAX = 100;
export const PRODUCT_PARAM_KEY_MAX = 50;
export type ProductPoint = { text: string; src: string | null };
export type ProductParam = { k: string; v: string };
export type ProductDontSay = { bad: string; fix: string };
/** 规格的一个属性：名称（颜色、尺码、容量）与取值；一个规格按填写的顺序带几个 */
export type ProductAttr = { name: string; value: string };
export type ProductKind = "main" | "accessory";
/** 套装里的一样东西：productId 指到规格那一行；算主产品还是配件由这个套装定 */
export type BundleItem = { productId: string; qty: number; role: ProductKind };

const zProfileText = (label: string, max = PRODUCT_PROFILE_TEXT_MAX) =>
  z
    .string()
    .trim()
    .refine((s) => charCount(s) >= 1, `请填写${label}`)
    .refine((s) => charCount(s) <= max, `${label}最多 ${max} 个字`);
export const zProductPoints = z
  .array(z.object({ text: zProfileText("卖点"), src: z.string().trim().max(PRODUCT_POINT_SRC_MAX, `出处最多 ${PRODUCT_POINT_SRC_MAX} 个字`).nullish().transform((s) => s || null) }))
  .max(PRODUCT_POINTS_MAX, `卖点最多 ${PRODUCT_POINTS_MAX} 条`);
export const zProductParams = z
  .array(z.object({ k: zProfileText("参数名", PRODUCT_PARAM_KEY_MAX), v: zProfileText("参数值") }))
  .max(PRODUCT_PARAMS_MAX, `参数最多 ${PRODUCT_PARAMS_MAX} 条`)
  .refine((a) => new Set(a.map((p) => p.k)).size === a.length, "参数名不能重复");
export const zProductDontSay = z.array(z.object({ bad: zProfileText("不能说的话"), fix: zProfileText("应该怎么说") })).max(PRODUCT_DONT_SAY_MAX, `不能说的话最多 ${PRODUCT_DONT_SAY_MAX} 条`);

/** API-KB-022：改名称、别名、系列、类目或档案；不传的字段不改，系列、类目传空才清除；档案三栏整组替换；物料编码不能改（要改就删了重新导入） */
export const productPatch = z
  .object({
    name: zName.optional(),
    aliases: zProductAliases.optional(),
    series: zProductSeries.optional(),
    category: zProductCategory.optional(),
    points: zProductPoints.optional(),
    params: zProductParams.optional(),
    dontSay: zProductDontSay.optional(),
    kind: z.enum(["main", "accessory"]).optional(),
    accessoryInBundle: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "没有要修改的内容");
export type ProductPatch = z.infer<typeof productPatch>;

/** API-KB-020：q 按编码、名称、别名包含匹配（不分大小写） */
export const productsQuery = z.object({ q: z.string().trim().max(PRODUCT_NAME_MAX).optional() });

/** 产品库（API-KB-055）：一次给 PRODUCT_LIBRARY_PAGE 款；q 按系列、产品名、别名、规格、编码包含匹配（不分大小写） */
export const productLibraryQuery = z.object({
  kind: z.enum(["main", "accessory"]).default("main"),
  q: z.string().trim().max(PRODUCT_NAME_MAX).optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ProductLibraryQuery = z.infer<typeof productLibraryQuery>;

/** 套装列表（API-KB-056）：todo 只列要处理的；q 按卖家 SKU、套装名、里面的产品名匹配 */
export const productBundlesQuery = z.object({
  filter: z.enum(["todo", "all"]).default("todo"),
  q: z.string().trim().max(PRODUCT_NAME_MAX).optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ProductBundlesQuery = z.infer<typeof productBundlesQuery>;

/** 确认一个套装的组成（API-KB-057）：全部店铺里同一个卖家 SKU 都按它算；expected 是读到时的 updatedAt，没存过为 null，对不上 409 */
export const productBundleBody = z.object({
  sku: z.string().trim().min(1, "卖家 SKU 不能为空").max(SKU_BINDING_SKU_MAX, `卖家 SKU 最多 ${SKU_BINDING_SKU_MAX} 个字符`),
  name: z.string().trim().min(1, "请填写套装名称").refine((s) => charCount(s) <= BUNDLE_NAME_MAX, `套装名称最多 ${BUNDLE_NAME_MAX} 个字`),
  items: z
    .array(z.object({ productId: zUuid, qty: z.number().int().min(1).max(BUNDLE_QTY_MAX), role: z.enum(["main", "accessory"]) }))
    .min(1, "请至少加一样东西")
    .max(BUNDLE_ITEMS_MAX, `一个套装最多 ${BUNDLE_ITEMS_MAX} 样东西`)
    .refine((xs) => new Set(xs.map((x) => x.productId)).size === xs.length, "同一个规格只加一次，数量写在后面")
    .refine((xs) => xs.some((x) => x.role === "main"), "至少要有一个主产品"),
  expected: z.string().nullable(),
});
export type ProductBundleBody = z.infer<typeof productBundleBody>;

/**
 * API-KB-046：q 按卖家 SKU、商品标题包含匹配（不分大小写）；state 按关联状态筛：
 * unmapped 没有生效产品（含有建议的）、suggested 其中有建议的、manual 人工关联、automatic 按物料编码自动对应。
 */
export const skuBindingQuery = z.object({
  q: z.string().trim().max(PRODUCT_NAME_MAX).optional(),
  shopId: zUuid.optional(),
  state: z.enum(SKU_BINDING_STATES).default("unmapped"),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(SKU_BINDING_PAGE_MAX).default(SKU_BINDING_PAGE),
});
export type SkuBindingQuery = z.infer<typeof skuBindingQuery>;

/**
 * API-KB-047：productId 为 null 是解除人工关联（恢复按物料编码自动对应），颜色随之移除；
 * expectedManualProductId 是读列表时这一项的 manualProductId，和库里不一致时整批 409。
 * color 可选：不传时同一产品保留原颜色、改选产品不沿用；传了要同时带 expectedColor（读列表时这一项的 color），颜色要变而它和库里不一致时整批 409。
 */
export const skuBindingBody = z.object({
  items: z
    .array(
      z
        .object({
          shopId: zUuid,
          sku: z.string().trim().min(1, "卖家 SKU 不能为空").max(SKU_BINDING_SKU_MAX, `卖家 SKU 最多 ${SKU_BINDING_SKU_MAX} 个字符`),
          productId: zUuid.nullable(),
          expectedManualProductId: zUuid.nullable(),
          color: zSkuColor.optional(),
          expectedColor: zSkuColor.optional(),
        })
        .refine((i) => i.color === undefined || i.expectedColor !== undefined, { message: "保存颜色时要带上读到的颜色", path: ["expectedColor"] })
        .refine((i) => i.productId !== null || !i.color, { message: "解除关联时不能设置颜色", path: ["color"] }),
    )
    .min(1, "请至少选择一项")
    .max(SKU_BINDING_BATCH_MAX, `一次最多保存 ${SKU_BINDING_BATCH_MAX} 项`),
});
export type SkuBindingBody = z.infer<typeof skuBindingBody>;

// ── 响应 ──

export type Product = {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  /** 系列与类目：同一产品的各颜色共用，没填为 null */
  series?: string | null;
  category?: string | null;
  /** 按卖家 SKU 对应到这个产品的平台商品数（不同店、不同规格各算一个） */
  listingCount: number;
  /** 主产品还是配件；accessoryInBundle = 单卖是主产品，和别的主产品装在一起时算配件 */
  kind: ProductKind;
  accessoryInBundle: boolean;
  /** 这款产品的全部编码（各规格、各编码），旧编码不列；code 是其中第一个 */
  codes: string[];
  points: ProductPoint[];
  params: ProductParam[];
  dontSay: ProductDontSay[];
  createdAt: string;
  updatedAt: string | null;
};

/** 产品详情里的一条平台商品：价格取商品信息缓存的价格区间，在售 = 最近一次目录同步里有、商品信息可取 */
export type ProductListingView = {
  shopId: string;
  shopName: string;
  platform: "shopee" | "tiktok";
  market: string;
  sku: string;
  externalProductId: string;
  /** 对到的规格行；经套装对到的为 null */
  variantId: string | null;
  url: string | null;
  title: string | null;
  price: string | null;
  onSale: boolean;
  syncedAt: string;
};
/** API-KB-054：档案、常见问题（关联的已发布问答）与商品明细；员工只列负责店铺的商品 */
export type ProductDetail = {
  product: Product;
  qa: Array<{ id: string; question: string }>;
  listings: ProductListingView[];
  variants: ProductVariant[];
  /** 装着它的套装，最多 PRODUCT_LIBRARY_PAGE 个 */
  bundles: ProductBundle[];
};

/** 一个规格：id 是它第一个编码那一行；没有规格的产品只有一个，attrs 为空 */
export type ProductVariant = {
  id: string;
  attrs: ProductAttr[];
  codes: string[];
  /** 单卖的平台商品数（一件商品在一家店算一个） */
  links: { shopee: number; tiktok: number };
  /** 最近 PRODUCT_ORDER_DAYS 天含它的订单，其中装在套装里的；同一单只算一次 */
  orders: number;
  bundled: number;
};
export type LibraryProductRow = { id: string; name: string; series: string | null; kind: ProductKind; variants: ProductVariant[] };
/** API-KB-055：产品库的一页。hasSeries 为 false 时一款产品都没填系列，不分组 */
export type ProductLibrary = {
  items: LibraryProductRow[];
  total: number;
  hasSeries: boolean;
  counts: { main: number; accessory: number; bundles: number; todo: number };
};

/** 套装里的一样东西，带上名称与规格 */
export type BundleItemView = BundleItem & { name: string; attrs: ProductAttr[]; rootId: string };
export type BundleLink = { shopId: string; shopName: string; platform: "shopee" | "tiktok"; market: string; externalProductId: string; title: string | null; url: string | null };
/**
 * 一个套装。state：auto 自动识别、pending 待确认、confirmed 人确认过、unknown 认不出（items 是认得的几样，还不参与统计）。
 * updatedAt 没存过为 null；links 最多 20 条，linkCount 是全部
 */
export type ProductBundle = {
  sku: string;
  name: string;
  state: "auto" | "pending" | "confirmed" | "unknown";
  note: string | null;
  items: BundleItemView[];
  orders: number;
  linkCount: { shopee: number; tiktok: number };
  links: BundleLink[];
  updatedAt: string | null;
};
export type ProductBundles = { items: ProductBundle[]; total: number; counts: { todo: number; all: number } };

/** API-KB-020：全部产品（规格不单列），按物料编码排序 */
export type ProductList = { items: Product[]; total: number; limit: number };

/** API-KB-021 */
export type ProductImportResult = {
  created: number;
  updated: number;
  /** 空行、表头与内容没变的行 */
  skipped: number;
  /** line 是粘贴内容里的行号（从 1 开始） */
  errors: Array<{ line: number; message: string }>;
};

export type ProductResult = { product: Product };

/** API-KB-024：卖家 SKU 没对应到任何产品的平台商品，按店铺分组；只含拉过商品目录的店 */
export type UnmappedListings = {
  shops: Array<{
    shop: { id: string; name: string; platform: "shopee" | "tiktok"; market: string };
    items: Array<{ externalProductId: string; sku: string; name: string | null }>;
  }>;
  total: number;
};

/** API-KB-025：排队重新拉商品目录的店铺数（只算授予了商品读取权限的已连接店铺） */
export type ListingSyncResult = { queuedShops: number };

/** 一家店的一个卖家 SKU（去首尾空白、转大写后合并）；来自本店商品目录、最近 270 天本店订单或已有的人工关联 */
export type SkuBindingItem = {
  shopId: string;
  sku: string;
  /** 商品标题示例：目录里的商品名在前，订单里的商品名在后，最多 3 个 */
  examples: string[];
  /** 现在生效的产品：人工关联优先，其次按物料编码自动对应；都没有为 null */
  productId: string | null;
  manualProductId: string | null;
  /** 只对没有生效产品的项给：编码、名称或别名的线索唯一指向一个产品时才有，确认后才生效 */
  suggestion: { productId: string; via: "name" | "alias" | "code" } | null;
  /** 管理员保存的颜色，跟着人工关联；没有人工关联或没选颜色为 null */
  color?: string | null;
  /** 只对还没保存颜色的项给：卖家 SKU 里有且只有一种明确的颜色词（GREY → 灰色）时才有，确认后才生效 */
  suggestedColor?: string | null;
  /** 本店目录里带这个卖家 SKU 的平台商品数 */
  listingCount: number;
  /** 最近 270 天本店含这个卖家 SKU 的订单数 */
  orderCount: number;
};

/** API-KB-046：按订单数、平台商品数从多到少；shops 是本商户全部店铺（筛选用），total 是符合筛选的总数 */
export type SkuBindingList = {
  items: SkuBindingItem[];
  shops: Array<{ id: string; name: string; platform: "shopee" | "tiktok"; market: string }>;
  total: number;
};
