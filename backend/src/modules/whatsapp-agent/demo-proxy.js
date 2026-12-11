// Public demo for catalance.in/try — forwards to the "catalance-demo" tenant of the AI WhatsApp
// Concierge (Assured Rewards backend). The demo uses fictional sample freelancers and never touches the
// Catalance database, so it is safe to expose publicly. The tenant key is fixed server-side.
//
//   GET  /demo/tenant   → tenant branding, starter prompts
//   POST /demo/message  → { sessionId, text?, interactive?: { id, title } } → { replies: [...] }
//   POST /demo/reset    → { sessionId }
//
// Env: CATALANCE_DEMO_API_BASE (default https://assuredrewards.in/api/ai-assistant/public)
//      CATALANCE_DEMO_TENANT   (default catalance-demo)

import { Router } from "express";

const DEFAULT_BASE = "https://assuredrewards.in/api/ai-assistant/public";
const SESSION_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const TIMEOUT_MS = 30000;

export const demoBase = () =>
  String(process.env.CATALANCE_DEMO_API_BASE || DEFAULT_BASE).trim().replace(/\/+$/, "");
export const demoTenant = () =>
  String(process.env.CATALANCE_DEMO_TENANT || "catalance-demo").trim().toLowerCase();

const callUpstream = async (path, { method = "GET", body, fetchImpl = fetch } = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${demoBase()}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    return { status: response.status, ok: response.ok, payload };
  } catch (error) {
    return {
      status: 502,
      ok: false,
      payload: { message: error?.name === "AbortError" ? "The demo took too long to reply. Please try again." : "The demo is unavailable right now." },
    };
  } finally {
    clearTimeout(timer);
  }
};

/** Keeps only the fields the try page renders (no traces, lead data or engine internals). */
export const toDemoReply = (message) => ({
  id: message?.id || null,
  type: message?.type || "text",
  text: typeof message?.text === "string" ? message.text : "",
  payload: message?.payload ?? null,
  createdAt: message?.createdAt || null,
});

const cleanInteractive = (value) => {
  if (!value || typeof value !== "object") return null;
  const id = String(value.id ?? "").trim().slice(0, 256);
  const title = String(value.title ?? "").trim().slice(0, 100);
  return id || title ? { id: id || title, title: title || id } : null;
};

export const createDemoRouter = ({ fetchImpl = fetch } = {}) => {
  const router = Router();

  router.get("/tenant", async (_req, res) => {
    const { ok, status, payload } = await callUpstream("/tenants", { fetchImpl });
    if (!ok) return res.status(status >= 400 ? status : 502).json({ message: payload?.message || "The demo is unavailable right now." });
    const tenant = (payload?.tenants || []).find((item) => item?.key === demoTenant());
    if (!tenant) return res.status(503).json({ message: "The Catalance demo is not available yet." });
    return res.json({ data: { tenant, simulatorEnabled: payload?.simulator?.enabled !== false } });
  });

  router.post("/message", async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = String(body.sessionId || "");
    if (!SESSION_RE.test(sessionId)) return res.status(400).json({ message: "Invalid session." });
    const interactive = cleanInteractive(body.interactive);
    const text = typeof body.text === "string" ? body.text.trim().slice(0, 1000) : "";
    if (!text && !interactive) return res.status(400).json({ message: "Type a message first." });

    const { ok, status, payload } = await callUpstream("/simulator/message", {
      method: "POST",
      fetchImpl,
      body: { tenantKey: demoTenant(), sessionId, text: text || interactive.title, interactive },
    });
    if (!ok) return res.status(status >= 400 ? status : 502).json({ message: payload?.error?.message || payload?.message || "The demo could not reply. Please try again." });
    return res.json({ data: { replies: (payload?.replies || []).map(toDemoReply) } });
  });

  router.post("/reset", async (req, res) => {
    const sessionId = String(req.body?.sessionId || "");
    if (!SESSION_RE.test(sessionId)) return res.status(400).json({ message: "Invalid session." });
    const { ok, status, payload } = await callUpstream("/simulator/reset", {
      method: "POST",
      fetchImpl,
      body: { tenantKey: demoTenant(), sessionId },
    });
    if (!ok) return res.status(status >= 400 ? status : 502).json({ message: payload?.message || "Could not reset the demo." });
    return res.json({ data: { ok: true } });
  });

  return router;
};
