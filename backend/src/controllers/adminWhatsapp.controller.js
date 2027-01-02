import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import { normalizeIndianPhone } from "../lib/whatsapp.js";
import { toStoredPhone } from "../modules/whatsapp-agent/stored-phone.js";
import { getTakeover, handBack, listTakeovers, takeOver } from "../modules/whatsapp-agent/takeover.js";
import { listFunnelEvents } from "../modules/whatsapp-agent/funnel.js";
import { buildFunnelReport, funnelRange } from "../modules/whatsapp-agent/funnel-report.js";
import { archivedPhoneSet } from "../modules/whatsapp-agent/lead-admin.js";
// round 8 (P3): spend = template sends only (by template and category, per day); replies in the 24 hour window are free
import { buildWhatsappSpend, getWhatsappSpendSettingsStore, loadMetaTemplateCategories, spendView } from "../modules/admin-ops/whatsapp-spend/whatsapp-spend.js";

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

    // round 4 (B2): archived chats are hidden (Inbox → Archive); ?archived=1 shows only them.
    const archivedSet = await archivedPhoneSet(prisma).catch(() => new Set());
    const showArchived = ["1", "true"].includes(String(req.query?.archived || ""));
    const conversations = Array.from(conversationMap.values()).filter((conv) => archivedSet.has(toStoredPhone(conv.phone)) === showArchived);
    for (const conv of conversations) conv.archived = showArchived;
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

    // round 8 (P3): what Meta charges for. Only template sends cost money (by template and category, at the
    // admin's rates); Cata's replies inside the 24 hour window are free. See whatsapp-spend.js.
    const [spendSettings, metaTemplates, earlierInbound] = await Promise.all([
      getWhatsappSpendSettingsStore().current(),
      loadMetaTemplateCategories(),
      dateFilter?.gte
        ? prisma.whatsAppMessage
            .findMany({
              where: { direction: "INBOUND", createdAt: { gte: new Date(dateFilter.gte.getTime() - 24 * 60 * 60 * 1000), lt: dateFilter.gte } },
              select: { fromPhone: true, createdAt: true, direction: true }
            })
            .catch(() => [])
        : Promise.resolve([])
    ]);
    const spend = buildWhatsappSpend({
      messages: allMessages,
      earlierInbound,
      settings: spendSettings,
      metaCategories: metaTemplates?.map || null,
      otpTemplateName: env.WHATSAPP_OTP_TEMPLATE_NAME,
      defaultNotificationTemplate: env.WHATSAPP_NOTIFICATION_TEMPLATE_NAME
    });
    const RATES_INR = { ...spend.rates, service: 0 };
    // The page's four boxes keep their keys: otp = authentication templates, notification = utility templates,
    // marketing = marketing templates, text = replies in the 24 hour window (free).
    const legacyKeyOf = (entry) =>
      !entry?.template ? "text" : entry.category === "authentication" ? "otp" : entry.category === "marketing" ? "marketing" : "notification";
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
      otp: { count: 0, costInr: 0, rateInr: spend.rates.authentication, label: "Authentication templates (codes)" },
      notification: { count: 0, costInr: 0, rateInr: spend.rates.utility, label: "Utility templates" },
      marketing: { count: 0, costInr: 0, rateInr: spend.rates.marketing, label: "Marketing templates" },
      text: { count: 0, costInr: 0, rateInr: 0, label: "Replies in the 24 hour window (free)" },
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

      const spendEntry = isOutbound ? spend.perMessage.get(msg.id) : null;
      const msgCategory = legacyKeyOf(spendEntry);
      const costForMsg = spendEntry?.costInr || 0;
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
        template: spendEntry?.template || null,
        paidCategory: spendEntry?.template ? spendEntry.category : null,
        free: spendEntry?.free || null,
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
        spend: spendView(spend, { metaTemplates }),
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
    // round 4 (B2): archived chats (test numbers, junk) are left out of the numbers.
    const archivedSet = await archivedPhoneSet(prisma).catch(() => new Set());
    if (archivedSet.size) rows = (rows || []).filter((row) => !archivedSet.has(toStoredPhone(row?.phone)));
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
// GET /admin/whatsapp/conversations/:phone/lead → { takeover, currentProjectId, proposals, proposal }
//   proposals: every proposal (project) of this client, newest first, each with its own amount, payment links
//   and status (lead-proposals.js), so a new proposal never shows an older one's payment. proposal: the one the
//   bot is on now (kept for older screens).
// POST /admin/whatsapp/conversations/:phone/payments/:prepaymentId/resend | /cancel → that proposal's link
//   (sales/admin-links.js): sent again (a new one for the same price when it expired), or cancelled at Razorpay.
const MAX_PROPOSALS = 10;

/** The agent session and the Sales Bot lead of a number, and the client's account ids. Never throws. */
const clientOfPhone = async (phone) => {
  const quiet = (promise) => Promise.resolve(promise).catch(() => null);
  const [session, lead] = await Promise.all([
    quiet(prisma.whatsAppAgentSession.findUnique({ where: { phone }, select: { userId: true, step: true, stateJson: true, lastProjectId: true, updatedAt: true } })),
    quiet(prisma.whatsAppLead.findUnique({ where: { phone } })),
  ]);
  const userIds = [...new Set([session?.userId, lead?.userId].filter(Boolean).map(String))];
  return { session, lead, userIds };
};

export const getWhatsappLeadPanel = async (req, res, next) => {
  try {
    const phone = toStoredPhone(req.params?.phone);
    if (!phone) throw new AppError("That phone number doesn't look right.", 400);
    const quiet = (promise) => Promise.resolve(promise).catch(() => null);

    const [takeoverRow, client] = await Promise.all([quiet(getTakeover(phone)), clientOfPhone(phone)]);
    const { session, lead, userIds } = client;
    const names = await userNames([takeoverRow?.byUserId]);
    const offer = session?.stateJson && typeof session.stateJson === "object" ? session.stateJson.offer || null : null;
    const currentId = offer?.projectId || lead?.projectId || session?.lastProjectId || null;

    // The links sent to this number or for this client's accounts (newest first).
    const prepayments =
      (await quiet(
        prisma.whatsAppPrepayment.findMany({
          where: { OR: [{ phone }, ...(userIds.length ? [{ userId: { in: userIds } }] : [])] },
          orderBy: { createdAt: "desc" },
          take: 100,
          select: { id: true, projectId: true, installment: true, status: true, totalAmount: true, baseAmount: true, clientPrice: true, shortUrl: true, notes: true, createdAt: true, paidAt: true },
        })
      )) || [];
    // The client's proposals: their own projects, and every project the bot or a link names.
    const pinned = [...new Set([offer?.projectId, lead?.projectId, session?.lastProjectId, ...prepayments.map((row) => row.projectId)].filter(Boolean).map(String))];
    const where = [...(pinned.length ? [{ id: { in: pinned } }] : []), ...(userIds.length ? [{ ownerId: { in: userIds } }] : [])];
    const include = { proposals: { select: { id: true, status: true, amount: true } } };
    let projects = where.length
      ? (await quiet(prisma.project.findMany({ where: { OR: where }, orderBy: { createdAt: "desc" }, take: MAX_PROPOSALS, include }))) || []
      : [];
    if (currentId && !projects.some((project) => project.id === String(currentId))) {
      const current = await quiet(prisma.project.findUnique({ where: { id: String(currentId) }, include }));
      if (current) projects = [current, ...projects];
    }

    const [{ buildLeadProposals }, planModule] = await Promise.all([
      import("../modules/whatsapp-agent/lead-proposals.js"),
      import("../modules/projects/project-payment-plan.js").catch(() => null),
    ]);
    const { currentProjectId, proposals } = buildLeadProposals({
      session,
      lead,
      projects,
      prepayments,
      resolvePlan: planModule?.resolveProjectPaymentPlan || null,
    });
    const current = proposals.find((entry) => entry.current) || null;

    return res.json({
      success: true,
      data: {
        phone,
        takeover: takeoverView(takeoverRow, names),
        currentProjectId,
        proposals,
        proposal: current
          ? { ...current, stage: lead?.stage || session?.step || null, projectStatus: current.status }
          : null,
      },
    });
  } catch (error) {
    next(error);
  }
};

/** The Inbox's payment actions on the running sales runtime; null when payment links are off on this server. */
const adminPayLinks = async () => {
  const sales = await import("../modules/whatsapp-agent/sales/index.js");
  const runtime = sales.getSalesRuntime?.() || (await sales.loadSalesRuntime?.());
  if (!runtime?.payments) return null;
  const { createAdminPayLinks } = await import("../modules/whatsapp-agent/sales/admin-links.js");
  return createAdminPayLinks({ prisma, payments: runtime.payments, leadStore: runtime.leadStore, sendToLead: runtime.sendToLead, getBotTexts: runtime.getBotTexts });
};

const payLinkAction = (action) => async (req, res, next) => {
  try {
    const phone = toStoredPhone(req.params?.phone);
    if (!phone) throw new AppError("That phone number doesn't look right.", 400);
    const links = await adminPayLinks();
    if (!links) {
      return res.status(503).json({ success: false, code: "PAYMENTS_OFF", message: "WhatsApp payment links are switched off on this server." });
    }
    const { userIds } = await clientOfPhone(phone);
    const data = await links[action]({ phone, prepaymentId: req.params?.prepaymentId, adminId: req.user?.id || null, userIds });
    return res.json({ success: true, data });
  } catch (error) {
    if (error?.name === "AdminLinkError") return res.status(error.status || 400).json({ success: false, code: error.code, message: error.message });
    next(error);
  }
};

export const resendWhatsappPayLink = payLinkAction("resendLink");
export const cancelWhatsappPayLink = payLinkAction("cancelLink");
