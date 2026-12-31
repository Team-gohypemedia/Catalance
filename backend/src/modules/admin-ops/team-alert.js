// Team alert for the new admin features (round 4, E2): a new contact inquiry, the AI budget at 80% / 100%.
// Uses the existing alert route of the platform: an in-app notification to every active ADMIN account,
// which sendNotificationToUser also pushes and sends on WhatsApp (the approved notification template)
// when the admin's account has a number. Email is not sent from here (each feature emails its own list).
// The same route the WhatsApp payments use when the sales runtime is not up (sales/payments.js
// defaultTeamAlert). Never throws: → { sent, failed }.

export const TEAM_ALERT_TYPE = "team_alert";

export const createTeamAlert = ({ getPrisma = null, notify = null, logger = console } = {}) => {
  const db = async () => (getPrisma ? getPrisma() : (await import("../../lib/prisma.js")).prisma);
  const send = async (userId, payload) => {
    if (typeof notify === "function") return notify(userId, payload, false);
    const { sendNotificationToUser } = await import("../../lib/notification-util.js");
    return sendNotificationToUser(userId, payload, false);
  };

  return async ({ title, message, link = null, data = {} } = {}) => {
    try {
      const client = await db();
      const admins = await client.user.findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
      const results = await Promise.allSettled(
        (admins || []).map((admin) =>
          send(admin.id, {
            type: TEAM_ALERT_TYPE,
            title: String(title || "Team alert").slice(0, 120),
            message: String(message || "").slice(0, 1000),
            data: { ...(data || {}), ...(link ? { link } : {}) },
          })
        )
      );
      const failed = results.filter((result) => result.status === "rejected").length;
      return { sent: results.length - failed, failed };
    } catch (error) {
      logger?.warn?.("[team-alert] not sent:", error?.message || error);
      return { sent: 0, failed: 1 };
    }
  };
};

export const sendTeamAlert = (input) => createTeamAlert()(input);
