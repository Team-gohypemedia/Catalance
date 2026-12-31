import { env } from "../config/env.js";
import { readBearerToken, verifyAccessToken } from "../lib/access-token.js";
import { AppError } from "../utils/app-error.js";

export const requireAuth = (req, _res, next) => {
  const token = readBearerToken(req.headers.authorization || "");

  if (!token) {
    return next(new AppError("Authentication required", 401));
  }

  try {
    const { payload, userId: resolvedUserId } = verifyAccessToken(token, env.JWT_SECRET);
    req.user = {
      ...payload,
      id: resolvedUserId,
      sub: resolvedUserId
    };
    return next();
  } catch (error) {
    return next(new AppError("Invalid or expired token", 401));
  }
};
