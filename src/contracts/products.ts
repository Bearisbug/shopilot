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

// ── 请求 ──

/**
 * API-KB-021：粘贴的 CSV / TSV 文本。每行「物料编码,官方产品名称[,别名;别名]」（制表符分隔也可）；
 * 首行像表头（含「编码」「code」）时跳过；空行跳过；按物料编码新增或更新，别名列为空时不改原有别名。
 */
export const productImportBody = z.object({
  text: z
    .string()
    .refine((s) => s.trim().length > 0, "请粘贴要导入的内容")
    .refine((s) => s.length <= PRODUCT_IMPORT_TEXT_MAX, `一次最多导入 ${PRODUCT_IMPORT_TEXT_MAX.toLocaleString("en-US")} 个字符`),
});
export type ProductImportBody = z.infer<typeof productImportBody>;

/** API-KB-022：改名称或别名；物料编码不能改（要改就删了重新导入） */
export const productPatch = z
  .object({ name: zName.optional(), aliases: zProductAliases.optional() })
  .refine((b) => b.name !== undefined || b.aliases !== undefined, "没有要修改的内容");
export type ProductPatch = z.infer<typeof productPatch>;

/** API-KB-020：q 按编码、名称、别名包含匹配（不分大小写） */
export const productsQuery = z.object({ q: z.string().trim().max(PRODUCT_NAME_MAX).optional() });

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
 * API-KB-047：productId 为 null 是解除人工关联（恢复按物料编码自动对应）；
 * expectedManualProductId 是读列表时这一项的 manualProductId，和库里不一致时整批 409。
 */
export const skuBindingBody = z.object({
  items: z
    .array(
      z.object({
        shopId: zUuid,
        sku: z.string().trim().min(1, "卖家 SKU 不能为空").max(SKU_BINDING_SKU_MAX, `卖家 SKU 最多 ${SKU_BINDING_SKU_MAX} 个字符`),
        productId: zUuid.nullable(),
        expectedManualProductId: zUuid.nullable(),
      }),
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
  /** 按卖家 SKU 对应到这个产品的平台商品数（不同店、不同规格各算一个） */
  listingCount: number;
  createdAt: string;
  updatedAt: string | null;
};

/** API-KB-020：全部产品，按物料编码排序 */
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
