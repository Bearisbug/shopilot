// RUN-081：按 docs/TEST.md 原文执行 TC-CONV-081 至 TC-CONV-089。
// 先 pnpm scenario unclaimed-11m 拿到会话 id，再 node .shot/run081-tc.mjs <会话 id> <输出目录>
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const [convId, out] = process.argv.slice(2);
const BASE = "http://127.0.0.1:3360";
mkdirSync(out, { recursive: true });
const log = [];
let tc = "";
const check = (step, ok, observed = "") => {
  log.push({ tc, step, ok, observed });
  console.log(`${ok ? "PASS" : "FAIL"} ${tc} 第 ${step} 步${observed ? ` — ${observed}` : ""}`);
};
const psql = (sql) => execSync(`docker compose exec -T postgres psql -X -A -t -U shopilot -d shopilot`, { input: sql, env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH}` } }).toString().trim();
const errors = [];
let injected500 = false;

const SEED = `insert into message (id, merchant_id, conversation_id, external_message_id, direction, sender_role, type, text, translation, translation_source, payload, sent_at)
select gen_random_uuid(), c.merchant_id, c.id, 'verify-' || i,
  case when i % 4 = 0 then 'out' else 'in' end,
  case when i % 4 = 0 then 'agent' else 'buyer' end,
  case when i = 6 then 'order_card' else 'text' end,
  case
    when i = 6 then null
    when i = 5 then 'Saya sudah bayar order ORD-9988, bila sampai?'
    when i = 14 then 'Link produk: https://shopee.com.my/product/123/456. Ada warna hitam?'
    when i % 4 = 0 then 'Terima kasih, kami semak dulu (balasan ' || (i / 4) || ')'
    else 'Mesej pembeli ' || (i / 4) || '-' || (i % 4)
  end,
  case when i % 4 <> 0 and i <> 6 then '买家消息 ' || (i / 4) || '-' || (i % 4) else null end,
  case when i % 4 <> 0 and i <> 6 then 'platform' else null end,
  case when i = 6 then '{"orderId":"251119998800"}'::jsonb else null end,
  now() - interval '8 days 12 hours' + (i / 4) * interval '6 hours' + (i % 4) * interval '1 minute'
from conversation c, generate_series(1, 130) as i
where c.id = '${convId}';`;
const NEW2 = `insert into message (id, merchant_id, conversation_id, external_message_id, direction, sender_role, type, text, sent_at) select gen_random_uuid(), merchant_id, id, 'verify-new-' || g, 'in', 'buyer', 'text', 'Pesanan baru ' || g, now() + g * interval '1 second' from conversation, generate_series(1, 2) g where id = '${convId}';`;

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", timezoneId: "Asia/Kuala_Lumpur" });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && !(injected500 && /status of 500/.test(m.text())) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  const login = async (p, email) => {
    await p.goto(`${BASE}/login`);
    await p.fill("#email", email);
    await p.fill("#password", process.env.SHOT_PASSWORD ?? "Shopilot-Demo-2026");
    await p.click('button[type="submit"]');
    await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  };
  await login(page, "owner@demo.test");
  const scroller = () => page.locator(".scroll-y").filter({ has: page.locator("[data-mid]") }).first();
  const open = async (id, q = "") => {
    await page.goto(`${BASE}/wb/${id}${q}`, { waitUntil: "networkidle" });
    await scroller().waitFor();
    await page.waitForTimeout(600);
  };

  // —— §3 夹具：认领 → 插 130 条 → 找一条已结束会话
  tc = "夹具";
  await open(convId);
  await page.getByRole("button", { name: "认领", exact: true }).click();
  await page.locator("#wb-reply").waitFor({ timeout: 10000 });
  psql(SEED);
  const total = psql(`select count(*) from message where conversation_id = '${convId}';`);
  const closedId = psql(`select id from conversation where handling_state = 'closed' and merchant_id = (select merchant_id from conversation where id = '${convId}') order by last_message_at desc nulls last limit 1;`);
  check(2, Number(total) === 131 && closedId.length === 36, `消息 ${total} 条，已结束会话 ${closedId}`);

  // —— TC-CONV-083
  tc = "TC-CONV-083";
  await open(convId);
  const rows = await page.locator("[data-mid]").count();
  const days = await scroller().locator("p.self-center").allTextContents();
  const dayOk = days.includes("今天") && days.includes("昨天") && days.some((d) => /^星期/.test(d)) && days.every((d) => d === "今天" || d === "昨天" || /^星期/.test(d));
  check(1, rows <= 50 && dayOk, `rows=${rows}；分隔：${days.join(" | ")}`);
  const g = await page.evaluate(() => {
    const rs = [...document.querySelectorAll("[data-mid]")];
    let inner = null, outer = [], lastMetaOk = true, innerMetaOk = true;
    for (let i = 1; i < rs.length; i++) {
      const wrap = rs[i].parentElement;
      const d = Math.round(rs[i].getBoundingClientRect().top - rs[i - 1].getBoundingClientRect().bottom);
      if (wrap.classList.contains("mt-0.5")) {
        if (inner === null) inner = d;
        if (rs[i - 1].querySelector(".tabular-nums")) innerMetaOk = false;
      } else {
        if (!wrap.querySelector("p.self-center")) outer.push(d);
        if (!rs[i - 1].querySelector(".tabular-nums")) lastMetaOk = false;
      }
    }
    if (!rs.at(-1).querySelector(".tabular-nums")) lastMetaOk = false;
    return { inner, outer: [...new Set(outer)], innerMetaOk, lastMetaOk };
  });
  check(2, g.inner === 2 && g.outer.length === 1 && g.outer[0] === 12 && g.innerMetaOk && g.lastMetaOk, JSON.stringify(g));
  await page.screenshot({ path: `${out}/run-081-TC-CONV-083-1.png` });

  // —— TC-CONV-084
  tc = "TC-CONV-084";
  await scroller().evaluate((el) => (el.scrollTop = el.scrollHeight - el.clientHeight - 900));
  await page.waitForTimeout(400);
  const jump = page.getByRole("button", { name: /^回到最新消息/ });
  const box1 = await jump.boundingBox();
  const sc1 = await scroller().boundingBox();
  check(1, (await jump.isVisible()) && box1.x + box1.width > sc1.x + sc1.width - 40 && box1.y + box1.height > sc1.y + sc1.height - 40, `按钮 ${Math.round(box1.width)}×${Math.round(box1.height)}，距右 ${Math.round(sc1.x + sc1.width - box1.x - box1.width)}px、距底 ${Math.round(sc1.y + sc1.height - box1.y - box1.height)}px`);
  const top0 = await scroller().evaluate((el) => el.scrollTop);
  psql(NEW2);
  const got2 = await page.getByRole("button", { name: "回到最新消息，有 2 条新消息" }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  const top1 = await scroller().evaluate((el) => el.scrollTop);
  const badge = (await jump.textContent())?.trim();
  check(2, got2 && badge === "2" && Math.abs(top1 - top0) <= 1, `读屏名含 2 条=${got2}，按钮文字「${badge}」，scrollTop ${top0} → ${top1}`);
  await page.screenshot({ path: `${out}/run-081-TC-CONV-084-2.png` });
  await jump.click();
  await page.waitForTimeout(1000);
  const dist = await scroller().evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  check(3, dist === 0 && !(await jump.isVisible()), `离底 ${dist}px`);

  // —— TC-CONV-085
  tc = "TC-CONV-085";
  const link = page.locator('a[href="https://shopee.com.my/product/123/456"]');
  for (let k = 0; k < 6 && (await link.count()) === 0; k++) {
    const n = await page.locator("[data-mid]").count();
    await scroller().evaluate((el) => (el.scrollTop = 0));
    await page.waitForFunction((c) => document.querySelectorAll("[data-mid]").length > c, n, { timeout: 8000 }).catch(() => {});
  }
  await link.scrollIntoViewIfNeeded().catch(() => {});
  const la = (await link.count()) === 1 ? await link.evaluate((a) => ({ text: a.textContent, target: a.target, rel: a.rel, after: a.nextSibling?.textContent?.slice(0, 2) })) : null;
  check(1, la && la.text === "https://shopee.com.my/product/123/456" && la.target === "_blank" && la.rel === "noopener noreferrer" && la.after?.startsWith("."), JSON.stringify(la));
  await page.screenshot({ path: `${out}/run-081-TC-CONV-085-1.png` });

  // —— TC-CONV-086
  tc = "TC-CONV-086";
  await open(convId);
  const n50 = await page.locator("[data-mid]").count();
  const anchor = await page.locator("[data-mid]").first().getAttribute("data-mid");
  await scroller().evaluate((el) => (el.scrollTop = 0));
  await page.waitForTimeout(100);
  const y0 = await page.locator(`[data-mid="${anchor}"]`).evaluate((el) => el.getBoundingClientRect().top);
  await page.waitForFunction((c) => document.querySelectorAll("[data-mid]").length > c, n50, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(500);
  const n100 = await page.locator("[data-mid]").count();
  const y1 = await page.locator(`[data-mid="${anchor}"]`).evaluate((el) => el.getBoundingClientRect().top);
  check(1, n50 === 50 && n100 === 100 && Math.abs(y1 - y0) <= 48, `${n50} → ${n100} 条，原首条在视口中的位置 ${Math.round(y0)} → ${Math.round(y1)}px`);
  injected500 = true;
  let calls = 0;
  const RE = /\/api\/v1\/conversations\/[^/?]+\?before=/;
  await page.route(RE, (r) => { calls++; r.fulfill({ status: 500, contentType: "application/problem+json", body: JSON.stringify({ type: "/errors/internal", title: "x", status: 500 }) }); });
  await open(convId);
  await scroller().evaluate((el) => (el.scrollTop = 0));
  const failShown = await page.getByText("更早的消息没加载出来").waitFor({ timeout: 15000 }).then(() => true, () => false);
  const callsAt = calls;
  await page.waitForTimeout(3000);
  check(2, failShown && (await page.getByRole("button", { name: "重试", exact: true }).isVisible()) && calls === callsAt, `提示出现=${failShown}，3 秒内请求次数 ${callsAt} → ${calls}`);
  await page.screenshot({ path: `${out}/run-081-TC-CONV-086-2.png` });
  await page.unroute(RE);
  await page.waitForTimeout(300);
  injected500 = false;
  const nf = await page.locator("[data-mid]").count();
  await page.getByRole("button", { name: "重试", exact: true }).click();
  const more = await page.waitForFunction((c) => document.querySelectorAll("[data-mid]").length > c, nf, { timeout: 10000 }).then(() => true, () => false);
  check(3, more, `${nf} → ${await page.locator("[data-mid]").count()} 条`);

  // —— TC-CONV-081
  tc = "TC-CONV-081";
  await open(convId);
  await page.getByRole("button", { name: "在会话中搜索" }).click();
  const box = page.getByRole("searchbox", { name: "在会话中搜索" }).or(page.getByRole("textbox", { name: "在会话中搜索" }));
  const ph = await box.getAttribute("placeholder");
  check(1, (await box.evaluate((el) => el === document.activeElement)) && ph === "搜消息、译文或订单号", `焦点在输入框，占位「${ph}」`);
  const hits = await (await page.request.get(`${BASE}/api/v1/conversations/${convId}/messages/search?q=9988`)).json();
  const searchAt = [];
  page.on("request", (r) => r.url().includes("/messages/search") && searchAt.push(Date.now()));
  const typedAt = Date.now();
  await box.fill("9988");
  await page.waitForFunction(() => document.querySelector("[data-mid].outline-2") !== null, null, { timeout: 15000, polling: 50 }).catch(() => {});
  const f1 = await page.evaluate(() => {
    const el = document.querySelector("[data-mid].outline-2");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const s = el.closest(".scroll-y").getBoundingClientRect();
    return { mid: el.getAttribute("data-mid"), center: Math.round(r.top + r.height / 2 - (s.top + s.height / 2)), at: Date.now() };
  });
  const s1 = await page.getByText("第 1 处，共 2 处").isVisible();
  const reqAt = searchAt[0] ?? 0;
  const orderCard = f1 ? await page.locator(`[data-mid="${f1.mid}"]`).textContent() : "";
  await page.waitForTimeout(2000);
  const stillFlash = await page.evaluate(() => document.querySelector("[data-mid].outline-2") !== null);
  check(2, f1 && f1.mid === hits.items[0].id && /251119998800/.test(orderCard) && Math.abs(f1.center) <= 60 && s1 && reqAt - typedAt >= 150 && reqAt - typedAt <= 450 && !stillFlash, `输入后 ${reqAt - typedAt} ms 发起搜索；跳到 ${f1?.mid}（含 251119998800=${/251119998800/.test(orderCard)}），偏中 ${f1?.center}px；2 秒后描边已消失=${!stillFlash}`);
  await page.screenshot({ path: `${out}/run-081-TC-CONV-081-2.png` });
  await box.press("Enter");
  await page.waitForFunction(() => document.querySelector("[data-mid].outline-2") !== null, null, { timeout: 8000, polling: 50 }).catch(() => {});
  const hl = await page.evaluate(() => {
    const h = CSS.highlights.get("wb-search");
    const texts = h ? [...h].map((r) => r.toString()) : [];
    let deco = "";
    for (const sh of document.styleSheets) {
      try { for (const r of sh.cssRules) if (r.selectorText?.includes("::highlight(wb-search)")) deco = r.style.textDecoration || r.style.textDecorationLine; } catch {}
    }
    return { texts, deco, mid: document.querySelector("[data-mid].outline-2")?.getAttribute("data-mid") };
  });
  check(3, hl.mid === hits.items[1].id && hl.texts.includes("9988") && /underline/.test(hl.deco) && (await page.getByText("第 2 处，共 2 处").isVisible()), JSON.stringify(hl));
  await page.screenshot({ path: `${out}/run-081-TC-CONV-081-3.png` });
  await page.waitForTimeout(1800);
  await box.press("Shift+Enter");
  const a = await page.getByText("第 1 处，共 2 处").waitFor({ timeout: 8000 }).then(() => true, () => false);
  const aMid = await page.waitForFunction((id) => document.querySelector(`[data-mid="${id}"].outline-2`) !== null, hits.items[0].id, { timeout: 8000, polling: 50 }).then(() => hits.items[0].id, () => null);
  await page.waitForTimeout(1800);
  await box.press("Shift+Enter");
  const b = await page.getByText("第 2 处，共 2 处").waitFor({ timeout: 8000 }).then(() => true, () => false);
  await box.press("Enter");
  const c = await page.getByText("第 1 处，共 2 处").waitFor({ timeout: 8000 }).then(() => true, () => false);
  check(4, a && aMid === hits.items[0].id && b && c, `Shift+回车→第 1 处（订单卡=${aMid === hits.items[0].id}）；再 Shift+回车→第 2 处=${b}；回车→第 1 处=${c}`);
  await page.getByRole("button", { name: "更早一处（回车）" }).click();
  check(5, await page.getByText("第 2 处，共 2 处").waitFor({ timeout: 8000 }).then(() => true, () => false));
  await box.fill("Link produk");
  const one = await page.getByText("第 1 处，共 1 处").waitFor({ timeout: 15000 }).then(() => true, () => false);
  check(6, one && (await page.getByRole("button", { name: "更早一处（回车）" }).isDisabled()) && (await page.getByRole("button", { name: "更新一处（Shift + 回车）" }).isDisabled()), `第 1 处，共 1 处=${one}`);
  await box.fill("zzzz-not-here");
  check(7, await page.getByText("没有找到").waitFor({ timeout: 8000 }).then(() => true, () => false));
  await box.press("Escape");
  await page.waitForTimeout(300);
  const esc = { closed: (await box.count()) === 0, focus: await page.evaluate(() => document.activeElement?.id), hl: await page.evaluate(() => CSS.highlights.size) };
  check(8, esc.closed && esc.focus === "wb-search-toggle" && esc.hl === 0, JSON.stringify(esc));

  // —— TC-CONV-087
  tc = "TC-CONV-087";
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const dragIn = (b64) => page.evaluate((b) => {
    const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "photo.png", { type: "image/png" }));
    window.__dt = dt;
    document.querySelector("section[aria-label^='与 ']").dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, b64);
  const strip = () => page.locator('ul[aria-label="待发送的附件，按发送顺序排列"] > li').count();
  const s0 = await strip();
  await dragIn(PNG);
  await page.waitForTimeout(300);
  const overlay = page.getByText("松开添加到附件");
  check(1, await overlay.isVisible(), `附件条原有 ${s0} 项`);
  await page.screenshot({ path: `${out}/run-081-TC-CONV-087-1.png` });
  await page.evaluate(() => document.querySelector("#wb-reply").dispatchEvent(new DragEvent("drop", { dataTransfer: window.__dt, bubbles: true, cancelable: true })));
  await page.waitForTimeout(500);
  const s1n = await strip();
  check(2, s1n === s0 + 1 && !(await overlay.isVisible()), `附件条 ${s0} → ${s1n} 项`);
  // 附件留在 <会话>，后面草稿用例从空输入框开始：先移除
  await page.getByRole("button", { name: /^移除/ }).first().click().catch(() => {});
  await open(closedId);
  const c0 = await strip();
  await dragIn(PNG);
  await page.waitForTimeout(300);
  const noOverlay = !(await overlay.isVisible());
  await page.evaluate(() => document.querySelector("section[aria-label^='与 ']").dispatchEvent(new DragEvent("drop", { dataTransfer: window.__dt, bubbles: true, cancelable: true })));
  await page.waitForTimeout(400);
  const c1 = await strip();
  check(3, noOverlay && c0 === c1, `遮罩未出现=${noOverlay}，附件条 ${c0} → ${c1} 项`);

  // —— TC-CONV-088
  tc = "TC-CONV-088";
  await open(convId);
  await page.locator("#wb-reply").fill("Baik, saya semak status pesanan sekarang");
  await page.waitForTimeout(300);
  await open(closedId, "?view=mine");
  const row = page.locator(`a[href*="${convId}"]`).first();
  const rowText = (await row.textContent()) ?? "";
  const bold = await row.locator("span", { hasText: /^草稿：$/ }).evaluate((el) => Number(getComputedStyle(el).fontWeight)).catch(() => 0);
  check(1, rowText.includes("草稿：Baik, saya semak") && bold >= 600, `行文字「${rowText.slice(0, 90)}」；「草稿：」字重 ${bold}`);
  await page.screenshot({ path: `${out}/run-081-TC-CONV-088-1.png` });
  await open(convId);
  await page.locator("#wb-reply").fill("");
  await page.waitForTimeout(300);
  await open(closedId, "?view=mine");
  const rowText2 = (await page.locator(`a[href*="${convId}"]`).first().textContent()) ?? "";
  check(2, !rowText2.includes("草稿：") && rowText2.includes("Pesanan baru 2"), `行文字「${rowText2.slice(0, 90)}」`);

  // —— TC-CONV-089
  tc = "TC-CONV-089";
  await page.setViewportSize({ width: 390, height: 844 });
  await open(convId);
  const ov1 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(1, ov1 <= 0, `scrollWidth - 视口 = ${ov1}`);
  await page.getByRole("button", { name: "在会话中搜索" }).click();
  await box.fill("9988");
  const m1 = await page.getByText("第 1 处，共 2 处").waitFor({ timeout: 15000 }).then(() => true, () => false);
  await page.waitForTimeout(900);
  const ov2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(2, m1 && ov2 <= 0, `第 1 处，共 2 处=${m1}，scrollWidth - 视口 = ${ov2}`);
  await page.screenshot({ path: `${out}/run-081-TC-CONV-089-2.png` });
  await page.setViewportSize({ width: 1440, height: 900 });

  // —— TC-CONV-082（前置另插两条，放最后跑）
  tc = "TC-CONV-082";
  const tag = Date.now();
  psql(`insert into message (id, merchant_id, conversation_id, external_message_id, direction, sender_role, type, text, sent_at)
    select gen_random_uuid(), merchant_id, id, 'edge-${tag}-1', 'in', 'buyer', 'text', 'Diskaun 0% hari ini', now() - interval '1 hour' from conversation where id = '${convId}';
  insert into message (id, merchant_id, conversation_id, external_message_id, direction, sender_role, type, text, sent_at)
    select gen_random_uuid(), merchant_id, id, 'edge-${tag}-2', 'out', 'system', 'text', '系统事件 ORD-9988 已同步', now() - interval '50 minutes' from conversation where id = '${convId}';`);
  const api = async (p, q, id = convId) => { const r = await p.request.get(`${BASE}/api/v1/conversations/${id}/messages/search?q=${encodeURIComponent(q)}`); return { status: r.status(), body: await r.json().catch(() => null) }; };
  let r = await api(page, "9988");
  check(1, r.status === 200 && r.body.total === 2 && r.body.items[0].id === hits.items[0].id && r.body.items[1].id === hits.items[1].id && r.body.items[0].sentAt > r.body.items[1].sentAt, `200 total=${r.body.total}`);
  r = await api(page, "买家消息 3-2");
  check(2, r.status === 200 && r.body.total === 1, `total=${r.body.total}`);
  r = await api(page, "ord-9988");
  check(3, r.status === 200 && r.body.total === 1, `total=${r.body.total}`);
  const p0 = await api(page, "0%"), p1 = await api(page, "%"), p2 = await api(page, "_");
  check(4, p0.body.total === 1 && p1.body.total === 1 && JSON.stringify(p2.body) === '{"items":[],"total":0}', `0%→${p0.body.total}，%→${p1.body.total}，_→${JSON.stringify(p2.body)}`);
  const e0 = await api(page, "   "), e1 = await api(page, "  9988  "), e2 = await api(page, "x".repeat(100)), e3 = await api(page, "x".repeat(101));
  check(5, e0.status === 422 && e0.body.type.endsWith("/errors/validation") && e1.status === 200 && e1.body.total === 2 && e2.status === 200 && e3.status === 422 && e3.body.type.endsWith("/errors/validation"), `空格 ${e0.status} ${e0.body.type}；两边空格 ${e1.status} total=${e1.body.total}；100 字 ${e2.status}；101 字 ${e3.status} ${e3.body.type}`);
  const anon = (await (await browser.newContext()).request.get(`${BASE}/api/v1/conversations/${convId}/messages/search?q=9988`)).status();
  const none = (await api(page, "9988", "00000000-0000-0000-0000-000000000000")).status;
  const as = {};
  for (const email of ["other@demo.test", "lead@demo.test", "agent@demo.test"]) {
    const pg = await (await browser.newContext()).newPage();
    await login(pg, email);
    as[email] = (await api(pg, "9988")).status;
    if (email === "agent@demo.test") as.agentDetail = (await pg.request.get(`${BASE}/api/v1/conversations/${convId}`)).status();
  }
  check(6, anon === 401 && none === 404 && as["other@demo.test"] === 404 && as["lead@demo.test"] === 200 && as["agent@demo.test"] === 404 && as.agentDetail === 404, `未登录 ${anon}；不存在 ${none}；${JSON.stringify(as)}`);

  tc = "整轮";
  check("控制台", errors.length === 0, errors.slice(0, 5).join(" | "));
} finally {
  await browser.close();
}
writeFileSync(`${out}/run-081-chat-tc.json`, JSON.stringify(log, null, 2));
console.log(`\n${log.filter((x) => x.ok).length}/${log.length} 通过`);
