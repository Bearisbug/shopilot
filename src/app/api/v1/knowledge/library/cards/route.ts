import { libraryQuery } from "@/contracts/knowledge-library";
import { route } from "@/server/http/route";
import { libraryCards } from "@/server/knowledge/library";

// 知识库只读视图的经验卡（REQ-OPS-003）：全部成员可读，只列已发布、适用本人可服务站点的
export const GET = route({ auth: "member", perm: "wb.handle", query: libraryQuery, handler: ({ ctx, query }) => libraryCards(ctx, query) });
