// HTTP routes of the WhatsApp agent, mounted at /api/whatsapp-agent.
//   GET  /status          – is the agent enabled, which store/model is in use (no secrets)
//   POST /link/exchange   – { token } → { data: { user, accessToken, redirectTo } }
//   /demo/*            – public try-page demo (see demo-proxy.js)
//   POST /simulate        – dry-run a message (header x-agent-sim-key: WHATSAPP_AGENT_SIM_KEY)
//   /sales/admin/*        – sales flow admin API (sales/admin-router.js, loaded on first request)
//   /sales/pay/*          – sales flow 20% pay links: callback, webhook (sales/payments-router.js, lazy)
//   /brain/admin/*        – bot training: instructions, FAQs, notes, test chat, publish (brain/admin-router.js, lazy)

import crypto from "crypto";
import { Router } from "express";
import { verifyMagicLinkToken } from "./magic-link.js";
import { createDemoRouter } from "./demo-proxy.js";
import { isAgentEnabled, parseAllowlist, resolveAgentModel, resolveLlmApiKey, resolveSimulatorKey } from "./config.js";

export const whatsappAgentRouter = Router();

// Public catalance.in/try demo (sample data only, forwards to the catalance-demo tenant).
whatsappAgentRouter.use("/demo", createDemoRouter());

/**
 * Mounts a router that is imported on its first request (so nothing of the sales flow loads at boot).
 * A failed import answers 503 and is retried on the next request.
 */
export const lazyRouter = (load, label = "router") => {
  let loading = null;
  return (req, res, next) => {
    if (!loading) {
      loading = Promise.resolve()
        .then(load)
        .then((router) => {
          if (typeof router !== "function") throw new Error(`${label} not found`);
          return router;
        })
        .catch((error) => {
          loading = null;
          throw error;
        });
    }
    loading.then(
      (router) => router(req, res, next),
      (error) => {
        console.error(`[WhatsApp Agent] ${label} unavailable:`, error?.message || error);
        if (!res.headersSent) res.status(503).json({ message: "This service is not available right now." });
      }
    );
  };
};

whatsappAgentRouter.use("/sales/admin", lazyRouter(async () => (await import("./sales/admin-router.js")).salesAdminRouter, "sales admin"));
whatsappAgentRouter.use("/sales/pay", lazyRouter(async () => (await import("./sales/payments-router.js")).salesPaymentsRouter, "sales payments"));
whatsappAgentRouter.use("/brain/admin", lazyRouter(async () => (await import("./brain/admin-router.js")).brainAdminRouter, "bot training"));
// round 4 (B1): Bot Control → Sales flow (the order of the steps, on/off, their texts; Save/History/Restore).
whatsappAgentRouter.use("/sales-flow/admin", lazyRouter(async () => (await import("./sales-flow-router.js")).salesFlowAdminRouter, "sales flow"));

const salesStatus = async () => {
  try {
    return (await import("./sales/index.js")).salesFlowStatus();
  } catch {
    return { enabled: false, allowlistSize: 0, unavailable: true };
  }
};

/** "Who gets the new bot" from the published admin settings (null: nothing published, server settings apply). */
const adminRollout = async () => {
  try {
    const [{ getLiveBrain }, { resolveBotSettings }] = await Promise.all([import("./brain/store.js"), import("./brain/settings.js")]);
    const content = await getLiveBrain();
    if (!content) return null;
    const { mode, numbers } = resolveBotSettings(content.settings).rollout;
    return { mode, numbers: numbers.length };
  } catch {
    return null;
  }
};

const safeEqual = (a, b) => {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

whatsappAgentRouter.get("/status", async (_req, res) => {
  let storeKind = "unknown";
  try {
    const { getAgentSessionStore } = await import("./index.js");
    const store = await getAgentSessionStore();
    storeKind = typeof store.probe === "function" ? await store.probe() : store.kind;
  } catch {
    storeKind = "unavailable";
  }
  res.json({
    data: {
      enabled: isAgentEnabled(),
      allowlistSize: parseAllowlist(process.env.WHATSAPP_AI_AGENT_ALLOWLIST).length,
      llm: Boolean(resolveLlmApiKey()),
      model: resolveAgentModel(),
      store: storeKind,
      simulator: Boolean(resolveSimulatorKey()),
      // Admin → WhatsApp Bot Control → Settings; mode "server" (or null) means enabled/allowlistSize above decide.
      adminRollout: await adminRollout(),
      salesFlow: await salesStatus(),
    },
  });
});

/** Exchanges a WhatsApp magic link for a normal website session (same shape as the login endpoints). */
whatsappAgentRouter.post("/link/exchange", async (req, res, next) => {
  try {
    const platform = await import("./platform.js");
    let payload;
    try {
      payload = verifyMagicLinkToken(req.body?.token, { jwtSecret: platform.getJwtSecret() });
    } catch (error) {
      return res.status(401).json({ message: error.message, code: "INVALID_TOKEN" });
    }

    // Single use: the jti must be one we issued to this phone and not used yet. With the in-memory
    // store (no migration, other serverless instance) an unknown jti is accepted, a used one is not.
    const { getAgentSessionStore } = await import("./index.js");
    const store = await getAgentSessionStore();
    const session = payload.ph ? await store.load(payload.ph) : null;
    const issued = Array.isArray(session?.state?.magic) ? session.state.magic : [];
    const entry = issued.find((item) => item.jti === payload.jti);
    if (entry?.used || (store.persistent && !entry)) {
      return res.status(401).json({ message: "This link was already used. Ask for a new one on WhatsApp.", code: "INVALID_TOKEN" });
    }
    if (session && entry) {
      entry.used = true;
      await store.save(session);
    } else if (session && !store.persistent) {
      session.state.magic = [...issued, { jti: payload.jti, exp: payload.exp * 1000, used: true }].slice(-10);
      await store.save(session);
    }

    const user = await platform.getSessionUser(payload.sub);
    if (!user || String(user.status || "").toUpperCase() === "SUSPENDED") {
      return res.status(403).json({ message: "This account cannot sign in right now.", code: "ACCOUNT_UNAVAILABLE" });
    }
    // Same rule as the website login (resolveActiveUserRole): the requested role only if the
    // account holds it, otherwise the primary role.
    const roles = [user.role, ...(Array.isArray(user.roles) ? user.roles : [])].map((entry) => String(entry || "").toUpperCase());
    const requested = String(payload.role || "").toUpperCase();
    const activeRole = requested && roles.includes(requested) ? requested : user.role;
    const accessToken = platform.issueAccessToken(user, activeRole);
    return res.json({ data: { user: { ...user, role: activeRole }, accessToken, redirectTo: payload.redirectTo || "/" } });
  } catch (error) {
    return next(error);
  }
});

/** Dry-run simulator: runs the real agent but returns the messages instead of sending them. */
whatsappAgentRouter.post("/simulate", async (req, res, next) => {
  const key = resolveSimulatorKey();
  if (!key) return res.status(404).json({ message: "Simulator is disabled." });
  if (!safeEqual(req.headers["x-agent-sim-key"], key)) return res.status(401).json({ message: "Invalid simulator key." });
  try {
    const phone = String(req.body?.phone || "").replace(/\D/g, "");
    if (phone.length < 10) return res.status(400).json({ message: "phone (with country code) is required" });
    const { buildWhatsappAgent } = await import("./index.js");
    const { agent, sender, store } = await buildWhatsappAgent({ dryRun: true, useLlm: req.body?.useLlm !== false });
    const { runWithAiContext } = await import("../../lib/ai-usage-context.js");
    // Simulator calls are counted as tests in AI Usage.
    const result = await runWithAiContext({ isTest: true }, () =>
      agent.handleMessage({
        phone,
        text: req.body?.text || "",
        buttonId: req.body?.buttonId || null,
        senderName: req.body?.senderName || null,
      }),
    );
    const session = await store.load(phone);
    return res.json({
      data: {
        result,
        messages: sender.outbox,
        session: { mode: session.mode, step: session.step, userId: session.userId, lastProjectId: session.lastProjectId, draft: session.draft },
      },
    });
  } catch (error) {
    return next(error);
  }
});
