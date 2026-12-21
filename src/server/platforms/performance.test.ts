// 平台口径的解析：Shopee get_shop_performance 按 metric_id 取（名字只作后备），店铺表现带目标与是否达标；TikTok performance 的转化率与客服成交额。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock("./http", () => ({ platformFetch: (...a: unknown[]) => fetchMock(...a) }));

vi.stubEnv("DATABASE_URL", "postgresql://u:p@127.0.0.1:5432/db");
vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
vi.stubEnv("APP_BASE_URL", "http://127.0.0.1:3360");
vi.stubEnv("APP_ENCRYPTION_KEY", "k".repeat(44));
vi.stubEnv("SHOPEE_HOSTS", "sg=http://127.0.0.1:3360/mock/shopee/sg");
vi.stubEnv("TIKTOK_API_HOST", "http://tiktok.test");
vi.stubEnv("TIKTOK_AUTH_HOST", "http://tiktok-auth.test");

const { shopeePerformance, meetsTarget } = await import("./shopee");
const { tiktokPerformance } = await import("./tiktok");

const SHOPEE_APP = { partnerId: "2044637", partnerKey: "k".repeat(64), host: "https://openplatform.shopee.cn" };
const SHOPEE_SHOP = { shopId: "1605010448", accessToken: "t" };

const metric = (metric_id: number, current_period: number | null, unit: number, value: number, comparator: string, metric_name?: string) => ({
  metric_type: 3, metric_id, parent_metric_id: 0, metric_name, current_period, last_period: null, unit, target: { value, comparator },
});
const shopeeReply = (metric_list: unknown[]) => ({ status: 200, json: { error: "", message: "", response: { overall_performance: { rating: 3 }, metric_list } } });

beforeEach(() => fetchMock.mockReset());

describe("meetsTarget", () => {
  it("按平台给的比较符判断；缺值、缺目标或比较符不认识时为 null", () => {
    expect(meetsTarget(4.8, ">=", 4.5)).toBe(true);
    expect(meetsTarget(4.5, ">=", 4.5)).toBe(true);
    expect(meetsTarget(12, "<", 10)).toBe(false);
    expect(meetsTarget(0, "<=", 0)).toBe(true);
    expect(meetsTarget(1, ">", 1)).toBe(false);
    expect(meetsTarget(null, "<", 10)).toBeNull();
    expect(meetsTarget(3, "<", null)).toBeNull();
    expect(meetsTarget(3, "~", 10)).toBeNull();
  });
});

describe("shopeePerformance", () => {
  it("未回复聊天数按编号 23 取：返回里没有 metric_name 也取得到", async () => {
    fetchMock.mockResolvedValue(shopeeReply([metric(11, 88, 2, 70, ">=", "response_rate"), metric(23, 7, 1, 10, "<")]));
    const m = await shopeePerformance(SHOPEE_APP, SHOPEE_SHOP);
    expect(m.nonResponded).toBe(7);
    expect(m.responseRate).toBe(88);
    expect(m.target).toBe(70);
  });

  it("平均回复时长按单位换成小时：生产返回 5（小时），4（天）乘 24，认不出的单位为 null", async () => {
    fetchMock.mockResolvedValue(shopeeReply([metric(21, 2.15, 5, 1, "<")]));
    expect((await shopeePerformance(SHOPEE_APP, SHOPEE_SHOP)).responseTimeHours).toBe(2.15);
    fetchMock.mockResolvedValue(shopeeReply([metric(21, 0.4, 4, 1, "<")]));
    expect((await shopeePerformance(SHOPEE_APP, SHOPEE_SHOP)).responseTimeHours).toBe(9.6);
    fetchMock.mockResolvedValue(shopeeReply([metric(21, 3, 9, 1, "<")]));
    expect((await shopeePerformance(SHOPEE_APP, SHOPEE_SHOP)).responseTimeHours).toBeNull();
  });

  it("编号对不上时按名字后备；两者都没有为 null，回复率目标缺省 70", async () => {
    fetchMock.mockResolvedValue(shopeeReply([{ ...metric(0, 5, 1, 10, "<", "no_of_non_responded_chats"), metric_id: undefined }]));
    const m = await shopeePerformance(SHOPEE_APP, SHOPEE_SHOP);
    expect(m.nonResponded).toBe(5);
    expect(m.responseRate).toBeNull();
    expect(m.target).toBe(70);
    expect(m.kpis).toEqual({});
  });

  it("店铺表现七项按编号取，带目标、比较符、单位与是否达标；平台没返回的项不出现", async () => {
    fetchMock.mockResolvedValue(
      shopeeReply([
        metric(22, 4.3, 1, 4.5, ">=", "shop_rating"),
        metric(1, 12.5, 2, 10, "<", "late_shipment_rate"),
        metric(42, 0.3, 2, 5, "<", "cancellation_rate"),
        metric(43, null, 2, 5, "<", "return_refund_rate"),
        metric(3, 0.5, 2, 10, "<", "non_fulfillment_rate"),
        metric(95, 92, 2, 80, ">="),
        metric(56, 1, 1, 0, "<=", "spam_listings"),
      ]),
    );
    const { kpis } = await shopeePerformance(SHOPEE_APP, SHOPEE_SHOP);
    expect(kpis.shopRating).toEqual({ value: 4.3, target: 4.5, comparator: ">=", unit: 1, met: false });
    expect(kpis.lateShipmentRate).toMatchObject({ value: 12.5, met: false });
    expect(kpis.cancellationRate).toMatchObject({ value: 0.3, target: 5, comparator: "<", unit: 2, met: true });
    expect(kpis.returnRefundRate).toMatchObject({ value: null, target: 5, met: null });
    expect(kpis.nonFulfillmentRate).toMatchObject({ value: 0.5, met: true });
    expect(kpis.customerSatisfaction).toMatchObject({ value: 92, target: 80, met: true });
    expect(kpis.listingViolations).toBeUndefined();
  });
});

describe("tiktokPerformance", () => {
  it("存下转化率、客服带来的成交额与币种（平台返回字符串，转成数字）", async () => {
    fetchMock.mockResolvedValue({
      status: 200,
      json: { code: 0, data: { performance: { support_session_count: 15, response_percentage: "93.4", satisfaction_percentage: "95.2", response_time_mins: "3.4", conversion_rate: "66.67", cs_guided_gmv: "36500", currency: "USD" } } },
    });
    const m = await tiktokPerformance({ appKey: "perf-app", appSecret: "secret" }, { accessToken: "at", cipher: "c-perf" }, "2026-12-01", "2026-12-08");
    expect(m).toMatchObject({ responseRate: 93.4, conversionRate: 66.67, csGuidedGmv: 36500, currency: "USD" });
  });

  it("平台没给这两项时为 null", async () => {
    fetchMock.mockResolvedValue({ status: 200, json: { code: 0, data: { performance: { response_percentage: "90" } } } });
    const m = await tiktokPerformance({ appKey: "perf-app", appSecret: "secret" }, { accessToken: "at", cipher: "c-perf2" }, "2026-12-01", "2026-12-08");
    expect(m).toMatchObject({ conversionRate: null, csGuidedGmv: null, currency: null });
  });
});
