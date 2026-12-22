// Public demo for catalance.in/try (sample freelancers only; never touches the Catalance database).
//
// Default ("native"): the demo engine in ./demo runs inside this backend, with AI chat through the
// module's OpenRouter client and a deterministic guided fallback. It is stateless: the browser keeps
// the conversation `state` and sends it back with every message (works on Vercel serverless).
// CATALANCE_DEMO_MODE=proxy keeps the old behaviour: forward to the "catalance-demo" tenant of the
// AI WhatsApp Concierge (Assured Rewards backend) at CATALANCE_DEMO_API_BASE.
//
//   GET  /demo/tenant   → { data: { tenant, simulatorEnabled } }
//   POST /demo/message  → { sessionId, text?, interactive?: { id, title }, state? } → { data: { replies, state } }
//   POST /demo/reset    → { sessionId } → { data: { ok: true } }

import { Router } from "express";
import { createDemoEngine } from "./demo/engine.js";
import { toPlainWords } from "./plain-words.js";

const DEFAULT_BASE = "https://assuredrewards.in/api/ai-assistant/public";
const SESSION_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const TIMEOUT_MS = 30000;

export const demoBase = () =>
  String(process.env.CATALANCE_DEMO_API_BASE || DEFAULT_BASE).trim().replace(/\/+$/, "");
export const demoMode = () => (String(process.env.CATALANCE_DEMO_MODE || "").trim().toLowerCase() === "proxy" ? "proxy" : "native");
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


export const NATIVE_TENANT = Object.freeze({
  key: "catalance-demo",
  name: "Catalance",
  shortName: "Catalance",
  assistantName: "Cata",
  tagline: "AI hiring assistant on WhatsApp",
  vertical: "freelance",
  isDemo: true,
  demoLabel: "Demo · sample experts",
  brand: { primary: "#008069", primaryDark: "#005c4b", accent: "#facc15", avatarInitials: "CA" },
  starterPrompts: [
    "I need a website for my restaurant",
    "Build an AI chatbot for my clinic",
    "How do payments work?",
  ],
});

/** Lenient in-memory per-IP limit (per serverless instance): 60 messages / 10 minutes. */
export const createRateLimiter = ({ limit = 60, windowMs = 10 * 60 * 1000, now = () => Date.now() } = {}) => {
  const hits = new Map();
  return (key) => {
    const t = now();
    const entry = hits.get(key);
    if (!entry || t >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: t + windowMs });
      if (hits.size > 5000) for (const [k, v] of hits) if (t >= v.resetAt) hits.delete(k);
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
};

const clientIp = (req) =>
  String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim() || req.ip || req.socket?.remoteAddress || "unknown";

export const createDemoRouter = ({ fetchImpl = fetch, engine = null, mode = null, rateLimit = createRateLimiter() } = {}) => {
  const router = Router();
  let nativeEngine = engine;
  const getEngine = () => {
    if (!nativeEngine) nativeEngine = createDemoEngine();
    return nativeEngine;
  };
  const isNative = () => (mode || demoMode()) === "native";

  router.get("/tenant", async (req, res, next) => {
    if (!isNative()) return next();
    return res.json({ data: { tenant: NATIVE_TENANT, simulatorEnabled: true } });
  });

  router.post("/message", async (req, res, next) => {
    if (!isNative()) return next();
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = String(body.sessionId || "");
    if (!SESSION_RE.test(sessionId)) return res.status(400).json({ message: "Invalid session." });
    if (!rateLimit(clientIp(req))) {
      return res.status(429).json({ message: "You are sending messages too quickly. Please wait a few minutes and try again." });
    }
    const interactive = cleanInteractive(body.interactive);
    const text = typeof body.text === "string" ? body.text.trim().slice(0, 1000) : "";
    if (!text && !interactive) return res.status(400).json({ message: "Type a message first." });
    try {
      const result = await getEngine().runTurn({ text, interactive, state: body.state });
      return res.json({ data: { replies: toPlainWords(result.replies), state: result.state } });
    } catch (error) {
      console.error("[Try demo] turn failed:", error);
      return res.status(500).json({ message: "The assistant could not reply. Please try again." });
    }
  });

  router.post("/reset", async (req, res, next) => {
    if (!isNative()) return next();
    return res.json({ data: { ok: true } });
  });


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
    return res.json({ data: { replies: toPlainWords((payload?.replies || []).map(toDemoReply)) } });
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
