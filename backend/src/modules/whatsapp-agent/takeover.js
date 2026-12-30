// Chats the team has taken over from the WhatsApp Inbox (table whatsapp_takeovers, migration
// 20261229120000_add_whatsapp_admin_controls). While a number is taken over the bot stays quiet for
// it: no replies from either engine, no follow-ups or reminders. Messages the team sends from the
// Inbox still go out, and so do payment receipts (the client paid; they must get them).
// "Hand back" removes the row and the bot answers again from the next message.
//
// isTakenOver never throws: if the table can't be read the bot carries on as normal (false).
//
//   isTakenOver(phone)                  → Promise<boolean>
//   getTakeover(phone)                  → Promise<{ phone, byUserId, note, createdAt } | null>
//   takeOver(phone, { userId?, note? }) → Promise<row>      (throws a plain sentence when it can't)
//   handBack(phone)                     → Promise<boolean>  (true when a takeover was removed)
//   listTakeovers()                     → Promise<[row]>
//   createTakeoverStore({ prisma, logger? })                (tests inject a fake prisma)

import { toStoredPhone } from "./stored-phone.js";

const unavailable = () =>
  new Error("Taking over chats is not set up on this server yet: apply the migration 20261229120000_add_whatsapp_admin_controls (npx prisma migrate deploy).");

export const createTakeoverStore = ({ prisma, logger = console } = {}) => {
  let lastWarning = 0;
  const table = () => {
    if (!prisma?.whatsAppTakeover) throw unavailable();
    return prisma.whatsAppTakeover;
  };

  const get = async (phone) => {
    const stored = toStoredPhone(phone);
    return stored ? table().findUnique({ where: { phone: stored } }) : null;
  };

  const isTakenOver = async (phone) => {
    try {
      return Boolean(await get(phone));
    } catch (error) {
      const at = Date.now();
      if (at - lastWarning > 60000) {
        lastWarning = at;
        logger?.warn?.(`[whatsapp-takeover] could not check a takeover: ${error?.message || error}`);
      }
      return false;
    }
  };

  const takeOver = async (phone, { userId = null, note = null } = {}) => {
    const stored = toStoredPhone(phone);
    if (!stored) throw new Error("That phone number doesn't look right.");
    const data = { byUserId: userId ? String(userId) : null, note: note ? String(note).slice(0, 200) : null };
    return table().upsert({ where: { phone: stored }, create: { phone: stored, ...data }, update: data });
  };

  const handBack = async (phone) => {
    const stored = toStoredPhone(phone);
    if (!stored) return false;
    const { count } = await table().deleteMany({ where: { phone: stored } });
    return count > 0;
  };

  const list = async () => table().findMany({ orderBy: { createdAt: "desc" }, take: 500 });

  return { get, isTakenOver, takeOver, handBack, list };
};

let shared = null;
const getStore = async () => {
  if (!shared) {
    const { prisma } = await import("../../lib/prisma.js");
    shared = createTakeoverStore({ prisma });
  }
  return shared;
};

export const isTakenOver = async (phone) => {
  try {
    return await (await getStore()).isTakenOver(phone);
  } catch {
    return false;
  }
};
export const getTakeover = async (phone) => (await getStore()).get(phone);
export const takeOver = async (phone, options) => (await getStore()).takeOver(phone, options);
export const handBack = async (phone) => (await getStore()).handBack(phone);
export const listTakeovers = async () => (await getStore()).list();
