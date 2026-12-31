import { Router } from "express";
import {
  chatWithAI,
  getServiceInfo,
  getServiceTools,
  getAllServices,
  generateProposalMarkdown,
  generateProjectSopJson,
  completeProposalEditorChat,
} from "../services/ai.service.js";
import { createProposalEditorChatHandler } from "../modules/ai-usage/proposal-editor-chat.js";
import { runWithAiContext } from "../lib/ai-usage-context.js";
import { optionalAuth } from "../middlewares/optional-auth.js";
import { requireAuth } from "../middlewares/require-auth.js";
import { requireStaffAccess } from "../controllers/user.controller.js";

export const aiRouter = Router();
aiRouter.use(optionalAuth);

// /chat, /proposal and /sop call the paid AI model, so they need a signed-in user; /sop is a staff
// tool (the Project Manager's SOP editor). The /services routes only read the catalog and stay open.
aiRouter.post("/chat", requireAuth, async (req, res) => {
  try {
    const {
      message,
      conversationHistory = [],
      serviceName
    } = req.body || {};

    if (!message) {
      res.status(400).json({ error: "Message is required" });
      return;
    }

    console.log("\n================================================================================");
    console.log("🤖 [AI REQUEST SENT TO AI MODEL]");
    console.log("--------------------------------------------------------------------------------");
    console.log(`📌 Task / Service : ${serviceName || "default"}`);
    console.log(`💬 Payload Length : ${message.length} chars`);
    console.log(`📄 Sent Content   :\n${message.slice(0, 1500)}${message.length > 1500 ? "\n...[truncated for terminal preview]" : ""}`);
    console.log("================================================================================");

    const result = await chatWithAI(
      [{ role: "user", content: message }],
      conversationHistory,
      serviceName
    );

    console.log("================================================================================");
    console.log("✨ [AI GENERATION COMPLETED]");
    console.log("--------------------------------------------------------------------------------");
    console.log(`🤖 AI Model Used   : ${result?.meta?.model || "google/gemini-2.5-flash (OpenRouter)"}`);
    console.log(`⏱️ Duration        : ${result?.meta?.durationMs || "N/A"} ms`);
    console.log(`💡 Generated Points :\n${result?.message || "(No content generated)"}`);
    console.log("================================================================================\n");

    res.json(result);
  } catch (error) {
    console.error("❌ AI Chat Error:", error);
    const statusCode = Number.isInteger(error?.statusCode)
      ? error.statusCode
      : 500;
    const payload = {
      success: false,
      error: "Failed to process AI request",
      message: error.message
    };
    if (error?.details) {
      payload.details = error.details;
    }
    res.status(statusCode).json(payload);
  }
});

// "Edit with AI" on a proposal: the model key stays on the server and the call is counted in AI Usage.
aiRouter.post("/proposal-editor-chat", requireAuth, createProposalEditorChatHandler({ complete: completeProposalEditorChat }));

aiRouter.post("/proposal", requireAuth, async (req, res) => {
  try {
    const { proposalContext = {}, chatHistory = [], serviceName } = req.body || {};
    const hasContext =
      proposalContext && typeof proposalContext === "object" && Object.keys(proposalContext).length > 0;
    const hasHistory = Array.isArray(chatHistory) && chatHistory.length > 0;

    if (!hasContext && !hasHistory) {
      res.status(400).json({ error: "proposalContext or chatHistory is required" });
      return;
    }

    const proposal = await generateProposalMarkdown(
      proposalContext,
      chatHistory,
      serviceName
    );

    res.json({ success: true, proposal });
  } catch (error) {
    console.error("AI Proposal Error:", error);
    const statusCode = Number.isInteger(error?.statusCode)
      ? error.statusCode
      : 500;
    const payload = {
      success: false,
      error: "Failed to generate proposal",
      message: error.message
    };
    if (error?.details) {
      payload.details = error.details;
    }
    res.status(statusCode).json(payload);
  }
});

aiRouter.post("/sop", requireAuth, requireStaffAccess, async (req, res) => {
  try {
    const { projectContext = {}, currentSop = null, instructions = "" } = req.body || {};
    const sop = await runWithAiContext({ projectId: projectContext?.projectId || projectContext?.id }, () =>
      generateProjectSopJson(projectContext, currentSop, instructions),
    );
    res.json({ success: true, sop });
  } catch (error) {
    console.error("AI SOP Error:", error);
    const statusCode = Number.isInteger(error?.statusCode)
      ? error.statusCode
      : 500;
    res.status(statusCode).json({
      success: false,
      error: "Failed to generate/edit SOP",
      message: error.message
    });
  }
});

aiRouter.get("/services", async (req, res) => {
  try {
    const includeInactive = ["1", "true", "yes", "on"].includes(
      String(req?.query?.includeInactive || "").trim().toLowerCase()
    );
    const services = await getAllServices({ includeInactive });
    res.json({ success: true, services });
  } catch (error) {
    console.error("AI Services Error:", error);
    res.status(500).json({ error: "Failed to fetch services" });
  }
});

aiRouter.get("/services/:serviceId/tools", async (req, res) => {
  try {
    const tools = await getServiceTools(req.params.serviceId);
    res.json({ success: true, data: tools });
  } catch (error) {
    console.error("AI Service Tools Error:", error);
    res.status(500).json({ error: "Failed to fetch service tools" });
  }
});

aiRouter.get("/services/:serviceId", async (req, res) => {
  try {
    const service = await getServiceInfo(req.params.serviceId);
    if (!service) {
      res.status(404).json({ error: "Service not found" });
      return;
    }
    res.json({ success: true, service });
  } catch (error) {
    console.error("AI Service Error:", error);
    res.status(500).json({ error: "Failed to fetch service" });
  }
});
