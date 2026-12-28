import { productsQuery } from "@/contracts/products";
import { Problem } from "@/server/http/problem";
import { route } from "@/server/http/route";
import { listProducts } from "@/server/products/dictionary";

// API-KB-020：能看产品清单的人可读（REQ-KB-018）；买家之声筛选、问答与经验卡选产品也用这份名单，有那两处权限的人同样可读。写接口只给 products.manage
export const GET = route({
  auth: "member",
  query: productsQuery,
  handler: ({ ctx, query }) => {
    if (!ctx.can("products.view") && !ctx.can("dashboard.view") && !ctx.can("knowledge.manage")) throw new Problem("forbidden", { detail: "当前角色没有这个操作的权限。", code: "products.view" });
    return listProducts(ctx, query);
  },
});
