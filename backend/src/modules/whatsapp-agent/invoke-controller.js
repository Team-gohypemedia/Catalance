// Runs an existing Express controller (asyncHandler-wrapped) in-process with a synthetic request,
// so the WhatsApp agent goes through EXACTLY the same business rules as the website (validation,
// pricing conversion, duplicate checks, notifications) without copying or modifying that code.

/**
 * @param {Function} handler  (req, res, next) controller
 * @param {{ user: {id:string, role?:string, email?:string}, body?: object, params?: object, query?: object, schema?: import("zod").ZodTypeAny }} input
 * @returns {Promise<{ status: number, body: any }>} rejects with the controller's error (AppError has statusCode)
 */
export const invokeController = (handler, { user, body = {}, params = {}, query = {}, schema = null }) =>
  new Promise((resolve, reject) => {
    if (schema) {
      try {
        // Same check validateResource middleware does (it also does not replace req.body).
        schema.parse({ body, params, query });
      } catch (error) {
        const issues = Array.isArray(error?.issues) ? error.issues : [];
        const detail = issues.map((issue) => `${(issue.path || []).join(".")}: ${issue.message}`).join("; ");
        const validationError = new Error(detail || "Validation failed");
        validationError.statusCode = 400;
        reject(validationError);
        return;
      }
    }

    const req = {
      user: { ...user, id: user.id, sub: user.id },
      body,
      params,
      query,
      headers: {},
      ip: "whatsapp-agent",
      get: () => undefined,
    };
    let statusCode = 200;
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve({ status: statusCode, body: payload });
    };
    const res = {
      status(code) {
        statusCode = code;
        return res;
      },
      json: finish,
      send: finish,
      sendStatus(code) {
        statusCode = code;
        finish(null);
        return res;
      },
      setHeader() {
        return res;
      },
    };
    const next = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve({ status: statusCode, body: null });
    };
    try {
      handler(req, res, next);
    } catch (error) {
      next(error);
    }
  });
