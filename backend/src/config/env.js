import { config } from "dotenv";
import { existsSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendRoot = resolve(__dirname, "../../");
const workspaceRoot = resolve(__dirname, "../../../");
const envFileName = process.env.NODE_ENV === "test" ? ".env.test" : ".env";
const envPaths = [resolve(backendRoot, envFileName), resolve(workspaceRoot, envFileName)]
  .filter((filePath, index, allPaths) => allPaths.indexOf(filePath) === index);

let loadedAnyEnvFile = false;
for (const envPath of envPaths) {
  if (!existsSync(envPath)) {
    continue;
  }

  console.log("Loading .env from:", envPath);
  config({ path: envPath, override: true });
  loadedAnyEnvFile = true;
}

if (!loadedAnyEnvFile) {
  console.log("Loading default .env");
  config();
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_DATABASE_URL: z.string().optional(),
  CORS_ORIGIN: z.string().optional(),
  LOCAL_CORS_ORIGIN: z.string().optional(),
  VERCEL_CORS_ORIGIN: z.string().optional(),
  SOCKET_IO_PATH: z.string().default("/socket.io"),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional().default(465),
  SMTP_SECURE: z.preprocess((v) => v === "true" || v === true, z.boolean()).optional().default(true),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM_EMAIL: z.string().optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  PASSWORD_PEPPER: z.string().min(16, "PASSWORD_PEPPER must be at least 16 characters"),
  PASSWORD_SALT_ROUNDS: z.coerce
    .number()
    .int()
    .min(8, "Use at least 8 bcrypt salt rounds")
    .max(15, "Avoid extremely high salt rounds in this starter")
    .default(12),
  OPENAI_API_KEY: z.string().optional(),
  STITCH_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().default("openai/gpt-5.1"),
  OPENROUTER_MODEL_FALLBACK: z.string().default("meta-llama/llama-3.2-3b-instruct:free"),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GITHUB_CALLBACK_URL: z.string().optional(),
  FRONTEND_URL: z.string().optional(),
  ENGAGEMENT_MVP_ENABLED: z.string().default("true"),
  ADMIN_QUESTION_APPROVAL_ENABLED: z.string().default("true"),
  RAZORPAY_API_KEY: z.string().optional(),
  RAZORPAY_API_SECRET: z.string().optional(),
  WHATSAPP_GRAPH_VERSION: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_WABA_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_OTP_TEMPLATE_NAME: z.string().optional(),
  WHATSAPP_NOTIFICATION_TEMPLATE_NAME: z.string().default("catalance_notification_v2"),
  WHATSAPP_OTP_TEMPLATE_LANGUAGE: z.string().default("en"),
  WHATSAPP_OTP_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  // Meta Conversions API (optional; tracking is a no-op when unset)
  META_PIXEL_ID: z.string().optional(),
  META_CAPI_ACCESS_TOKEN: z.string().optional(),
  META_TEST_EVENT_CODE: z.string().optional(),
  META_GRAPH_VERSION: z.string().optional()
});

let env;
let envInitError = null;
try {
  env = envSchema.parse(process.env);
} catch (error) {
  if (error instanceof z.ZodError) {
    console.error("Invalid or missing environment variables:", error.flatten().fieldErrors);

    if (!process.env.JWT_SECRET) {
      console.error(
        "Environment variable JWT_SECRET is missing. Set it in your hosting provider's settings (e.g. Vercel ? Project ? Settings ? Environment Variables)."
      );
    }

    if (!process.env.PASSWORD_PEPPER) {
      console.error(
        "Environment variable PASSWORD_PEPPER is missing. Set it in your hosting provider's settings (e.g. Vercel ? Project ? Settings ? Environment Variables)."
      );
    }
  }

  // Don't throw here to avoid crashing serverless function at import time.
  // Export the parsing error so the application can return a friendly 500 response
  // for incoming requests while keeping the process alive for diagnostics.
  const fallbackEnv = {
    NODE_ENV: process.env.NODE_ENV || "development",
    PORT: Number(process.env.PORT) || 5000,
    DATABASE_URL: process.env.DATABASE_URL || "",
    DIRECT_DATABASE_URL: process.env.DIRECT_DATABASE_URL,
    CORS_ORIGIN: process.env.CORS_ORIGIN || "*",
    LOCAL_CORS_ORIGIN: process.env.LOCAL_CORS_ORIGIN,
    VERCEL_CORS_ORIGIN: process.env.VERCEL_CORS_ORIGIN,
    SOCKET_IO_PATH: process.env.SOCKET_IO_PATH || "/socket.io",
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    SMTP_HOST: process.env.SMTP_HOST || "smtp.hostinger.com",
    SMTP_PORT: Number(process.env.SMTP_PORT) || 465,
    SMTP_SECURE: process.env.SMTP_SECURE !== "false",
    SMTP_USER: process.env.SMTP_USER || "info@catalance.in",
    // round 6 (R3): no password in the code; set SMTP_PASS in the server .env only
    SMTP_PASS: process.env.SMTP_PASS || "",
    SMTP_FROM_EMAIL: process.env.SMTP_FROM_EMAIL || "Catalance <info@catalance.in>",
    JWT_SECRET: process.env.JWT_SECRET || "",
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "7d",
    PASSWORD_PEPPER: process.env.PASSWORD_PEPPER || "",
    PASSWORD_SALT_ROUNDS: Number(process.env.PASSWORD_SALT_ROUNDS) || 12,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    STITCH_API_KEY: process.env.STITCH_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || "openai/gpt-5.1",
    OPENROUTER_MODEL_FALLBACK: process.env.OPENROUTER_MODEL_FALLBACK || "meta-llama/llama-3.2-3b-instruct:free",
    GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,
    GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL,
    ENGAGEMENT_MVP_ENABLED: process.env.ENGAGEMENT_MVP_ENABLED || "true",
    ADMIN_QUESTION_APPROVAL_ENABLED: process.env.ADMIN_QUESTION_APPROVAL_ENABLED || "true",
    FRONTEND_URL: process.env.FRONTEND_URL,
    RAZORPAY_API_KEY: process.env.RAZORPAY_API_KEY,
    RAZORPAY_API_SECRET: process.env.RAZORPAY_API_SECRET,
    WHATSAPP_GRAPH_VERSION: process.env.WHATSAPP_GRAPH_VERSION,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_WABA_ID: process.env.WHATSAPP_WABA_ID,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    WHATSAPP_OTP_TEMPLATE_NAME: process.env.WHATSAPP_OTP_TEMPLATE_NAME,
    WHATSAPP_OTP_TEMPLATE_LANGUAGE: process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE || "en",
    WHATSAPP_OTP_TTL_MINUTES: Number(process.env.WHATSAPP_OTP_TTL_MINUTES) || 15,
    META_PIXEL_ID: process.env.META_PIXEL_ID,
    META_CAPI_ACCESS_TOKEN: process.env.META_CAPI_ACCESS_TOKEN,
    META_TEST_EVENT_CODE: process.env.META_TEST_EVENT_CODE,
    META_GRAPH_VERSION: process.env.META_GRAPH_VERSION
  };

  env = fallbackEnv;
  // attach the original parse error for runtime checks
  envInitError = error;
}

export { env, envInitError };
export const isProduction = env.NODE_ENV === "production";
