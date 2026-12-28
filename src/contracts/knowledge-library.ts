import { z } from "zod";
import type { CardStep, ConditionMode } from "./cards";
import { zUuid } from "./common";
import { TRANSLATE_TARGETS } from "./conversations";
import { QA_QUESTION_MAX, QA_STAGES, type KnowledgeMarket, type QaStage, type QaVariant } from "./knowledge";

// 知识库只读视图（REQ-OPS-003）：成员按本人负责店铺的站点查看已发布的问答与经验卡。
// 只带接待要用的内容，不带审核、来源资料、作者、版本与效果数据。

/**
 * q 按问法与回复（问答）、标题、调用条件与步骤正文（经验卡）包含匹配；stage 为售前、售中、售后时连同「全部阶段」的一起列；id 只看这一条；
 * missing 只列缺这种语言版本的问答（没有这个语言的版本，或只有被退回的）
 */
export const libraryQuery = z.object({
  q: z.string().trim().max(QA_QUESTION_MAX).optional(),
  stage: z.enum(QA_STAGES).optional(),
  id: zUuid.optional(),
  missing: z.enum(TRANSLATE_TARGETS).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type LibraryQuery = z.infer<typeof libraryQuery>;

export type LibraryProduct = { id: string; name: string };

export type LibraryQa = {
  id: string;
  version: number;
  questions: string[];
  answer: string;
  answerVariants: QaVariant[];
  /** 空 = 通用 */
  products: LibraryProduct[];
  stage: QaStage;
  markets: KnowledgeMarket[];
  tags: string[];
};

export type LibraryCard = {
  id: string;
  title: string;
  products: LibraryProduct[];
  stage: QaStage;
  markets: KnowledgeMarket[];
  tags: string[];
  conditions: string[];
  conditionMode: ConditionMode;
  /** 每步的 qaIds 只留本人也能看到的问答 */
  steps: CardStep[];
  /** 各步问答的第一个问法与另有的语言版本 */
  qa: Array<{ id: string; question: string; langs: QaVariant["lang"][] }>;
  tips: string | null;
};

/**
 * hasShops = 本人有没断开的负责店铺，false 时 items 必为空；
 * markets 是这些店铺里知识库认得的站点（MY、TH、VN、PH、SG、ID），null = 不限（管理员）；为空时只列适用全部站点的内容
 */
export type LibraryPage<T> = { items: T[]; hasShops: boolean; markets: KnowledgeMarket[] | null; nextCursor: string | null };

/**
 * 问答第一页另带的数量（REQ-KB-017）：all 是符合关键词、阶段的问答数，missing 是其中缺本人能补的各语言版本的数（不受 missing 筛选影响）。
 * 本人能补的语言 = 负责店铺站点的本地语言；管理员（站点不限）为空
 */
export type LibraryQaCounts = { all: number; missing: Partial<Record<QaVariant["lang"], number>> };
export type LibraryQaPage = LibraryPage<LibraryQa> & { counts?: LibraryQaCounts };
