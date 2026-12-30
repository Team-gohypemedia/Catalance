import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import { normalizeIndianPhone } from "../lib/whatsapp.js";
import { toStoredPhone } from "../modules/whatsapp-agent/stored-phone.js";
import { getTakeover, handBack, listTakeovers, takeOver } from "../modules/whatsapp-agent/takeover.js";
import { listFunnelEvents } from "../modules/whatsapp-agent/funnel.js";
import { buildFunnelReport, funnelRange } from "../modules/whatsapp-agent/funnel-report.js";

// Last 10 digits: for "contains" searches on user numbers saved with or without 91.
const last10Digits = (value) => String(value ?? "").replace(/\D/g, "").slice(-10);
// One key per phone (country code + number, digits only), as the WhatsApp admin tables store it.
const phoneKey = (value) => toStoredPhone(value) || normalizeIndianPhone(value);

// The WhatsApp admin tables (takeovers, funnel) before their migration is applied: a plain message.
const isNotSetUp = (error) =>
  /not set up on this server/i.test(String(error?.message || "")) || ["P2021", "P2022"].includes(error?.code);
const notSetUpMessage = (error, fallback) =>
  /not set up on this server/i.test(String(error?.message || "")) ? error.message : fallback;

/** Who took each chat over: { userId: fullName }. */
const userNames = async (ids) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return {};
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } }).catch(() => []);
  return Object.fromEntries(users.map((user) => [user.id, user.fullName || "Admin"]));
};

const takeoverView = (row, names = {}) =>
  row
    ? {
        phone: row.phone,
        byUserId: row.byUserId || null,
        byName: (row.byUserId && names[row.byUserId]) || (row.byUserId ? "Admin" : "The team"),
        note: row.note || null,
        at: row.createdAt || null,
      }
    : null;


export const getWhatsappConversations = async (req, res, next) => {
  try {
    const allMessages = await prisma.whatsAppMessage.findMany({
      orderBy: { createdAt: "desc" }
    });

    const businessPhone = normalizeIndianPhone(env.WHATSAPP_BUSINESS_NUMBER || "918882855425");
    const conversationMap = new Map();

    for (const msg of allMessages) {
      // Normalised, so a contact saved as 10 digits and as 91 + 10 digits is one conversation.
      let phone = msg.fromPhone ? normalizeIndianPhone(msg.fromPhone) : "";
      const toPhoneClean = msg.toPhone ? normalizeIndianPhone(msg.toPhone) : "";

      if (msg.direction === "OUTBOUND" && (phone === businessPhone || !phone || toPhoneClean !== businessPhone)) {
        if (toPhoneClean && toPhoneClean !== businessPhone) {
          phone = toPhoneClean;
        }
      }

      if (!phone) continue;

      if (!conversationMap.has(phone)) {
        conversationMap.set(phone, {
          phone,
          senderName: null,
          lastMessage: msg.body,
          lastMessageType: msg.messageType,
          direction: msg.direction,
          status: msg.status,
          updatedAt: msg.createdAt,
          unreadCount: 0
        });
      }

      const conv = conversationMap.get(phone);

      if (!conv.senderName && msg.senderName) {
        conv.senderName = msg.senderName;
      }

      if (msg.direction === "INBOUND" && (msg.status === "RECEIVED" || msg.status === "UNREAD")) {
        conv.unreadCount += 1;
      }
    }

    const conversations = Array.from(conversationMap.values());
    // "Taken over by …" in the list (the bot is quiet for these chats). No table yet: no badges.
    const takeovers = await listTakeovers().catch(() => []);
    const takeoverNames = await userNames(takeovers.map((row) => row.byUserId));
    const takeoverByPhone = new Map(takeovers.map((row) => [row.phone, takeoverView(row, takeoverNames)]));
    for (const conv of conversations) {
      conv.takenOver = takeoverByPhone.get(toStoredPhone(conv.phone)) || null;
    }
    for (const conv of conversations) {
      if (!conv.senderName) {
        const user = await prisma.user.findFirst({
          where: {
            OR: [
              { phoneNumber: { contains: conv.phone.slice(-10) } },
              { phone: { contains: conv.phone.slice(-10) } }
            ]
          },
          select: { fullName: true }
        }).catch(() => null);

        conv.senderName = user?.fullName || `Contact +${conv.phone}`;
      }
    }

    return res.json({ success: true, conversations });
  } catch (error) {
    next(error);
  }
};


// Fetch full chat thread for a given phone number
export const getWhatsappMessagesByPhone = async (req, res, next) => {
  try {
    const { phone } = req.params;
    const cleanPhone = String(phone || "").replace(/\D/g, "");

    if (!cleanPhone) {
      throw new AppError("Invalid phone number", 400);
    }

    const last10 = cleanPhone.slice(-10);

    const messages = await prisma.whatsAppMessage.findMany({
      where: {
        OR: [
          { fromPhone: { contains: last10 } },
          { toPhone: { contains: last10 } }
        ]
      },
      orderBy: { createdAt: "asc" }
    });

    await prisma.whatsAppMessage.updateMany({
      where: {
        fromPhone: { contains: last10 },
        direction: "INBOUND",
        status: "RECEIVED"
      },
      data: { status: "READ" }
    }).catch(() => null);

    return res.json({ success: true, messages });
  } catch (error) {
    next(error);
  }
};


// Send direct WhatsApp text message reply to customer
export const sendWhatsappReply = async (req, res, next) => {
  try {
    const { toPhone, message } = req.body;
    const cleanPhone = String(toPhone || "").replace(/\D/g, "");
    const messageText = String(message || "").trim();

    if (!cleanPhone || !messageText) {
      throw new AppError("Recipient phone number and message body are required", 400);
    }

    const graphVersion = String(env.WHATSAPP_GRAPH_VERSION || "v25.0").trim().replace(/^\/+|\/+$/g, "");
    const phoneNumberId = String(env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
    const accessToken = String(env.WHATSAPP_ACCESS_TOKEN || "").trim();

    if (!phoneNumberId || !accessToken) {
      throw new AppError("WhatsApp Cloud API credentials are missing in backend configuration", 500);
    }

    const url = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`;
    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: cleanPhone,
      type: "text",
      text: {
        preview_url: false,
        body: messageText
      }
    };

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const resData = await response.json().catch(() => null);

    if (!response.ok) {
      console.error("[WhatsApp Admin Send] Meta API error:", JSON.stringify(resData, null, 2));
      throw new AppError(resData?.error?.message || "Failed to send WhatsApp message via Meta Cloud API", 400);
    }

    const wamid = resData?.messages?.[0]?.id || null;
    const businessPhone = String(env.WHATSAPP_BUSINESS_NUMBER || "918882855425").replace(/\D/g, "");

    // Save outbound message into database
    const savedMessage = await prisma.whatsAppMessage.create({
      data: {
        fromPhone: businessPhone,
        toPhone: normalizeIndianPhone(cleanPhone),
        wamid,
        messageType: "text",
        body: messageText,
        direction: "OUTBOUND",
        status: "ADMIN_SENT",
        rawPayload: resData || {}
      }
    });

    return res.json({ success: true, message: savedMessage });
  } catch (error) {
    next(error);
  }
};

export const getWhatsappAnalytics = async (req, res, next) => {
  try {
    const { timeframe = "7d" } = req.query;

    let dateFilter = undefined;
    const now = new Date();

    if (timeframe === "today") {
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      dateFilter = { gte: startOfDay };
    } else if (timeframe === "7d") {
      const date7 = new Date(now);
      date7.setDate(now.getDate() - 6);
      date7.setHours(0, 0, 0, 0);
      dateFilter = { gte: date7 };
    } else if (timeframe === "30d") {
      const date30 = new Date(now);
      date30.setDate(now.getDate() - 29);
      date30.setHours(0, 0, 0, 0);
      dateFilter = { gte: date30 };
    }

    const allMessages = await prisma.whatsAppMessage.findMany({
      where: dateFilter ? { createdAt: dateFilter } : undefined,
      orderBy: { createdAt: "desc" }
    });

    const RATES_INR = {
      otp: 0.15,
      notification: 0.30,
      marketing: 0.75,
      text: 0.15,
      default: 0.25
    };
    const USD_EXCHANGE_RATE = 83.5;

    const allUsers = await prisma.user.findMany({
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        phoneNumber: true,
        role: true,
        avatar: true
      }
    }).catch(() => []);

    // Keyed by the stored phone format (stored-phone.js), so a number saved with or without 91 is one person.
    const userPhoneMap = new Map();
    allUsers.forEach((u) => {
      for (const raw of [u.phone, u.phoneNumber]) {
        const key = toStoredPhone(raw);
        if (key) userPhoneMap.set(key, u);
      }
    });

    let totalOutbound = 0;
    let totalInbound = 0;
    let totalDelivered = 0;
    let totalFailed = 0;
    let totalCostInr = 0;

    const categoryStats = {
      otp: { count: 0, costInr: 0, rateInr: 0.15, label: "Authentication (OTP)" },
      notification: { count: 0, costInr: 0, rateInr: 0.30, label: "Utility & System Alerts" },
      marketing: { count: 0, costInr: 0, rateInr: 0.75, label: "Marketing & Reminders" },
      text: { count: 0, costInr: 0, rateInr: 0.15, label: "Support & Direct Replies" },
    };

    const dailyTrendsMap = new Map();

    if (timeframe === "7d" || timeframe === "30d") {
      const daysCount = timeframe === "7d" ? 7 : 30;
      for (let i = daysCount - 1; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(now.getDate() - i);
        const dateKey = d.toISOString().slice(0, 10);
        dailyTrendsMap.set(dateKey, {
          date: dateKey,
          label: d.toLocaleDateString([], { month: "short", day: "numeric" }),
          totalCount: 0,
          outboundCount: 0,
          inboundCount: 0,
          costInr: 0,
          otpCount: 0,
          notificationCount: 0,
          marketingCount: 0,
          textCount: 0,
        });
      }
    }

    const enrichedLogs = [];

    for (const msg of allMessages) {
      const isOutbound = msg.direction === "OUTBOUND";
      if (isOutbound) totalOutbound++;
      else totalInbound++;

      if (msg.status === "DELIVERED" || msg.status === "READ" || msg.status === "ADMIN_SENT" || msg.status === "RECEIVED" || msg.status === "SENT") {
        totalDelivered++;
      } else if (msg.status === "FAILED") {
        totalFailed++;
      }

      const msgCategory = msg.messageType === "otp"
        ? "otp"
        : msg.messageType === "notification"
          ? "notification"
          : msg.messageType === "marketing"
            ? "marketing"
            : msg.body?.toLowerCase().includes("offer") || msg.body?.toLowerCase().includes("promo") || msg.body?.toLowerCase().includes("discount")
              ? "marketing"
              : "text";

      const costForMsg = isOutbound ? (RATES_INR[msgCategory] || 0.25) : 0;
      if (isOutbound) {
        totalCostInr += costForMsg;
        if (categoryStats[msgCategory]) {
          categoryStats[msgCategory].count++;
          categoryStats[msgCategory].costInr += costForMsg;
        }
      }

      const dateKey = new Date(msg.createdAt).toISOString().slice(0, 10);
      if (!dailyTrendsMap.has(dateKey)) {
        dailyTrendsMap.set(dateKey, {
          date: dateKey,
          label: new Date(msg.createdAt).toLocaleDateString([], { month: "short", day: "numeric" }),
          totalCount: 0,
          outboundCount: 0,
          inboundCount: 0,
          costInr: 0,
          otpCount: 0,
          notificationCount: 0,
          marketingCount: 0,
          textCount: 0,
        });
      }
      const dayData = dailyTrendsMap.get(dateKey);

      dayData.totalCount++;
      if (isOutbound) {
        dayData.outboundCount++;
        dayData.costInr += costForMsg;
        if (msgCategory === "otp") dayData.otpCount++;
        else if (msgCategory === "notification") dayData.notificationCount++;
        else if (msgCategory === "marketing") dayData.marketingCount++;
        else dayData.textCount++;
      } else {
        dayData.inboundCount++;
      }

      // The other party: the recipient of an OUTBOUND row (fromPhone is our own business number),
      // the sender of an INBOUND one. Normalised so 10-digit and 91-prefixed rows group together.
      const phoneDigits = phoneKey(isOutbound ? msg.toPhone : msg.fromPhone);
      const matchedUser = userPhoneMap.get(phoneDigits);

      const recipientName = matchedUser?.fullName || msg.senderName || `Contact +${phoneDigits}`;
      const recipientEmail = matchedUser?.email || null;
      const recipientRole = matchedUser?.role || "USER";
      const recipientAvatar = matchedUser?.avatar || null;

      enrichedLogs.push({
        id: msg.id,
        phone: phoneDigits,
        recipientName,
        recipientEmail,
        recipientRole,
        recipientAvatar,
        direction: msg.direction,
        category: msgCategory,
        categoryLabel: categoryStats[msgCategory]?.label || "General",
        messageType: msg.messageType,
        bodySnippet: msg.body || "No text payload",
        status: msg.status,
        costInr: Number(costForMsg.toFixed(2)),
        costUsd: Number((costForMsg / USD_EXCHANGE_RATE).toFixed(4)),
        createdAt: msg.createdAt,
      });
    }

    // Calculate Freelancer Profile Completion Reminder Conversion Metrics
    const reminderLogs = allMessages.filter(
      (m) =>
        m.direction === "OUTBOUND" &&
        (m.body?.toLowerCase().includes("profile") ||
         m.body?.toLowerCase().includes("complete") ||
         m.body?.toLowerCase().includes("action required") ||
         m.body?.toLowerCase().includes("account notice"))
    );

    const remindedPhones = new Set();
    const reminderDetailsMap = new Map();

    reminderLogs.forEach((m) => {
      // OUTBOUND rows: the freelancer is toPhone. Keyed by the stored phone format so a number saved
      // with or without 91 counts once and matches the user lookup below.
      const p = toStoredPhone(m.toPhone);
      if (p) {
        remindedPhones.add(p);
        if (!reminderDetailsMap.has(p)) {
          reminderDetailsMap.set(p, {
            phone: p,
            sentAt: m.createdAt,
            body: m.body
          });
        }
      }
    });

    const remindedFreelancersList = [];
    let freelancersUpdatedCount = 0;

    if (remindedPhones.size > 0) {
      const remindedUsers = await prisma.user.findMany({
        where: {
          role: "FREELANCER",
          OR: Array.from(remindedPhones).flatMap((p) => [
            { phone: { contains: last10Digits(p) } },
            { phoneNumber: { contains: last10Digits(p) } }
          ])
        },
        include: {
          freelancerProfile: true,
          freelancerSkills: true,
          marketplace: true
        }
      }).catch(() => []);

      const { calculateFreelancerProfileCompletion } = await import("../utils/freelancer-profile-completion.js").catch(() => ({ calculateFreelancerProfileCompletion: () => ({ percent: 0, missingCriteria: [] }) }));

      for (const u of remindedUsers) {
        const remKey = [u.phone, u.phoneNumber].map(toStoredPhone).find((key) => key && reminderDetailsMap.has(key));
        const remInfo = remKey ? reminderDetailsMap.get(remKey) : undefined;
        const sentDate = remInfo?.sentAt ? new Date(remInfo.sentAt) : null;
        const profileUpdatedDate = u.freelancerProfile?.updatedAt ? new Date(u.freelancerProfile.updatedAt) : null;

        const isUpdatedAfterReminder = Boolean(
          sentDate && profileUpdatedDate && profileUpdatedDate.getTime() > sentDate.getTime()
        );

        if (isUpdatedAfterReminder) {
          freelancersUpdatedCount++;
        }

        const { percent, missingCriteria } = calculateFreelancerProfileCompletion(u);

        remindedFreelancersList.push({
          userId: u.id,
          name: u.fullName || "Freelancer",
          email: u.email,
          phone: remInfo?.phone || phoneKey(u.phone || u.phoneNumber),
          sentAt: remInfo?.sentAt || null,
          currentCompletionPercent: percent,
          missingCriteria: missingCriteria || [],
          isProfileUpdated: isUpdatedAfterReminder,
          lastProfileUpdate: u.freelancerProfile?.updatedAt || null
        });
      }
    }

    const dailyTrends = Array.from(dailyTrendsMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        costInr: Number(d.costInr.toFixed(2))
      }));

    return res.json({
      success: true,
      data: {
        timeframe,
        summary: {
          totalSent: totalOutbound,
          totalReceived: totalInbound,
          totalDelivered,
          totalFailed,
          totalCostInr: Number(totalCostInr.toFixed(2)),
          totalCostUsd: Number((totalCostInr / USD_EXCHANGE_RATE).toFixed(2)),
        },
        profileReminderStats: {
          totalReminded: remindedPhones.size,
          updatedCount: freelancersUpdatedCount,
          conversionRate: remindedPhones.size > 0 ? Math.round((freelancersUpdatedCount / remindedPhones.size) * 100) : 0,
          remindedFreelancers: remindedFreelancersList
        },
        categoryStats,
        dailyTrends,
        ratesInr: RATES_INR,
        logs: enrichedLogs
      }
    });
  } catch (error) {
    next(error);
  }
};


// ---------------------------------------------------------------- funnel (Analytics → Funnel)
// GET /admin/whatsapp/funnel?from=YYYY-MM-DD&to=YYYY-MM-DD&service=&engine=bot_control|sales_bot
// Days in India time, default the last 30 days. People (distinct numbers) per step, per day and per
// service, with the conversion from the step before (funnel-report.js).
export const getWhatsappFunnel = async (req, res, next) => {
  try {
    const range = funnelRange({ from: req.query?.from, to: req.query?.to });
    const engine = ["bot_control", "sales_bot"].includes(req.query?.engine) ? req.query.engine : null;
    const service = String(req.query?.service || "").trim() || null;
    let rows;
    try {
      rows = await listFunnelEvents({ from: range.gte, to: range.lt, engine });
    } catch (error) {
      if (!isNotSetUp(error)) throw error;
      return res.status(503).json({
        success: false,
        code: "FUNNEL_UNAVAILABLE",
        message: notSetUpMessage(error, "The funnel report is not set up on this server yet: the database migration for it has not been applied."),
      });
    }
    const services = await prisma.service.findMany({ select: { slug: true, name: true } }).catch(() => []);
    const serviceNames = Object.fromEntries(services.filter((row) => row.slug).map((row) => [row.slug, row.name]));
    const report = buildFunnelReport(rows, { from: range.from, to: range.to, engine, service, serviceNames });
    return res.json({ success: true, data: { ...report, serviceOptions: services.filter((row) => row.slug).map((row) => ({ id: row.slug, name: row.name })) } });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------- take over / hand back (Inbox)
// While a chat is taken over the bot sends nothing to it (both engines); the team replies from the
// Inbox. Hand back: the bot answers again from the client's next message.
const takeoverError = (res, error) =>
  res.status(503).json({
    success: false,
    code: "TAKEOVER_UNAVAILABLE",
    message: notSetUpMessage(error, "Taking over chats is not set up on this server yet: the database migration for it has not been applied."),
  });

export const listWhatsappTakeovers = async (_req, res, next) => {
  try {
    let rows;
    try {
      rows = await listTakeovers();
    } catch (error) {
      if (!isNotSetUp(error)) throw error;
      return takeoverError(res, error);
    }
    const names = await userNames(rows.map((row) => row.byUserId));
    return res.json({ success: true, takeovers: rows.map((row) => takeoverView(row, names)) });
  } catch (error) {
    next(error);
  }
};

export const takeOverWhatsappChat = async (req, res, next) => {
  try {
    const phone = toStoredPhone(req.body?.phone);
    if (!phone) throw new AppError("That phone number doesn't look right.", 400);
    const note = String(req.body?.note || "").trim().slice(0, 200) || null;
    let row;
    try {
      row = await takeOver(phone, { userId: req.user?.id || null, note });
    } catch (error) {
      if (!isNotSetUp(error)) throw error;
      return takeoverError(res, error);
    }
    const names = await userNames([row?.byUserId]);
    return res.json({ success: true, takeover: takeoverView(row, names) });
  } catch (error) {
    next(error);
  }
};

export const handBackWhatsappChat = async (req, res, next) => {
  try {
    const phone = toStoredPhone(req.params?.phone);
    if (!phone) throw new AppError("That phone number doesn't look right.", 400);
    let removed;
    try {
      removed = await handBack(phone);
    } catch (error) {
      if (!isNotSetUp(error)) throw error;
      return takeoverError(res, error);
    }
    return res.json({ success: true, handedBack: removed });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------- the lead beside a chat (Inbox)
// GET /admin/whatsapp/conversations/:phone/lead → { takeover, proposal, payment }
//   proposal: the proposal the bot made (title, service, options, the option picked, amount)
//   payment:  the 20% link (sent / paid / failed) and, once a project is paid, its installments
const PREPAYMENT_STATES = {
  CREATED: "sent",
  PAID: "paid",
  APPLIED: "paid",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
  FAILED: "failed",
  MISMATCH: "failed",
  REFUND_PENDING: "refund_pending",
  REFUNDED: "refunded",
};

const optionView = (option) =>
  option && Number(option.amount) > 0
    ? { amount: Number(option.amount), unit: option.unit || null, label: option.label || option.title || null }
    : null;

export const getWhatsappLeadPanel = async (req, res, next) => {
  try {
    const phone = toStoredPhone(req.params?.phone);
    if (!phone) throw new AppError("That phone number doesn't look right.", 400);
    const quiet = (promise) => Promise.resolve(promise).catch(() => null);

    const [takeoverRow, session, lead] = await Promise.all([
      quiet(getTakeover(phone)),
      quiet(prisma.whatsAppAgentSession.findUnique({ where: { phone }, select: { step: true, stateJson: true, lastProjectId: true, updatedAt: true } })),
      quiet(prisma.whatsAppLead.findUnique({ where: { phone } })),
    ]);
    const names = await userNames([takeoverRow?.byUserId]);

    // The Bot Control proposal (agent session), else the Sales Bot's (lead).
    const offer = session?.stateJson && typeof session.stateJson === "object" ? session.stateJson.offer || null : null;
    const leadOptions = lead?.options && typeof lead.options === "object" ? lead.options : null;
    const projectId = offer?.projectId || lead?.projectId || session?.lastProjectId || null;
    const project = projectId
      ? await quiet(
          prisma.project.findUnique({
            where: { id: String(projectId) },
            include: { proposals: { select: { id: true, status: true, amount: true, coverLetter: true } } },
          })
        )
      : null;

    const chosen = offer?.chosen || lead?.chosenOption || null;
    const options = {
      recommended: optionView(offer?.plan?.recommended || leadOptions?.recommended),
      basic: optionView(offer?.plan?.basic || leadOptions?.basic),
    };
    const amount = (chosen && options[chosen]?.amount) || lead?.amount || null;
    const proposal =
      offer || lead?.projectId || project
        ? {
            engine: offer ? "bot_control" : lead ? "sales_bot" : null,
            projectId: projectId || null,
            title: project?.title || null,
            service: offer?.serviceName || project?.serviceType || null,
            options,
            chosenOption: chosen,
            amount,
            stage: lead?.stage || session?.step || null,
            projectStatus: project?.status || null,
            madeAt: offer?.at ? new Date(offer.at) : lead?.createdAt || null,
          }
        : null;

    // The 20% links of this number (or of its project), newest first. No link or Razorpay ids.
    const prepayments =
      (await quiet(
        prisma.whatsAppPrepayment.findMany({
          where: { OR: [{ phone }, ...(projectId ? [{ projectId: String(projectId) }] : [])] },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { projectId: true, installment: true, status: true, totalAmount: true, baseAmount: true, clientPrice: true, createdAt: true, paidAt: true },
        })
      )) || [];

    let installments = null;
    if (project) {
      try {
        const { resolveProjectPaymentPlan } = await import("../modules/projects/project-payment-plan.js");
        const plan = resolveProjectPaymentPlan(project);
        installments = plan?.installments?.length
          ? {
              total: plan.totalAmount,
              paid: plan.paidAmount,
              summary: plan.planSummary || null,
              list: plan.installments.map((entry) => ({
                sequence: entry.sequence,
                label: entry.label,
                percentage: entry.percentage,
                amount: entry.amount,
                totalWithGst: entry.totalWithGst,
                status: entry.status,
              })),
            }
          : null;
      } catch {
        installments = null;
      }
    }

    return res.json({
      success: true,
      data: {
        phone,
        takeover: takeoverView(takeoverRow, names),
        proposal,
        payment: {
          prepayments: prepayments.map((row) => ({
            projectId: row.projectId,
            installment: row.installment,
            status: PREPAYMENT_STATES[row.status] || String(row.status || "").toLowerCase(),
            totalAmount: row.totalAmount,
            baseAmount: row.baseAmount,
            clientPrice: row.clientPrice,
            sentAt: row.createdAt,
            paidAt: row.paidAt,
          })),
          installments,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};
