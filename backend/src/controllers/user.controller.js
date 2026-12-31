import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { extractClientIp } from "../lib/meta-capi-payload.js";
import { AppError } from "../utils/app-error.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  createUser,
  listUsers,
  deleteUserService,
  getUserById,
  isFreelancerUsernameAvailable
} from "../modules/users/user.service.js";
import { usernameAvailabilitySchema } from "../modules/users/user.schema.js";
import { searchFreelancersByName } from "../services/freelancer-search.service.js";

// Staff: may read the full user list (with contact details) and use staff tools such as the AI SOP writer.
export const STAFF_ROLES = Object.freeze(["ADMIN", "SUBADMIN", "PROJECT_MANAGER"]);

const loadRoleRecord = (userId) =>
  prisma.user.findUnique({
    where: { id: String(userId) },
    select: { id: true, role: true, roles: true, status: true }
  });

/** The primary role plus the extra roles of a user row, upper case. */
export const collectUserRoles = (record) => {
  const roles = new Set();
  if (!record) return roles;
  const primary = String(record.role || "").trim().toUpperCase();
  if (primary) roles.add(primary);
  for (const entry of Array.isArray(record.roles) ? record.roles : []) {
    const role = String(entry || "").trim().toUpperCase();
    if (role) roles.add(role);
  }
  return roles;
};

export const hasAnyRole = (record, allowedRoles = []) => {
  const roles = collectUserRoles(record);
  return allowedRoles.some((role) => roles.has(String(role).toUpperCase()));
};

/**
 * Express guard, after requireAuth: lets the request through only when the user, read from the
 * database (not the token), has one of allowedRoles and is not suspended.
 */
export const createRoleGuard = (allowedRoles, { loadUser = loadRoleRecord } = {}) => {
  const allowed = [...allowedRoles];
  return async (req, _res, next) => {
    try {
      const userId = req.user?.id || req.user?.sub;
      if (!userId) throw new AppError("Authentication required", 401);
      const record = await loadUser(userId);
      if (!record || record.status === "SUSPENDED" || !hasAnyRole(record, allowed)) {
        throw new AppError("Access denied", 403);
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
};

export const requireStaffAccess = createRoleGuard(STAFF_ROLES);

export const getUsers = asyncHandler(async (req, res) => {
  const filters = req.query;
  const users = await listUsers(filters);
  res.json({ data: users });
});

export const createUserHandler = asyncHandler(async (req, res) => {
  const payload = req.body;
  const user = await createUser(payload);
  res.status(201).json({ data: user });
});

export const deleteMeHandler = asyncHandler(async (req, res) => {
  const user = req.user;
  if (!user || !user.id || !user.email) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  
  await deleteUserService(user.id, user.email);
  
  res.json({ message: "Account deleted successfully" });
});

// Contact details stay with the user themself and staff; other signed-in users (a client opening an
// expert's profile) get the profile without them.
const CONTACT_FIELDS = ["email", "phone", "phoneNumber", "fcmToken"];

export const withoutContactFields = (user) => {
  if (!user || typeof user !== "object") return user;
  const copy = { ...user };
  for (const field of CONTACT_FIELDS) delete copy[field];
  return copy;
};

export const createGetUserByIdHandler = ({ loadUser = getUserById, loadViewer = loadRoleRecord } = {}) =>
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const viewerId = req.user?.id || req.user?.sub;
    const user = await loadUser(id);
    if (viewerId && String(viewerId) === String(user?.id ?? id)) {
      return res.json({ data: user });
    }
    const viewer = viewerId ? await loadViewer(viewerId) : null;
    const isStaff = Boolean(viewer) && viewer.status !== "SUSPENDED" && hasAnyRole(viewer, STAFF_ROLES);
    return res.json({ data: isStaff ? user : withoutContactFields(user) });
  });

export const getUserByIdHandler = createGetUserByIdHandler();

// Public username check for the onboarding screens: answers only { available }, never user data.
// Best-effort per-IP limit (per process), like the tracking endpoint.
const USERNAME_CHECK_WINDOW_MS = 10 * 60 * 1000;
const USERNAME_CHECK_MAX = 120;

export const createRateLimiter = ({ limit, windowMs, now = () => Date.now() }) => {
  const hits = new Map();
  return (key) => {
    const t = now();
    const entry = hits.get(key);
    if (!entry || t >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: t + windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (t >= v.resetAt) hits.delete(k);
      }
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
};

// Who is asking, if anyone: a missing or expired token is not an error here (the screen only wants
// to leave the person's own username out of the check).
const readOptionalViewerId = (req) => {
  const header = String(req.headers?.authorization || "");
  if (!header.startsWith("Bearer ")) return null;
  try {
    const payload = jwt.verify(header.slice(7).trim(), env.JWT_SECRET);
    return payload?.sub || payload?.id || null;
  } catch {
    return null;
  }
};

export const createUsernameAvailabilityHandler = ({
  checkAvailable = isFreelancerUsernameAvailable,
  allow = createRateLimiter({ limit: USERNAME_CHECK_MAX, windowMs: USERNAME_CHECK_WINDOW_MS }),
  readViewerId = readOptionalViewerId
} = {}) =>
  asyncHandler(async (req, res) => {
    if (!allow(extractClientIp(req) || "unknown")) {
      return res.status(429).json({ message: "Too many username checks. Please wait a few minutes and try again." });
    }
    const { username } = usernameAvailabilitySchema.shape.query.parse(req.query || {});
    const available = await checkAvailable({ username, excludeUserId: readViewerId(req) });
    return res.json({ available: available === true });
  });

export const checkUsernameAvailabilityHandler = createUsernameAvailabilityHandler();

export const searchFreelancersHandler = asyncHandler(async (req, res) => {
  const freelancers = await searchFreelancersByName({
    query: req.query.q,
    limit: req.query.limit,
    excludeUserId: req.user?.id
  });
  res.json({ data: freelancers });
});
