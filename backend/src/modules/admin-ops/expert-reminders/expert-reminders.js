// round 8 (P3): expert profile reminders (Admin → Expert rules → Profile reminders). One admin setting with
// Save, History and Restore (versioned-setting.js, key "expert_profile_reminders"):
//
//   { enabled: true, everyDays: 3, channel: "whatsapp" | "email" | "both" }
//
// The defaults are today's behaviour: on, every 3 days, WhatsApp only (round 8, lead: the old exact-48-hour
// check against a reminder saved seconds after the 10:00 run really sent every 3 days, so 3 keeps the number
// of paid WhatsApp messages the same; the admin can pick 2). The daily 10:00 cron
// (cron.service.js → sendDailyFreelancerProfileReminders) reads it: off = nothing is sent; every N days = an
// expert who had a reminder in the last N days is skipped; the channel picks WhatsApp (needs a phone), email
// (needs an email; Admin → Emails key expert.profile_reminder, words editable there) or both.

import { createVersionedSetting, realPrisma } from "../versioned-setting.js";
import { textToHtml } from "../emails/email-text.js";

export const EXPERT_REMINDER_SETTINGS_KEY = "expert_profile_reminders";
export const REMINDER_CHANNELS = Object.freeze(["whatsapp", "email", "both"]);
export const MIN_EVERY_DAYS = 1;
export const MAX_EVERY_DAYS = 30;
export const DEFAULT_EXPERT_REMINDER_SETTINGS = Object.freeze({ enabled: true, everyDays: 3, channel: "whatsapp" });
export const PROFILE_REMINDER_EMAIL_KEY = "expert.profile_reminder";
export const PROFILE_URL = "https://catalance.in/freelancer/profile";
export const COMPLETE_AT_PERCENT = 90;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// The cron runs once a day at the same time; a reminder sent a little later than that on day 1 must still
// count as "2 days ago" on day 3 (else "every 2 days" becomes every 3).
const SLACK_MS = 2 * HOUR;

export const normalizeExpertReminderSettings = (raw) => {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const days = Math.round(Number(value.everyDays));
  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : DEFAULT_EXPERT_REMINDER_SETTINGS.enabled,
    everyDays: Number.isFinite(days) && days >= MIN_EVERY_DAYS ? Math.min(MAX_EVERY_DAYS, days) : DEFAULT_EXPERT_REMINDER_SETTINGS.everyDays,
    channel: REMINDER_CHANNELS.includes(String(value.channel || "").toLowerCase()) ? String(value.channel).toLowerCase() : DEFAULT_EXPERT_REMINDER_SETTINGS.channel,
  };
};

/** The time before which a reminder no longer blocks a new one. */
export const reminderCutoff = (settings, now = Date.now()) => {
  const clean = normalizeExpertReminderSettings(settings);
  return new Date(now - Math.max(HOUR, clean.everyDays * DAY - SLACK_MS));
};

/**
 * Which channels to use for one expert: { whatsapp, email } (both false = skipped, with a reason).
 * phone / email = what the account has.
 */
export const reminderChannelsFor = (settings, { phone = null, email = null } = {}) => {
  const clean = normalizeExpertReminderSettings(settings);
  const hasPhone = Boolean(String(phone || "").replace(/\D/g, ""));
  const hasEmail = /\S+@\S+\.\S+/.test(String(email || ""));
  const whatsapp = (clean.channel === "whatsapp" || clean.channel === "both") && hasPhone;
  const mail = (clean.channel === "email" || clean.channel === "both") && hasEmail;
  let reason = null;
  if (!whatsapp && !mail) reason = clean.channel === "email" ? "no_email" : clean.channel === "whatsapp" ? "no_phone" : "no_phone_or_email";
  return { whatsapp, email: mail, reason };
};

/** The email (Admin → Emails can change the words; {link} is always in it). */
export const buildProfileReminderEmail = ({ to, name, percent, missing, link = PROFILE_URL }) => {
  const firstName = String(name || "").trim().split(/\s+/)[0] || "there";
  const missingText = String(missing || "profile details").trim();
  const subject = `Complete your Catalance profile (${percent}% done)`;
  const text = [
    `Hi ${firstName},`,
    "",
    `Your profile is ${percent}% complete. Still missing: ${missingText}.`,
    "",
    "Finish your profile to start getting project requests on Catalance:",
    link,
    "",
    "Team Catalance",
  ].join("\n");
  return {
    to,
    subject,
    title: subject,
    text,
    html: textToHtml(text),
    emailKey: PROFILE_REMINDER_EMAIL_KEY,
    emailVars: { name: firstName, percent, missing: missingText, link },
  };
};

/**
 * One daily run (cron.service.js → sendDailyFreelancerProfileReminders). Active experts under 90% get a
 * reminder on the chosen channel(s), at most once every N days (the in-app notice PROFILE_COMPLETION_REMINDER
 * is the record, as before). Off = nothing is read or sent. One failed send never stops the others.
 * deps: prisma, settings, sendWhatsapp (lib/whatsapp.js sendFreelancerProfileReminderWhatsapp), sendEmail,
 * calculate (utils/freelancer-profile-completion.js). → { checked, sent, skipped, whatsapp, email, ... }
 */
export const runProfileReminders = async ({ prisma, settings, sendWhatsapp, sendEmail, calculate, now = Date.now(), logger = console } = {}) => {
  const clean = normalizeExpertReminderSettings(settings);
  const result = { checked: 0, sent: 0, skipped: 0, whatsapp: 0, email: 0, enabled: clean.enabled, everyDays: clean.everyDays, channel: clean.channel };
  if (!clean.enabled) return result;
  const freelancers = await prisma.user.findMany({
    where: { role: "FREELANCER", status: "ACTIVE" },
    include: { freelancerProfile: true, freelancerSkills: true, marketplace: true },
  });
  const cutoff = reminderCutoff(clean, now);
  for (const freelancer of freelancers) {
    result.checked += 1;
    const phone = freelancer.phoneNumber || freelancer.phone;
    const channels = reminderChannelsFor(clean, { phone, email: freelancer.email });
    if (!channels.whatsapp && !channels.email) {
      result.skipped += 1;
      continue;
    }
    const { percent, missingCriteria = [] } = calculate(freelancer);
    const missingText = missingCriteria.length > 0 ? missingCriteria.slice(0, 3).join(", ") : "profile info";
    if (!(percent < COMPLETE_AT_PERCENT)) {
      result.skipped += 1;
      continue;
    }
    const recent = await prisma.notification.findFirst({
      where: { userId: freelancer.id, type: "PROFILE_COMPLETION_REMINDER", createdAt: { gte: cutoff } },
    });
    if (recent) {
      result.skipped += 1;
      continue;
    }

    let delivered = false;
    if (channels.whatsapp) {
      const sent = await Promise.resolve()
        .then(() =>
          sendWhatsapp({ to: phone, userName: freelancer.fullName || "Freelancer", completionPercent: percent, missingItems: missingText, profileUrl: PROFILE_URL })
        )
        .catch((error) => {
          logger?.warn?.("[Profile reminders] WhatsApp not sent:", error?.message || error);
          return null;
        });
      if (sent?.delivered) {
        delivered = true;
        result.whatsapp += 1;
      }
    }
    if (channels.email) {
      const sent = await Promise.resolve()
        .then(() => sendEmail(buildProfileReminderEmail({ to: freelancer.email, name: freelancer.fullName, percent, missing: missingText })))
        .catch((error) => {
          logger?.warn?.("[Profile reminders] email not sent:", error?.message || error);
          return false;
        });
      if (sent) {
        delivered = true;
        result.email += 1;
      }
    }

    // The in-app notice (and the record that blocks the next reminder for N days), as before.
    await prisma.notification.create({
      data: {
        userId: freelancer.id,
        type: "PROFILE_COMPLETION_REMINDER",
        title: `Complete Your Profile (${percent}% Done)`,
        message: `Your profile is ${percent}% complete. Complete your profile information to start receiving client project requests on Catalance. Tap below to update your profile details: ${PROFILE_URL}`,
        data: { completionPercent: percent, profileUrl: PROFILE_URL, channel: clean.channel },
        read: false,
      },
    });

    if (delivered) {
      result.sent += 1;
      logger?.log?.(`[Cron] Profile completion reminder sent to ${freelancer.fullName || "an expert"} (${percent}% complete, ${clean.channel}, every ${clean.everyDays} days)`);
    }
  }
  return result;
};

let shared = null;
export const getExpertReminderSettingsStore = () => {
  if (!shared) shared = createVersionedSetting({ key: EXPERT_REMINDER_SETTINGS_KEY, normalize: normalizeExpertReminderSettings, getPrisma: realPrisma });
  return shared;
};
export const setExpertReminderSettingsStoreForTesting = (store) => {
  shared = store;
};
