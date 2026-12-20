import { productsQuery } from "@/contracts/products";
import { route } from "@/server/http/route";
import { listProducts } from "@/server/products/dictionary";

// API-KB-020：全部成员可读（员工在知识库看只读的产品档案，REQ-KB-018）；写接口仍只给 products.manage
export const GET = route({ auth: "member", query: productsQuery, handler: ({ ctx, query }) => listProducts(ctx, query) });
