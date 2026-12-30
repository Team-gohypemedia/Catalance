// Part D: Meta business-messaging events, the receipt email and the payments router. Fakes only (no network).
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createMemoryLeadStore } from "../lead-store.js";
import { buildBusinessMessagingEvent, createMetaEvents, resolveMetaWaConfig } from "../meta-events.js";
import { buildReceiptEmail } from "../receipt.js";
import { DEFAULT_PAYMENT_PLAN } from "../../../projects/service-payment-plan.js";
import { createSalesPaymentsRouter, renderCallbackPage } from "../payments-router.js";
import { resolveCallbackUrl } from "../payments.js";
import { createClock, silentLogger } from "./payments-fakes.helper.mjs";

const META_ENV = {
  META_WA_DATASET_ID: "wa_dataset_1",
  META_PIXEL_ID: "pixel_1",
  META_CAPI_ACCESS_TOKEN: "token_x",
  META_TEST_EVENT_CODE: "TEST123",
  META_GRAPH_VERSION: "v22.0",
  WHATSAPP_WABA_ID: "waba_9",
};

const fakeFetch = (status = 200) => {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => ({}) };
  };
  fn.calls = calls;
  return fn;
};

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

test("meta: Purchase payload is a business-messaging event with ctwa_clid, hashed phone, INR value and the purchase id", async () => {
  const now = createClock();
  const leadStore = createMemoryLeadStore({ now });
  const lead = await leadStore.ensure("919876543210", { ctwaClid: "ARAkLkA8rmlF" });
  const fetchImpl = fakeFetch();
  const meta = createMetaEvents({ fetchImpl, leadStore, env: META_ENV, now, logger: silentLogger });
  const result = await meta.sendPurchase({ lead, prepayment: { razorpayPaymentId: "pay_ABC", totalAmount: 4248 } });
  assert.equal(result.sent, true);
  assert.equal(fetchImpl.calls.length, 1);
  const { url, body } = fetchImpl.calls[0];
  assert.equal(url, "https://graph.facebook.com/v22.0/wa_dataset_1/events");
  assert.equal(body.access_token, "token_x");
  assert.equal(body.test_event_code, "TEST123");
  const [event] = body.data;
  assert.equal(event.event_name, "Purchase");
  assert.equal(event.event_id, "purchase_pay_ABC");
  assert.equal(event.action_source, "business_messaging");
  assert.equal(event.messaging_channel, "whatsapp");
  assert.equal(event.event_time, Math.floor(now() / 1000));
  assert.deepEqual(event.user_data, { ctwa_clid: "ARAkLkA8rmlF", whatsapp_business_account_id: "waba_9", ph: [sha256("919876543210")] });
  assert.deepEqual(event.custom_data, { currency: "INR", value: 4248 });
  const recorded = await leadStore.listEvents(lead.id, { type: "meta_purchase" });
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].data.sent, true);
  // once per payment
  assert.equal((await meta.sendPurchase({ lead, prepayment: { razorpayPaymentId: "pay_ABC", totalAmount: 4248 } })).reason, "already_sent");
  assert.equal(fetchImpl.calls.length, 1);
});

test("meta: no ctwa_clid → skipped without a request; dataset falls back to META_PIXEL_ID", async () => {
  const fetchImpl = fakeFetch();
  const meta = createMetaEvents({ fetchImpl, env: META_ENV, logger: silentLogger });
  const result = await meta.sendPurchase({ lead: { id: "l1", phone: "919800000000", ctwaClid: null }, prepayment: { razorpayPaymentId: "pay_1", totalAmount: 100 } });
  assert.deepEqual([result.sent, result.reason], [false, "no_ctwa_clid"]);
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(resolveMetaWaConfig({ META_PIXEL_ID: "pixel_1" }).datasetId, "pixel_1");
  assert.equal(resolveMetaWaConfig({ META_PIXEL_ID: "pixel_1", META_GRAPH_VERSION: "" }).graphVersion, "v21.0");
  const event = buildBusinessMessagingEvent({ eventName: "LeadSubmitted", eventTime: 1, ctwaClid: "c" });
  assert.deepEqual(event.user_data, { ctwa_clid: "c" });
  assert.equal("custom_data" in event, false);
});

test("meta: LeadSubmitted sets leadEventSentAt once, records meta_lead; failures and missing config never throw", async () => {
  const now = createClock();
  const leadStore = createMemoryLeadStore({ now });
  const lead = await leadStore.ensure("919876543210", { ctwaClid: "clid_1", amount: 18000 });
  const fetchImpl = fakeFetch();
  const meta = createMetaEvents({ fetchImpl, leadStore, env: META_ENV, now, logger: silentLogger });
  const result = await meta.sendLeadSubmitted({ lead, project: { id: "proj_1", budget: 18000 } });
  assert.equal(result.sent, true);
  assert.equal(fetchImpl.calls[0].body.data[0].event_name, "LeadSubmitted");
  assert.equal(fetchImpl.calls[0].body.data[0].event_id, "lead_proj_1");
  assert.deepEqual(fetchImpl.calls[0].body.data[0].custom_data, { currency: "INR", value: 18000 });
  const updated = await leadStore.getById(lead.id);
  assert.ok(updated.leadEventSentAt);
  assert.equal((await meta.sendLeadSubmitted({ lead: updated, project: { id: "proj_1" } })).reason, "already_sent");
  assert.equal((await leadStore.listEvents(lead.id, { type: "meta_lead" })).length, 1);

  const throwing = createMetaEvents({ fetchImpl: async () => { throw new Error("offline"); }, env: META_ENV, logger: silentLogger });
  assert.equal((await throwing.sendLeadSubmitted({ lead: { ctwaClid: "c" }, project: { id: "p" } })).sent, false);
  const rejected = createMetaEvents({ fetchImpl: fakeFetch(400), env: META_ENV, logger: silentLogger });
  assert.equal((await rejected.sendPurchase({ lead: { ctwaClid: "c" }, prepayment: { razorpayPaymentId: "pay_2", totalAmount: 1 } })).reason, "http_400");
  const unconfigured = createMetaEvents({ fetchImpl, env: {}, logger: silentLogger });
  assert.equal((await unconfigured.sendPurchase({ lead: { ctwaClid: "c" }, prepayment: { razorpayPaymentId: "pay_3", totalAmount: 1 } })).reason, "not_configured");
  const testEnv = createMetaEvents({ fetchImpl, env: { ...META_ENV, NODE_ENV: "test" }, logger: silentLogger });
  assert.equal((await testEnv.sendPurchase({ lead: { ctwaClid: "c" }, prepayment: { razorpayPaymentId: "pay_4", totalAmount: 1 } })).reason, "disabled");
  assert.equal(fetchImpl.calls.length, 1);
});

test("receipt: amounts, payment receipt line (no GST invoice exists), company details; plain words, no refund talk; Hindi version", () => {
  const prepayment = { projectId: "proj_1", clientPrice: 18000, baseAmount: 3600, gstAmount: 648, totalAmount: 4248, razorpayPaymentId: "pay_ABC", paidAt: new Date("2026-12-23T10:00:00Z") };
  const company = { legalName: "Catalance Technologies Pvt Ltd", gstin: "07ABCDE1234F1Z5", address: "Okhla, New Delhi" };
  const mail = buildReceiptEmail({ prepayment, project: { id: "proj_1", title: "Website for <Brew Point>", paymentPlan: { parts: DEFAULT_PAYMENT_PLAN.parts.map((part) => ({ ...part })) } }, company, language: "en", frontendUrl: "https://catalance.in", name: "Priya" });
  assert.equal(mail.subject, "Payment received: ₹4,248 for Website for <Brew Point>");
  for (const part of ["₹4,248", "₹3,600 (20% of the price) + ₹648 GST (18%)", "₹18,000 + GST", "pay_ABC", "Keep this email as your payment receipt.", "40% after phase 2 (the first half of the work) is approved and 40% after phase 3", "Catalance Technologies Pvt Ltd", "GSTIN: 07ABCDE1234F1Z5", "Okhla, New Delhi", "https://catalance.in/client/proposal?projectId=proj_1"]) {
    assert.ok(mail.text.includes(part), part);
  }
  assert.ok(mail.html.includes("Website for &lt;Brew Point&gt;"), "html is escaped");
  assert.doesNotMatch(`${mail.text}${mail.html}`, /freelancer|refund/i);
  const hi = buildReceiptEmail({ prepayment, project: { title: "Website" }, company: {}, language: "hi" });
  assert.match(hi.text, /भुगतान की रसीद/);
  assert.doesNotMatch(`${mail.text}${hi.text}`, /GST invoice|GST इनवॉइस|design|डिज़ाइन/i);
  assert.doesNotMatch(hi.text, /Catalance|GSTIN/, "no company details set: the block is left out (the setting is the only source)");
});

test("callback URL: FRONTEND_URL + /api, overridable by WHATSAPP_SALES_CALLBACK_BASE_URL", () => {
  assert.equal(resolveCallbackUrl({}), "https://catalance.in/api/whatsapp-agent/sales/pay/callback");
  assert.equal(resolveCallbackUrl({ FRONTEND_URL: "https://catalance.org/, https://other" }), "https://catalance.org/api/whatsapp-agent/sales/pay/callback");
  assert.equal(resolveCallbackUrl({ WHATSAPP_SALES_CALLBACK_BASE_URL: "https://api.catalance.in/api/" }), "https://api.catalance.in/api/whatsapp-agent/sales/pay/callback");
  assert.equal(resolveCallbackUrl({ WHATSAPP_SALES_CALLBACK_BASE_URL: "https://x.in/hooks/pay/callback" }), "https://x.in/hooks/pay/callback");
});

test("callback page: paid / not paid, in the lead's language, with a wa.me link to the business number", () => {
  const paid = renderCallbackPage({ paid: true, language: "en", businessNumber: "+91 88828 55425" });
  assert.match(paid, /Payment received ✓/);
  assert.match(paid, /href="https:\/\/wa\.me\/918882855425"/);
  assert.match(paid, /width=device-width/);
  assert.doesNotMatch(paid, /<script/i);
  const notPaid = renderCallbackPage({ paid: false, language: "hinglish", businessNumber: "918882855425" });
  assert.match(notPaid, /Payment complete nahi hua/);
  assert.match(notPaid, /wa\.me\/918882855425/);
  assert.match(renderCallbackPage({ paid: true, language: "xx" }), /Payment received/);
});

const mockRes = () => {
  const res = { statusCode: 200, headers: {}, body: null, contentType: null };
  res.status = (code) => ((res.statusCode = code), res);
  res.set = (key, value) => ((res.headers[key.toLowerCase()] = value), res);
  res.type = (value) => ((res.contentType = value), res);
  res.send = (body) => ((res.body = body), res);
  res.json = (body) => ((res.body = body), res);
  return res;
};

const runRoute = (router, { method, url, query = {}, headers = {}, body = undefined }) =>
  new Promise((resolve, reject) => {
    const res = mockRes();
    const done = (value) => resolve({ res, value });
    for (const key of ["send", "json"]) {
      const original = res[key];
      res[key] = (payload) => {
        original(payload);
        done();
        return res;
      };
    }
    const req = { method, url, originalUrl: url, query, headers, body, get: (name) => headers[String(name).toLowerCase()] };
    router(req, res, (error) => (error ? reject(error) : done("next")));
  });

test("router: webhook is 404 without RAZORPAY_WEBHOOK_SECRET; with it, the raw body + signature go to the service", async () => {
  const seen = [];
  const service = {
    handleWebhook: async (input) => {
      seen.push(input);
      return input.signature === "good" ? { ok: true } : { ok: false, reason: "bad_signature" };
    },
  };
  const off = createSalesPaymentsRouter({ getService: async () => service, webhookSecret: () => "", logger: silentLogger });
  const offResult = await runRoute(off, { method: "POST", url: "/webhook", body: Buffer.from("{}"), headers: { "x-razorpay-signature": "good" } });
  assert.equal(offResult.res.statusCode, 404);
  assert.equal(seen.length, 0);

  const on = createSalesPaymentsRouter({ getService: async () => service, webhookSecret: () => "secret", logger: silentLogger });
  const ok = await runRoute(on, { method: "POST", url: "/webhook", body: Buffer.from('{"event":"x"}'), headers: { "x-razorpay-signature": "good" } });
  assert.equal(ok.res.statusCode, 200);
  assert.ok(Buffer.isBuffer(seen[0].rawBody));
  assert.equal(seen[0].rawBody.toString(), '{"event":"x"}');
  const bad = await runRoute(on, { method: "POST", url: "/webhook", body: Buffer.from("{}"), headers: { "x-razorpay-signature": "nope" } });
  assert.equal(bad.res.statusCode, 400);
});

test("router: callback renders the page from the service result; admin routes need auth + admin", async () => {
  const service = {
    confirmFromCallback: async (query) => (query.razorpay_signature === "ok" ? { ok: true, status: "PAID", lead: { language: "hi" } } : { ok: false, status: "BAD_SIGNATURE" }),
    listPrepayments: async ({ status }) => [{ id: "pp_1", status }],
  };
  const guard = [];
  const router = createSalesPaymentsRouter({
    getService: async () => service,
    businessNumber: () => "918882855425",
    requireAuth: (req, _res, next) => (guard.push("auth"), (req.user = { id: "admin_1" }), next()),
    requireAdmin: (_req, _res, next) => (guard.push("admin"), next()),
    logger: silentLogger,
  });
  const paid = await runRoute(router, { method: "GET", url: "/callback?razorpay_signature=ok", query: { razorpay_signature: "ok" } });
  assert.equal(paid.res.statusCode, 200);
  assert.equal(paid.res.contentType, "html");
  assert.equal(paid.res.headers["cache-control"], "no-store");
  assert.match(paid.res.body, /भुगतान मिल गया ✓/);
  const notPaid = await runRoute(router, { method: "GET", url: "/callback", query: {} });
  assert.match(notPaid.res.body, /Payment not completed/);

  const list = await runRoute(router, { method: "GET", url: "/admin/prepayments?status=PAID", query: { status: "PAID" } });
  assert.deepEqual(guard, ["auth", "admin"]);
  assert.deepEqual(list.res.body, { data: { prepayments: [{ id: "pp_1", status: "PAID" }] } });

  const refundService = {
    approveRefund: async ({ prepaymentId, adminId }) =>
      prepaymentId === "pp_paid" ? { ok: true, status: "REFUNDED", adminId } : { ok: false, status: "APPLIED", reason: "not_refundable" },
    recheck: async (id) => (id === "missing" ? { ok: false, status: "NOT_FOUND", prepayment: null } : { ok: true, status: "CREATED", changed: false }),
  };
  const adminRouter = createSalesPaymentsRouter({
    getService: async () => refundService,
    requireAuth: (req, _res, next) => ((req.user = { id: "admin_1" }), next()),
    requireAdmin: (_req, _res, next) => next(),
    logger: silentLogger,
  });
  const refunded = await runRoute(adminRouter, { method: "POST", url: "/admin/prepayments/pp_paid/refund", body: {} });
  assert.equal(refunded.res.statusCode, 200);
  assert.deepEqual(refunded.res.body, { data: { ok: true, status: "REFUNDED", adminId: "admin_1" } });
  const refused = await runRoute(adminRouter, { method: "POST", url: "/admin/prepayments/pp_applied/refund", body: {} });
  assert.equal(refused.res.statusCode, 409);
  assert.match(refused.res.body.message, /Only a paid/);
  const missing = await runRoute(adminRouter, { method: "POST", url: "/admin/prepayments/missing/recheck", body: {} });
  assert.equal(missing.res.statusCode, 404);
  assert.equal(missing.res.body.message, "Prepayment not found.");

  const denied = createSalesPaymentsRouter({
    getService: async () => service,
    requireAuth: (_req, res) => res.status(401).json({ message: "Authentication required" }),
    logger: silentLogger,
  });
  const result = await runRoute(denied, { method: "GET", url: "/admin/prepayments", query: {} });
  assert.equal(result.res.statusCode, 401);
});
