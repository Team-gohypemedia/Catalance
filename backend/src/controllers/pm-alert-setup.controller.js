// A project manager's own alert setup (round 3, agent E).
//
// GET /api/pm/me/alert-setup -> { data: { whatsapp: { hasNumber, masked }, email: { hasEmail }, canSaveNumber, howToFix } }
// PUT /api/pm/me/whatsapp    body { phone } -> { data: { hasNumber, masked }, message }
//
// AI PM alerts reach a project manager on WhatsApp through User.phoneNumber (or User.phone), read by
// modules/ai-pm/contacts.js phoneOf. The number is only ever returned and logged masked (91******3210).
//
// Why a project manager cannot save their own number here (only an admin can):
//   - User.phoneNumber and User.phone are login identifiers. WhatsApp OTP login
//     (modules/users/user.service.js requestWhatsappOtp / verifyWhatsappOtp) and password login by phone
//     (authenticateUser) find the account with findUserByLoginPhone, which matches these two fields.
//   - The OTP goes to the number typed at login, so whoever owns a number saved on an account can sign in
//     to that account. A wrong or someone else's number saved on a PM account would let its owner take
//     over the PM account.
//   - The schema has no unique constraint on either field (uniqueness is only checked in code, on some
//     update paths), so a number already on another account would clash in the login lookup.
// So a PM is told to ask an admin (Admin -> Project managers already sets a PM's WhatsApp number). An
// admin approves numbers anyway, so an admin may save their own here; a number already on another
// account is refused.

import { asyncHandler } from "../utils/async-handler.js";
import { AppError } from "../utils/app-error.js";
import { emailOf, maskPhone, normalizeIndianMobile, phoneOf } from "../modules/ai-pm/contacts.js";

export const ASK_ADMIN = "Ask an admin to add your WhatsApp number";
const ADD_IT = "Add your WhatsApp number to get project alerts";
const USER_SELECT = Object.freeze({ id: true, phoneNumber: true, phone: true, email: true, role: true, roles: true });

const rolesOf = (user) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());

/** Only an admin may save a WhatsApp number here (their own): see the header. */
export const canSaveOwnNumber = (user) => rolesOf(user).includes("ADMIN");

/** The alert setup of one user, number masked. */
export const alertSetupOf = (user) => {
  const phone = phoneOf(user);
  const canSaveNumber = canSaveOwnNumber(user);
  return {
    whatsapp: { hasNumber: Boolean(phone), masked: phone ? maskPhone(phone) : null },
    email: { hasEmail: Boolean(emailOf(user)) },
    canSaveNumber,
    howToFix: phone ? null : canSaveNumber ? ADD_IT : ASK_ADMIN,
  };
};

const last10 = (value) => String(value ?? "").replace(/\D/g, "").slice(-10);

/** True when another account already has this number (same last 10 digits) as its phone. */
export const numberTakenByOther = async (db, userId, normalized) => {
  const local = last10(normalized);
  if (local.length !== 10) return false;
  const rows = await db.user.findMany({
    where: { id: { not: userId }, OR: [{ phoneNumber: { contains: local } }, { phone: { contains: local } }] },
    select: { id: true, phoneNumber: true, phone: true },
    take: 20,
  });
  return (rows || []).some((row) => last10(row.phoneNumber) === local || last10(row.phone) === local);
};

const defaultDb = async () => (await import("../lib/prisma.js")).prisma;

/** The two handlers, with the database injectable for tests. */
export const createPmAlertSetupHandlers = ({ getDb = defaultDb, logger = console } = {}) => {
  const loadViewer = async (db, req) => {
    const id = req.user?.id || req.user?.sub || null;
    if (!id) throw new AppError("Authentication required", 401);
    const user = await db.user.findUnique({ where: { id: String(id) }, select: USER_SELECT });
    if (!user) throw new AppError("User not found", 404);
    return user;
  };

  const getAlertSetup = asyncHandler(async (req, res) => {
    const db = await getDb();
    const user = await loadViewer(db, req);
    res.json({ data: alertSetupOf(user) });
  });

  const updateWhatsapp = asyncHandler(async (req, res) => {
    const db = await getDb();
    const user = await loadViewer(db, req);
    if (!canSaveOwnNumber(user)) {
      return res.status(403).json({ message: `${ASK_ADMIN}.`, data: alertSetupOf(user).whatsapp });
    }
    const normalized = normalizeIndianMobile(req.body?.phone);
    if (!normalized) throw new AppError("Enter an Indian mobile number: +91 and 10 digits, for example +91 98765 43210.", 400);
    if (await numberTakenByOther(db, user.id, normalized)) {
      throw new AppError("This number is already used by another account. Ask an admin to check it.", 409);
    }
    const saved = await db.user.update({ where: { id: user.id }, data: { phoneNumber: normalized, phone: normalized }, select: USER_SELECT });
    const masked = maskPhone(phoneOf(saved));
    logger.info?.(`[PM alerts] WhatsApp number saved for user ${user.id} (${masked}).`);
    res.json({ data: { hasNumber: Boolean(masked), masked: masked || null }, message: "Saved. Project alerts will come to this WhatsApp number." });
  });

  return { getAlertSetup, updateWhatsapp };
};

export const { getAlertSetup, updateWhatsapp } = createPmAlertSetupHandlers();
