import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import http from "http";
import { env } from "./config/env.js";
import { apiRouter } from "./routes/index.js";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFoundHandler } from "./middlewares/not-found.js";
import { initSocket } from "./lib/socket.js";
import { startCronJobs } from "./services/cron.service.js";
import { requestContextMiddleware } from "./lib/request-context.js";
import { handleCampusRequest, isCampusRequest } from "./lib/campus-mount.js";

const app = express();

// Catalance Campus API at /campus/* (its own Express app, see lib/campus-mount.js). First, so the main
// app's body parsers and middleware never touch Campus requests (Campus checks raw webhook bodies).
app.use((req, res, next) => (isCampusRequest(req) ? handleCampusRequest(req, res) : next()));

// Middlewares
app.use(helmet({
  crossOriginResourcePolicy: false,
}));

app.use(cors({
  origin: true,
  credentials: true,
  // Lets the PM portal read the CSV file name and the cut-off flag on report downloads.
  exposedHeaders: ["Content-Disposition", "X-Export-Truncated"]
}));

app.use(morgan("dev"));
app.use(requestContextMiddleware);
// WhatsApp sales flow: the Razorpay webhook signature needs the raw body (express.json then skips it: req._body is set).
app.use("/api/whatsapp-agent/sales/pay/webhook", express.raw({ type: "*/*", limit: "1mb" }));
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Routes
app.use("/api", apiRouter);

// Error handlers
app.use(notFoundHandler);
app.use(errorHandler);

const server = http.createServer(app);

// Sockets
initSocket(server);

const PORT = env.PORT || 5000;

if (process.env.NODE_ENV !== "test") {
  server.listen(PORT, () => {
    console.log(`API server ready on http://localhost:${PORT}`);
  });
  startCronJobs();
  if (process.env.AI_PM_ENABLED === "true") import("./modules/ai-pm/scheduler.js").then((m) => m.startAiPmScheduler()).catch((error) => console.error("[AI PM] scheduler not started:", error?.message || error));
  if (process.env.WHATSAPP_SALES_FLOW_ENABLED === "true") import("./modules/whatsapp-agent/sales/index.js").then((m) => m.startSalesScheduler?.()).catch((error) => console.error("[WhatsApp sales] scheduler not started:", error?.message || error));
}

export default app;
