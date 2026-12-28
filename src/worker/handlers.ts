import type { QueueName } from "@/server/jobs/boss";
import { usageRollover } from "@/server/billing/rollover";
import { purgeMerchants, retentionPurge, runExport } from "@/server/settings/data";
import { backfillShop, reconcileShopee, scanLogistics, syncRecentOrders } from "@/server/inbound/backfill";
import { pollReadOnlyShops } from "@/server/inbound/poll";
import { processInbound, sweepInbound } from "@/server/inbound/process";
import { refetchConversation } from "@/server/inbound/refetch";
import { enqueueBuyerTurn, fillBundle } from "@/server/conversations/bundle";
import { applyBuyerTurn } from "@/server/conversations/ingest";
import { generateDraft } from "@/server/ai/draft";
import { translateDraft, translateMessage } from "@/server/ai/translate";
import { shopMetricsJob, tokenRefreshJob } from "@/server/shops/jobs";
import { handoverScan, ticketAutoClose, ticketScan } from "@/server/tickets/jobs";
import { expireDrafts, expireInvitations, idleClose, remindUnclaimed } from "@/server/conversations/jobs";
import { deliverQueuedVideo } from "@/server/conversations/send";
import { sweepIssues } from "@/server/issues/extract";
import { reextractJob } from "@/server/issues/reextract";
import { sweepDraftReviews } from "@/server/analysis/compare";
import { embedMissingCards } from "@/server/knowledge/cards";
import { dupScanJob } from "@/server/knowledge/duplicates";
import { draftVariantJob, failStaleVariantJobs } from "@/server/knowledge/variant-drafts";
import { deliverEmail } from "@/server/core/mailer";
import { deliverFeishuCard } from "@/server/feishu/deliver";
import { backfillOrderImages } from "@/server/orders/images";
import { backfillShippedAt } from "@/server/orders/ship-backfill";
import { fetchProduct, prefetchAllProducts } from "@/server/products/info";
import { embedMissingChunks, ingestDocument } from "@/server/knowledge/ingest";
import { purgeJob } from "@/server/knowledge/purge";
import { embedMissing } from "@/server/knowledge/qa";
import { extractQa, failStaleExtracts } from "@/server/knowledge/qa-extract";
import { dailyListingSync, syncListings } from "@/server/products/dictionary";
import { analyzeLearning, failStaleLearning, pickLearning } from "@/server/knowledge/learning-analyze";
import { escalateOverdue } from "@/server/knowledge/learning-confirm";
import { reviewCards } from "@/server/knowledge/card-review";
import { runQualitySweep } from "@/server/quality/sweep";
import { qualityWeekly } from "@/server/analysis/quality";
import { executeBench } from "@/server/bench/run";
import { runBrief } from "@/server/voc/brief";
import { vocWeekly } from "@/server/voc/push";
import { cleanAgentDirs } from "@/server/agent/runtime";

type Handler = (data: Record<string, unknown>) => Promise<void>;

/** 任务名 → 处理器；随各领域模块实现逐个登记 */
export const handlers: Partial<Record<QueueName, Handler>> = {
  "usage.rollover": () => usageRollover(),
  "data.export": runExport,
  "order.images": backfillOrderImages,
  "order.ship_backfill": async (data) => {
    await backfillShippedAt(data);
  },
  "email.send": deliverEmail,
  "feishu.send": deliverFeishuCard,
  "product.fetch": fetchProduct,
  "product.prefetch": prefetchAllProducts,
  "data.retention_purge": retentionPurge,
  "merchant.purge": purgeMerchants,
  "inbound.process": processInbound,
  "inbound.sweep": () => sweepInbound(),
  "inbound.reconcile": reconcileShopee,
  "inbound.poll": () => pollReadOnlyShops(),
  "inbound.refetch": refetchConversation,
  "shopee.bundle": async (data) => {
    if (data.buyerTurn) return void (await applyBuyerTurn(String(data.messageId ?? "")));
    const record = await fillBundle(data);
    if (record?.items?.some((x) => x.role === "buyer")) await enqueueBuyerTurn(String(data.messageId));
  },
  "shop.backfill": backfillShop,
  "order.sync": syncRecentOrders,
  "logistics.scan": () => scanLogistics(),
  "draft.generate": generateDraft,
  "message.translate": translateMessage,
  "message.video_send": deliverQueuedVideo,
  "draft.translate": translateDraft,
  "token.refresh": () => tokenRefreshJob(),
  "shop.metrics": () => shopMetricsJob(),
  "ticket.scan": ticketScan,
  "ticket.auto_close": ticketAutoClose,
  "handover.scan": handoverScan,
  "conversation.idle_close": () => idleClose(),
  "draft.expire": () => expireDrafts(),
  "unclaimed.remind": () => remindUnclaimed(),
  "issue.extract": async () => {
    const r = await sweepIssues();
    if (r.picked) console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "issue sweep", ...r }));
  },
  "issue.reextract": reextractJob,
  "draft.compare": async () => {
    const r = await sweepDraftReviews();
    if (r.picked) console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "draft compare sweep", ...r }));
  },
  "invitation.expire": () => expireInvitations(),
  "knowledge.ingest": (data) => ingestDocument(data),
  "knowledge.purge": purgeJob,
  "knowledge.qa_extract": extractQa,
  "knowledge.dup_scan": dupScanJob,
  "knowledge.variant_draft": draftVariantJob,
  "knowledge.qa_embed": async () => {
    await failStaleVariantJobs();
    const stale = await failStaleExtracts();
    const staleLearning = await failStaleLearning();
    await cleanAgentDirs();
    const r = await embedMissing();
    const cards = await embedMissingCards();
    const chunks = await embedMissingChunks();
    if (r.picked || stale || staleLearning || cards.picked || chunks.picked)
      console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "qa embed sweep", ...r, staleExtracts: stale, staleLearning, cardsPicked: cards.picked, cardsEmbedded: cards.embedded, chunksPicked: chunks.picked, chunksEmbedded: chunks.embedded }));
  },
  "product.listing_sync": syncListings,
  "learning.analyze": analyzeLearning,
  "card.review": async (data) => {
    const r = await reviewCards(data ?? {});
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "card review", ...r }));
  },
  "quality.sweep": async () => {
    const result = await runQualitySweep();
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "quality sweep", ...result }));
  },
  "ai.quality_weekly": async (data) => {
    const r = await qualityWeekly(data ?? {});
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "ai quality weekly", ...r }));
  },
  "voc.weekly": async (data) => {
    const r = await vocWeekly(data ?? {});
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "voc weekly", ...r }));
  },
  "bench.run": async (data) => {
    const r = await executeBench(String(data?.runId ?? ""));
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "bench run", ...data, ...r }));
  },
  "voc.brief": async (data) => {
    const r = await runBrief(data ?? {});
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "voc brief", ...data, source: r?.source ?? null }));
  },
  "learning.pick": async (data) => {
    const r = await pickLearning(data ?? {});
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "learning pick", ...r }));
  },
  "learning.escalate": async () => {
    const r = await escalateOverdue();
    if (r.escalated) console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "learning escalate", ...r }));
  },
  "product.daily_sync": async () => {
    const r = await dailyListingSync();
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg: "product daily sync", ...r }));
  },
};
