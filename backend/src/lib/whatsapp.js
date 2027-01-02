import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import { prisma } from "./prisma.js";
import { toClientText } from "../modules/whatsapp-agent/plain-words.js";
import { DEFAULT_GRAPH_VERSION, fetchApprovedTemplates, notificationLinkRoute, templateComponents } from "../modules/whatsapp-agent/sales/wa-templates.js";

const WHATSAPP_PROVIDER = "whatsapp";


const maskPhone = (value = "") => {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? `***${digits.slice(-4)}` : "unknown";
};

// Digits of a phone number, with a bare 10-digit Indian mobile (starts 6-9) given its 91 prefix.
// Any other format is returned as its digits, unchanged. Used for the numbers saved in
// whatsapp_messages and for grouping them; the number sent to Meta is not changed by this.
export const normalizeIndianPhone = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : digits;
};

const getWhatsAppConfig = () => {
  const graphVersion = String(env.WHATSAPP_GRAPH_VERSION || "").trim().replace(/^\/+|\/+$/g, "");
  const phoneNumberId = String(env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const accessToken = String(env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const templateName = String(env.WHATSAPP_OTP_TEMPLATE_NAME || "").trim();
  const templateLanguage = String(env.WHATSAPP_OTP_TEMPLATE_LANGUAGE || "en").trim();

  return {
    graphVersion,
    phoneNumberId,
    accessToken,
    templateName,
    templateLanguage,
    isConfigured: Boolean(
      graphVersion &&
        phoneNumberId &&
        accessToken &&
        templateName &&
        templateLanguage
    )
  };
};

const getTemplateLanguageCandidates = (templateLanguage) => {
  const primaryLanguage = String(templateLanguage || "").trim();
  const candidates = [primaryLanguage];

  if (primaryLanguage === "en_US") {
    candidates.push("en");
  } else if (primaryLanguage === "en") {
    candidates.push("en_US");
  }

  return [...new Set(candidates.filter(Boolean))];
};

const buildMissingConfigError = () =>
  new AppError(
    "WhatsApp OTP delivery is not configured.",
    500,
    {
      provider: WHATSAPP_PROVIDER,
      reason: "missing_config"
    }
  );

// The approved auth template expects only the OTP in the body. Expiry is
// handled by our app state, not a second WhatsApp template variable.
const buildBodyComponent = (otpCode) => ({
  type: "body",
  parameters: [
    {
      type: "text",
      text: otpCode
    }
  ]
});

const buildUrlButtonComponent = (otpCode) => ({
  type: "button",
  sub_type: "url",
  index: "0",
  parameters: [
    {
      type: "text",
      text: otpCode
    }
  ]
});

const getOtpTemplateComponents = ({ otpCode, mode }) => {
  if (mode === "url_button_only") {
    return [buildUrlButtonComponent(otpCode)];
  }

  return [buildBodyComponent(otpCode), buildUrlButtonComponent(otpCode)];
};

const shouldTryNextPayloadMode = ({ providerError, nextMode }) => {
  if (providerError?.code !== 132000) {
    return false;
  }

  return Boolean(nextMode);
};

const buildOtpTemplatePayload = ({
  to,
  otpCode,
  expiresInMinutes,
  templateName,
  templateLanguage,
  mode
}) => {
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: templateName,
      language: {
        code: templateLanguage
      },
      components: getOtpTemplateComponents({
        otpCode,
        mode
      })
    }
  };

  if (env.NODE_ENV !== "production") {
    console.log("[WhatsApp OTP] Payload:", JSON.stringify(payload, null, 2));
  }

  return payload;
};

const parseWhatsAppError = (payload) => {
  const error = payload?.error;

  if (!error) {
    return {
      code: null,
      message: "Unknown WhatsApp Cloud API error"
    };
  }

  return {
    code: error.code ?? null,
    subcode: error.error_subcode ?? null,
    type: error.type ?? null,
    fbtraceId: error.fbtrace_id ?? null,
    details: error.error_data?.details || null,
    message: error.error_user_msg || error.message || "WhatsApp Cloud API error"
  };
};

export const sendWhatsappOtp = async ({
  to,
  otpCode,
  expiresInMinutes = env.WHATSAPP_OTP_TTL_MINUTES
}) => {
  const config = getWhatsAppConfig();

  if (!config.isConfigured) {
    if (env.NODE_ENV === "production") {
      throw buildMissingConfigError();
    }

    console.warn("[WhatsApp OTP] Missing WhatsApp Cloud API configuration.");
    console.log(`[DEV] WhatsApp OTP for ${maskPhone(to)}: ${otpCode}`);
    return { delivered: false, reason: "missing_config" };
  }

  if (typeof fetch !== "function") {
    throw new AppError(
      "This Node.js runtime does not provide fetch for WhatsApp OTP delivery.",
      500,
      {
        provider: WHATSAPP_PROVIDER,
        reason: "missing_fetch"
      }
    );
  }

  const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
  const templateLanguageCandidates = getTemplateLanguageCandidates(config.templateLanguage);
  const payloadModes = ["body_and_url_button", "url_button_only"];
  let lastFailure = null;

  for (let index = 0; index < templateLanguageCandidates.length; index += 1) {
    const templateLanguage = templateLanguageCandidates[index];
    for (let modeIndex = 0; modeIndex < payloadModes.length; modeIndex += 1) {
      const payloadMode = payloadModes[modeIndex];
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(
          buildOtpTemplatePayload({
            to,
            otpCode,
            expiresInMinutes,
            templateName: config.templateName,
            templateLanguage,
            mode: payloadMode
          })
        )
      });
      const payload = await response.json().catch(() => null);

      if (response.ok) {
        const messageId = payload?.messages?.[0]?.id || null;
        const cleanPhone = String(to || "").replace(/\D/g, "");

        if (cleanPhone) {
          await prisma.whatsAppMessage.create({
            data: {
              fromPhone: String(env.WHATSAPP_BUSINESS_NUMBER || "918882855425").replace(/\D/g, ""),
              toPhone: normalizeIndianPhone(cleanPhone),
              wamid: messageId,
              messageType: "otp",
              body: `[Authentication OTP] Verification passcode sent to user`,
              direction: "OUTBOUND",
              status: "DELIVERED",
              // round 8 (P3): the template name, so WhatsApp Analytics can count the spend per template
              rawPayload: { ...(payload || {}), template: config.templateName }
            }
          }).catch((dbErr) => console.error("[WhatsApp OTP] DB Save Error:", dbErr));
        }

        console.log(
          `[WhatsApp OTP] Accepted for ${maskPhone(to)} with template ${config.templateName}/${templateLanguage} using ${payloadMode}. ID: ${messageId || "n/a"}`
        );
        return {
          delivered: true,
          id: messageId,
          waId: payload?.contacts?.[0]?.wa_id || null
        };
      }


      const providerError = parseWhatsAppError(payload);
      lastFailure = {
        providerError,
        responseStatus: response.status,
        payload,
        templateLanguage,
        payloadMode
      };

      if (providerError.code === 132001 && index < templateLanguageCandidates.length - 1) {
        console.warn(
          `[WhatsApp OTP] Template ${config.templateName}/${templateLanguage} was not found. Trying alternate English locale.`
        );
        break;
      }

      const nextMode = payloadModes[modeIndex + 1];
      if (nextMode && shouldTryNextPayloadMode({ providerError, nextMode })) {
        console.warn(
          `[WhatsApp OTP] Template parameter mismatch with ${payloadMode}. Trying ${nextMode}.`
        );
        continue;
      }

      break;
    }

    if (lastFailure?.providerError?.code === 132001 && index < templateLanguageCandidates.length - 1) {
      continue;
    }

    break;
  }

  console.error("[WhatsApp OTP] Meta API error:", JSON.stringify(lastFailure?.payload, null, 2));
  const providerError = lastFailure?.providerError || {};
  throw new AppError(
    providerError.message || "Unable to send WhatsApp verification code.",
    Number(lastFailure?.responseStatus) >= 500 ? 502 : 400,
    {
      provider: WHATSAPP_PROVIDER,
      status: lastFailure?.responseStatus,
      templateName: config.templateName,
      templateLanguage: lastFailure?.templateLanguage,
      payloadMode: lastFailure?.payloadMode,
      ...providerError
    }
  );
};

/**
 * The approved message templates of the WhatsApp Business Account (WHATSAPP_WABA_ID), for Admin →
 * Sales Bot → Templates. Never throws: { ok: true, templates } or { ok: false, reason, error } where
 * error is a plain sentence (no id, no token, no permission, Meta down).
 */
export const listApprovedTemplates = async ({ fetchImpl = globalThis.fetch, maxPages = 10 } = {}) =>
  fetchApprovedTemplates({
    wabaId: env.WHATSAPP_WABA_ID,
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    graphVersion: String(env.WHATSAPP_GRAPH_VERSION || "").trim() || DEFAULT_GRAPH_VERSION,
    fetchImpl,
    maxPages
  });

// Meta's approved templates, read at most every 10 minutes (and never waited on for more than 5 s), so a
// notification can tell when its template's link button is broken in Meta (sales/wa-templates.js
// notificationLinkRoute). If the list can't be read, links go on the button as before.
const TEMPLATE_LIST_TTL_MS = 10 * 60 * 1000;
const TEMPLATE_LIST_WAIT_MS = 5000;
let templateListCache = { at: 0, promise: null };
const warnedLinkProblems = new Map();
const cachedApprovedTemplates = () => {
  if (!templateListCache.promise || Date.now() - templateListCache.at > TEMPLATE_LIST_TTL_MS) {
    const load = listApprovedTemplates({ maxPages: 3 })
      .then((result) => (result?.ok ? result.templates : null))
      .catch(() => null);
    const wait = new Promise((resolve) => setTimeout(() => resolve(null), TEMPLATE_LIST_WAIT_MS).unref?.());
    templateListCache = { at: Date.now(), promise: Promise.race([load, wait]) };
  }
  return templateListCache.promise;
};
const notificationRouteFor = async (templateName) => {
  try {
    const route = notificationLinkRoute({
      templates: await cachedApprovedTemplates(),
      templateName,
      textTemplateName: String(process.env.WHATSAPP_NOTIFICATION_TEXT_TEMPLATE_NAME || "").trim() || "catalance_notification"
    });
    if (route.problem && Date.now() - (warnedLinkProblems.get(templateName) || 0) > TEMPLATE_LIST_TTL_MS) {
      warnedLinkProblems.set(templateName, Date.now());
      console.warn(
        `[WhatsApp Notification] Template ${templateName} has a broken link button in Meta (${route.problem.url}). ` +
          (route.mode === "text" ? `Links go in the message text via ${route.templateName} until it is fixed.` : "No template without a link button to use instead: fix it in WhatsApp Manager.")
      );
    }
    return route;
  } catch {
    return { mode: "button" };
  }
};

/**
 * templateLanguage + templateShape (sales/wa-templates.js pickedTemplate): an admin-picked template, sent
 * in its own language with as many values as it has. If Meta refuses it, the message goes out once more
 * with fallbackTemplateName (or the default template), the way it went before a template was picked.
 */
export const sendWhatsappNotification = async ({
  to,
  userName = "User",
  title = "Notification",
  message = "You have a new update.",
  link = null,
  overrideTemplateName = null,
  templateLanguage = null,
  templateShape = null,
  fallbackTemplateName = null
}) => {
  const config = getWhatsAppConfig();

  if (!config.isConfigured) {
    console.warn("[WhatsApp Notification] Missing WhatsApp Cloud API configuration.");
    return { delivered: false, reason: "missing_config" };
  }

  const cleanPhone = String(to || "").replace(/\D/g, "");
  if (!cleanPhone) {
    return { delivered: false, reason: "invalid_phone" };
  }

  // Extract clean first name
  const cleanFirstName = String(userName || "User")
    .replace(/\d+/g, "")
    .trim()
    .split(" ")[0] || "User";

  // Template texts skip the chat sender's clean-up, so they get it here: no dashes, no emojis.
  const plain = (value, fallback) => {
    const text = toClientText(String(value || fallback)).trim();
    return text || fallback;
  };

  // An admin-picked template whose link button is broken in Meta would send people to a 404: send the
  // default way instead (which puts the link in the text when that button is broken too).
  if (overrideTemplateName && templateShape && typeof templateShape === "object" && templateShape.button === "url") {
    const pickedRoute = await notificationRouteFor(overrideTemplateName);
    if (pickedRoute.problem) {
      const fallbackResult = await sendWhatsappNotification({
        to,
        userName,
        title,
        message,
        link,
        overrideTemplateName: fallbackTemplateName && fallbackTemplateName !== overrideTemplateName ? fallbackTemplateName : null
      });
      return { ...(fallbackResult || {}), fellBack: true, refusedTemplate: overrideTemplateName, refusedCode: "broken_link_button" };
    }
  }

  if (overrideTemplateName && templateShape && typeof templateShape === "object") {
    let refusedCode = null;
    // An admin-picked template: its language, its number of values (Meta refuses new lines in values).
    const oneLine = (value, fallback) => plain(value, fallback).replace(/\s*\n+\s*/g, " ").replace(/\s{4,}/g, "   ");
    const pickedLanguage = String(templateLanguage || "").trim() || config.templateLanguage || "en";
    const pickedPayload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
      type: "template",
      template: {
        name: overrideTemplateName,
        language: { code: pickedLanguage },
        components: templateComponents({
          shape: templateShape,
          firstName: cleanFirstName,
          title: oneLine(title, "Update"),
          message: oneLine(message, "New update available"),
          link
        })
      }
    };
    try {
      const response = await fetch(`https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(pickedPayload)
      });
      const data = await response.json().catch(() => null);
      if (response.ok) {
        const msgId = data?.messages?.[0]?.id || null;
        await prisma.whatsAppMessage.create({
          data: {
            fromPhone: String(env.WHATSAPP_BUSINESS_NUMBER || "918882855425").replace(/\D/g, ""),
            toPhone: normalizeIndianPhone(cleanPhone),
            wamid: msgId,
            messageType: "notification",
            body: `[${title}]: ${message}`,
            direction: "OUTBOUND",
            status: "DELIVERED",
            rawPayload: { ...(data || {}), template: overrideTemplateName } // round 8 (P3): spend per template
          }
        }).catch((dbErr) => console.error("[WhatsApp Notification] DB Save Error:", dbErr));
        console.log(`[WhatsApp Notification] Delivered via ${overrideTemplateName}/${pickedLanguage} to ${maskPhone(cleanPhone)} for "${title}"`);
        return { delivered: true, id: msgId, template: overrideTemplateName };
      }
      refusedCode = String(data?.error?.code ?? response.status);
      console.warn(
        `[WhatsApp Notification] Template ${overrideTemplateName}/${pickedLanguage} was refused (${refusedCode}): sending the default template instead.`
      );
    } catch (error) {
      refusedCode = "network";
      console.warn(`[WhatsApp Notification] Template ${overrideTemplateName} failed (${error?.message || error}): sending the default template instead.`);
    }
    const fallbackResult = await sendWhatsappNotification({
      to,
      userName,
      title,
      message,
      link,
      overrideTemplateName: fallbackTemplateName && fallbackTemplateName !== overrideTemplateName ? fallbackTemplateName : null
    });
    // round 4 (B2): the caller (sales-flow sendToLead) logs it and alerts the team.
    return { ...(fallbackResult || {}), fellBack: true, refusedTemplate: overrideTemplateName, refusedCode };
  }

  const defaultTemplateName = overrideTemplateName || env.WHATSAPP_NOTIFICATION_TEMPLATE_NAME || "catalance_notification_v2";
  const cleanPath = link ? String(link).replace(/^https?:\/\/[^\/]+/, "").replace(/^\/+/, "") : "";
  // A link button that is broken in Meta (e.g. "https://catalance.in/%7B%7B1%7D%7D{{1}}") would send every
  // person to a 404: then the full link goes at the end of the message, on a template with no link button.
  const linkRoute = await notificationRouteFor(defaultTemplateName);
  const useTextTemplate = linkRoute.mode === "text";
  const linkInText = useTextTemplate && cleanPath ? ` Open: ${linkRoute.origin}/${cleanPath}` : "";
  const messageText = plain(message, "New update available");

  const components = [
    {
      type: "body",
      parameters: [
        { type: "text", text: cleanFirstName.slice(0, 60) },
        { type: "text", text: plain(title, "Update").slice(0, 60) },
        { type: "text", text: linkInText ? `${messageText.slice(0, Math.max(0, 500 - linkInText.length))}${linkInText}` : messageText.slice(0, 500) }
      ]
    }
  ];

  if (link && !useTextTemplate) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [
        { type: "text", text: cleanPath }
      ]
    });
  }

  const templateName = useTextTemplate ? linkRoute.templateName : defaultTemplateName;

  const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: cleanPhone,
    type: "template",
    template: {
      name: templateName,
      language: {
        code: config.templateLanguage || "en"
      },
      components
    }
  };

  try {
    let response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    let data = await response.json().catch(() => null);

    // If Meta returns missing HEADER error, retry with header parameter included
    if (!response.ok && data?.error?.message?.includes("HEADER")) {
      console.warn("[WhatsApp Notification] Template requires HEADER component. Retrying with header...");
      const headerComponents = [
        {
          type: "header",
          parameters: [{ type: "text", text: String(title || "Catalance").slice(0, 60) }]
        },
        ...components
      ];

      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          ...payload,
          template: {
            ...payload.template,
            components: headerComponents
          }
        })
      });
      data = await response.json().catch(() => null);
    }

    if (response.ok) {
      const msgId = data?.messages?.[0]?.id || null;
      await prisma.whatsAppMessage.create({
        data: {
          fromPhone: String(env.WHATSAPP_BUSINESS_NUMBER || "918882855425").replace(/\D/g, ""),
          // Saved normalised (10-digit Indian → 91 + digits) so analytics groups one person once;
          // `to` in the Meta payload above stays cleanPhone, as before.
          toPhone: normalizeIndianPhone(cleanPhone),
          wamid: msgId,
          messageType: "notification",
          body: `[${title}]: ${message}`,
          direction: "OUTBOUND",
          status: "DELIVERED",
          rawPayload: { ...(data || {}), template: templateName } // round 8 (P3): spend per template
        }
      }).catch((dbErr) => console.error("[WhatsApp Notification] DB Save Error:", dbErr));

      console.log(`[WhatsApp Notification] Delivered via ${templateName} to ${cleanPhone} for "${title}"`);
      return { delivered: true, id: msgId };
    }


    // Fallback to legacy catalance_notification if new v2 template is still pending Meta review (code 132001)
    if (data?.error?.code === 132001 && templateName !== "catalance_notification") {
      console.warn(`[WhatsApp Notification] Template ${templateName} not active yet on Meta, falling back to catalance_notification...`);
      return sendWhatsappNotification({
        to,
        userName,
        title,
        message,
        link,
        overrideTemplateName: "catalance_notification"
      });
    }

    console.error("[WhatsApp Notification] Meta API Error:", JSON.stringify(data, null, 2));
    return { delivered: false, error: data };
  } catch (error) {
    console.error("[WhatsApp Notification] Network Error:", error);
    return { delivered: false, error: error.message };
  }
};

export const sendFreelancerProfileReminderWhatsapp = async ({
  to,
  userName = "Freelancer",
  completionPercent = 0,
  missingItems = "profile details",
  profileUrl = "https://catalance.in/freelancer/profile"
}) => {
  const config = getWhatsAppConfig();

  if (!config.isConfigured) {
    console.warn("[WhatsApp Profile Reminder] Missing WhatsApp Cloud API configuration.");
    return { delivered: false, reason: "missing_config" };
  }

  const cleanPhone = String(to || "").replace(/\D/g, "");
  if (!cleanPhone) {
    return { delivered: false, reason: "invalid_phone" };
  }

  const cleanMissing = String(missingItems || "profile info").slice(0, 100);

  // Send profile completion reminders as a UTILITY notification via the approved
  // system notification template (catalance_notification_v2 / catalance_notification).
  // This guarantees UTILITY category billing (₹0.30/msg), avoids Marketing template parameter errors,
  // and ensures high delivery success.
  console.log(`[WhatsApp Profile Reminder] Dispatching profile completion reminder as UTILITY notification to ${cleanPhone}...`);
  return sendWhatsappNotification({
    to: cleanPhone,
    userName: userName,
    title: `Account Action Required`,
    message: `Dear ${userName}, please complete your required profile items (${cleanMissing}) for your Catalance account. Tap below to review your account setup: ${profileUrl}`
  });
};


