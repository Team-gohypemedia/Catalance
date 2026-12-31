// The website's login token (issueAccessToken in modules/users/user.service.js), read and checked
// the same way everywhere: the API (middlewares/require-auth.js) and the live chat sockets
// (lib/socket-identity.js).
import jwt from "jsonwebtoken";

/** "Bearer <token>" → "<token>"; null when there is no header or it is not a Bearer header. */
export const readBearerToken = (authorization = "") => {
  const header = typeof authorization === "string" ? authorization : "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() || null : null;
};

/**
 * jwt.verify with the app secret. Throws when the token is invalid or expired.
 * → { payload, userId }: userId = payload.sub || payload.id || null.
 */
export const verifyAccessToken = (token, secret) => {
  const payload = jwt.verify(token, secret);
  return { payload, userId: payload?.sub || payload?.id || null };
};
