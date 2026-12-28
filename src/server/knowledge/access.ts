// 本人在知识库里能做到哪一步：只能提建议 / 管只适用自己国家的内容 / 能改全部站点共用的内容。
import type { MemberContext } from "@/server/auth/context";

export type KbLevel = "suggest" | "local" | "shared";

export const kbLevel = (ctx: MemberContext): KbLevel => (ctx.can("knowledge.shared") ? "shared" : ctx.can("knowledge.manage") ? "local" : "suggest");
