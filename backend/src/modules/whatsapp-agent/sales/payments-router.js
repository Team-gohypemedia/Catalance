// HTTP routes of the WhatsApp 20% prepayment (sales flow, CONTRACTS.md "D"). F mounts `salesPaymentsRouter` lazily at
// /api/whatsapp-agent/sales/pay.
//
//   GET  /callback                       Razorpay redirect after paying → verify → small "go back to WhatsApp" page
//   POST /webhook                        Razorpay webhook (raw body, X-Razorpay-Signature); 404 when RAZORPAY_WEBHOOK_SECRET is unset;
//                                        refund.* events also go to the project refunds (projects/refunds/refund-service.js)
//   GET  /admin/prepayments?status=      admin list (status: one or comma separated)
//   POST /admin/prepayments/:id/refund   admin: refund in full through Razorpay → REFUNDED
//   POST /admin/prepayments/:id/recheck  admin: check the link with Razorpay now
//   GET  /company                        signed in: the invoice company details (legal name, GSTIN, address) from the
//                                        "company" setting, for the website invoice PDF; empty strings when not set
//
// backend/src/index.js mounts express.raw() for the webhook path before express.json(), so req.body is the raw Buffer.
// Importing this file loads no env/DB: the service and the auth middlewares are imported on first use.

import { Router } from "express";
import { ENV } from "./constants.js";
import { resolveBusinessNumber } from "../config.js";
import { isInstallmentLinkEvent } from "../../ai-pm/payments/link-reference.js"; // WS-D

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const PAGE_TEXT = Object.freeze({
  en: {
    paid: { title: "Payment received ✓", body: "Thank you! Go back to WhatsApp to choose your experts.", button: "Back to WhatsApp" },
    notPaid: { title: "Payment not completed", body: "The payment didn't go through. Go back to WhatsApp to try again or talk to us.", button: "Back to WhatsApp" },
  },
  hi: {
    paid: { title: "भुगतान मिल गया ✓", body: "धन्यवाद! एक्सपर्ट चुनने के लिए WhatsApp पर वापस जाइए।", button: "WhatsApp पर वापस जाएँ" },
    notPaid: { title: "भुगतान पूरा नहीं हुआ", body: "भुगतान नहीं हो पाया। दोबारा कोशिश करने के लिए WhatsApp पर वापस जाइए।", button: "WhatsApp पर वापस जाएँ" },
  },
  hinglish: {
    paid: { title: "Payment mil gaya ✓", body: "Shukriya! Experts chunne ke liye WhatsApp par wapas jaiye.", button: "WhatsApp par wapas jaiye" },
    notPaid: { title: "Payment complete nahi hua", body: "Payment nahi ho paya. Dobara try karne ke liye WhatsApp par wapas jaiye.", button: "WhatsApp par wapas jaiye" },
  },
});

/** Tiny mobile-friendly page (no scripts). */
export const renderCallbackPage = ({ paid, language = "en", businessNumber = "" } = {}) => {
  const lang = PAGE_TEXT[language] ? language : "en";
  const text = PAGE_TEXT[lang][paid ? "paid" : "notPaid"];
  const number = String(businessNumber || "").replace(/\D/g, "");
  const waLink = number ? `https://wa.me/${number}` : "https://wa.me/";
  return `<!DOCTYPE html>
<html lang="${lang === "hi" ? "hi" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(text.title)} · Catalance</title>
<style>
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f9fafb;color:#111827;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{max-width:420px;width:100%;margin:24px;padding:32px 24px;background:#fff;border-radius:16px;box-shadow:0 1px 3px rgba(0,0,0,.08);text-align:center}
.icon{width:64px;height:64px;margin:0 auto 16px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:32px;color:#fff;background:${paid ? "#16a34a" : "#dc2626"}}
h1{font-size:22px;margin:0 0 8px}
p{font-size:16px;line-height:1.5;color:#4b5563;margin:0 0 24px}
a.btn{display:inline-block;padding:14px 24px;border-radius:999px;background:#25d366;color:#fff;font-weight:600;text-decoration:none;font-size:16px}
.brand{margin-top:24px;font-size:13px;color:#9ca3af}
</style>
</head>
<body>
<main>
<div class="icon">${paid ? "&#10003;" : "!"}</div>
<h1>${escapeHtml(text.title)}</h1>
<p>${escapeHtml(text.body)}</p>
<a class="btn" href="${escapeHtml(waLink)}">${escapeHtml(text.button)}</a>
<div class="brand">Catalance</div>
</main>
</body>
</html>`;
};

const defaultGetService = async () => (await import("./payments.js")).getPrepaymentService();
// WS-F1: refund.* events of refunds made from the project page (projects/refunds), same webhook and secret.
const defaultProjectRefundWebhook = async (input) => (await import("../../projects/refunds/refund-service.js")).handleProjectRefundWebhook(input);
// WS-D: AI PM installment links (reference "pin_...") share this webhook URL and secret.
const defaultGetInstallmentService = async () => (await import("../../ai-pm/payments/real-service.js")).getRealInstallmentLinkService();
const defaultGetCompany = async () => (await import("./settings.js")).getSettingsStore().get("company");

const cleanField = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** Only what an invoice prints: never the bank or contact fields. */
export const publicCompany = (company) => ({
  legalName: cleanField(company?.legalName, 120),
  gstin: cleanField(company?.gstin, 20).toUpperCase(),
  address: cleanField(company?.address, 300),
});
const lazyRequireAuth = (req, res, next) =>
  import("../../../middlewares/require-auth.js").then((m) => m.requireAuth(req, res, next)).catch(next);
const lazyRequireAdmin = (req, res, next) =>
  import("../../../middleware/admin.middleware.js").then((m) => m.requireAdmin(req, res, next)).catch(next);

const REFUND_MESSAGES = Object.freeze({
  NOT_FOUND: "Prepayment not found.",
  not_refundable: "Only a paid (not yet applied) WhatsApp payment can be refunded here.",
  no_payment_id: "This prepayment has no Razorpay payment to refund.",
  razorpay_not_configured: "Razorpay is not configured on the server.",
  razorpay_error: "Razorpay could not refund this payment right now. Please try again.",
  in_progress: "A refund for this payment is already in progress.",
});

const resultMessage = (result) =>
  REFUND_MESSAGES[result?.status === "NOT_FOUND" ? "NOT_FOUND" : result?.reason] || (result?.reason ? `Not done: ${result.reason}` : "Not done.");

const sendError = (res, error) => {
  if (error?.name === "PrepaymentError") return res.status(400).json({ message: error.message, code: error.code });
  return res.status(500).json({ message: "Something went wrong" });
};

export const createSalesPaymentsRouter = ({
  getService = defaultGetService,
  getInstallmentService = defaultGetInstallmentService,
  getCompany = defaultGetCompany,
  requireAuth = lazyRequireAuth,
  requireAdmin = lazyRequireAdmin,
  businessNumber = () => resolveBusinessNumber(),
  webhookSecret = () => process.env[ENV.RAZORPAY_WEBHOOK_SECRET],
  projectRefundWebhook = defaultProjectRefundWebhook,
  logger = console,
} = {}) => {
  const router = Router();

  router.get("/callback", async (req, res) => {
    let result = null;
    try {
      result = await (await getService()).confirmFromCallback(req.query || {});
    } catch (error) {
      logger?.error?.("[sales/pay] callback failed:", error?.message || error);
    }
    const paid = Boolean(result?.ok) && ["PAID", "APPLIED"].includes(result?.status);
    res.set("Cache-Control", "no-store");
    res.status(200).type("html").send(renderCallbackPage({ paid, language: result?.lead?.language || "en", businessNumber: businessNumber() }));
  });

  router.post("/webhook", async (req, res) => {
    const secret = String((typeof webhookSecret === "function" ? webhookSecret() : webhookSecret) || "").trim();
    if (!secret) return res.status(404).json({ message: "Not found" });
    const rawBody = Buffer.isBuffer(req.body) ? req.body : typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    const signature = req.get?.("x-razorpay-signature") || req.headers?.["x-razorpay-signature"] || "";
    try {
      // Same signature check in both services; AI PM installment links are routed by their reference / notes.
      const target = isInstallmentLinkEvent(rawBody) ? await getInstallmentService() : await getService();
      const result = await target.handleWebhook({ rawBody, signature });
      if (result?.reason === "bad_signature" || result?.reason === "bad_json") return res.status(400).json({ ok: false });
      if (result?.reason === "disabled") return res.status(404).json({ message: "Not found" });
      if (!result?.ok) return res.status(500).json({ ok: false }); // Razorpay retries
      // WS-F1: the sales flow ignores refund.* events; project refunds check the signature again and handle them.
      // Only a failure while handling it asks Razorpay to retry: refunds not set up yet never fail the sales webhook.
      if (/^refund\./.test(String(result?.event || "")) && typeof projectRefundWebhook === "function") {
        let refundResult = null;
        try {
          refundResult = await projectRefundWebhook({ rawBody, signature });
        } catch (error) {
          logger?.error?.("[sales/pay] project refund webhook unavailable:", error?.message || error);
        }
        if (refundResult?.ok === false && refundResult.reason === "error") return res.status(500).json({ ok: false }); // Razorpay retries
      }
      return res.status(200).json({ ok: true });
    } catch (error) {
      logger?.error?.("[sales/pay] webhook failed:", error?.message || error);
      return res.status(500).json({ ok: false });
    }
  });

  router.get("/company", requireAuth, async (req, res) => {
    let company = null;
    try {
      company = await getCompany();
    } catch (error) {
      logger?.warn?.("[sales/pay] company details failed:", error?.message || error);
    }
    res.set("Cache-Control", "private, max-age=300");
    res.json({ data: publicCompany(company) });
  });

  router.get("/admin/prepayments", requireAuth, requireAdmin, async (req, res) => {
    try {
      const prepayments = await (await getService()).listPrepayments({ status: req.query?.status || null, limit: req.query?.limit });
      res.json({ data: { prepayments } });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/admin/prepayments/:id/refund", requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await (await getService()).approveRefund({
        prepaymentId: req.params.id,
        adminId: req.user?.id || req.user?.sub || null,
        reason: String(req.body?.reason || "admin").slice(0, 300),
      });
      if (result?.ok) return res.status(200).json({ data: result });
      return res.status(result?.status === "NOT_FOUND" ? 404 : 409).json({ message: resultMessage(result), data: result });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/admin/prepayments/:id/recheck", requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await (await getService()).recheck(req.params.id);
      if (result?.status === "NOT_FOUND") return res.status(404).json({ message: resultMessage(result), data: result });
      res.status(200).json({ data: result });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
};

export const salesPaymentsRouter = createSalesPaymentsRouter();
