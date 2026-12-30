import test from "node:test";
import assert from "node:assert/strict";
import { Router } from "express";
import { createProjectRefundsRouter } from "../refund-router.js";
import { RefundError } from "../refund-service.js";
import { createSalesPaymentsRouter } from "../../../whatsapp-agent/sales/payments-router.js";
import { silentLogger } from "./refund-fakes.helper.mjs";

const mockRes = () => {
  const res = { statusCode: 200, headers: {}, body: undefined };
  res.status = (code) => ((res.statusCode = code), res);
  res.set = (key, value) => ((res.headers[String(key).toLowerCase()] = value), res);
  res.type = () => res;
  return res;
};

const run = (handler, { method, url, headers = {}, body = undefined, user = { sub: "admin_1" } }) =>
  new Promise((resolve, reject) => {
    const res = mockRes();
    for (const key of ["json", "send"]) {
      res[key] = (payload) => {
        res.body = payload;
        resolve(res);
        return res;
      };
    }
    const req = { method, url, originalUrl: url, headers, body, query: {}, user, get: (name) => headers[String(name).toLowerCase()] };
    handler(req, res, (error) => (error ? reject(error) : resolve({ ...res, next: true })));
  });

const mount = (options) => {
  const parent = Router();
  parent.use("/:id/refunds", createProjectRefundsRouter({ requireAuth: (_req, _res, next) => next(), logger: silentLogger, ...options }));
  return parent;
};

test("refund routes: project id from the parent path, the signed-in user, no-store; errors mapped, 500 hides details", async () => {
  const seen = [];
  const service = {
    getOverview: async (input) => (seen.push(["get", input]), { project: { id: input.projectId } }),
    syncProject: async (input) => (seen.push(["sync", input]), { synced: true }),
    createRefund: async (input) => {
      seen.push(["create", input]);
      if (input.input.boom) throw new Error("db password leaked here");
      if (input.input.bad) throw new RefundError("OVER_REFUND", "You can refund at most ₹100 on this payment.", 409);
      return { refund: { id: "rf_1", status: "PROCESSED" }, replay: Boolean(input.input.again) };
    },
  };
  const router = mount({ getService: async () => service });

  const got = await run(router, { method: "GET", url: "/p1/refunds" });
  assert.equal(got.statusCode, 200);
  assert.equal(got.headers["cache-control"], "no-store");
  assert.deepEqual(got.body, { data: { project: { id: "p1" } } });
  assert.deepEqual(seen[0], ["get", { projectId: "p1", userId: "admin_1" }]);

  const created = await run(router, { method: "POST", url: "/p1/refunds", body: { paymentKey: "WEBSITE:pay_1" } });
  assert.equal(created.statusCode, 201);
  assert.deepEqual(created.body.data.refund, { id: "rf_1", status: "PROCESSED" });
  assert.deepEqual(created.body.data.overview, { project: { id: "p1" } });
  const replay = await run(router, { method: "POST", url: "/p1/refunds", body: { again: true } });
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.body.data.replay, true);

  const refused = await run(router, { method: "POST", url: "/p1/refunds", body: { bad: true } });
  assert.equal(refused.statusCode, 409);
  assert.deepEqual(refused.body, { message: "You can refund at most ₹100 on this payment.", code: "OVER_REFUND" });
  const crashed = await run(router, { method: "POST", url: "/p1/refunds", body: { boom: true } });
  assert.equal(crashed.statusCode, 500);
  assert.doesNotMatch(JSON.stringify(crashed.body), /password/);

  const synced = await run(router, { method: "POST", url: "/p1/refunds/sync", body: {} });
  assert.deepEqual(synced.body, { data: { synced: true } });

  const notReady = mount({ getService: async () => Promise.reject(new RefundError("NOT_READY", "Refunds need the latest database update on the server.", 503)) });
  const down = await run(notReady, { method: "GET", url: "/p1/refunds" });
  assert.equal(down.statusCode, 503);
});

test("refund routes need sign-in (requireAuth runs first)", async () => {
  const router = Router();
  router.use(
    "/:id/refunds",
    createProjectRefundsRouter({
      getService: async () => assert.fail("service must not load"),
      requireAuth: (_req, res) => res.status(401).json({ message: "Authentication required" }),
      logger: silentLogger,
    })
  );
  const denied = await run(router, { method: "GET", url: "/p1/refunds" });
  assert.equal(denied.statusCode, 401);
});

test("Razorpay webhook: refund.* events also go to project refunds (after the sales check); a failure asks Razorpay to retry", async () => {
  const forwarded = [];
  let refundAnswer = { ok: true };
  const service = {
    handleWebhook: async ({ rawBody }) => {
      const event = JSON.parse(rawBody.toString()).event;
      return event.startsWith("refund.") ? { ok: true, event, handled: false, reason: "ignored_event" } : { ok: true, event, handled: true };
    },
  };
  const router = createSalesPaymentsRouter({
    getService: async () => service,
    webhookSecret: () => "secret",
    projectRefundWebhook: async (input) => {
      forwarded.push(input);
      if (refundAnswer === "throw") throw new Error("Refunds need the latest database update on the server.");
      return refundAnswer;
    },
    logger: silentLogger,
  });
  const send = (event) => run(router, { method: "POST", url: "/webhook", body: Buffer.from(JSON.stringify({ event })), headers: { "x-razorpay-signature": "sig" } });

  assert.equal((await send("payment_link.paid")).statusCode, 200);
  assert.equal(forwarded.length, 0, "payment events stay with the sales flow only");
  assert.equal((await send("refund.processed")).statusCode, 200);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].signature, "sig");
  assert.ok(Buffer.isBuffer(forwarded[0].rawBody));
  refundAnswer = { ok: false, reason: "error" };
  assert.equal((await send("refund.failed")).statusCode, 500, "a handling error: Razorpay retries");
  refundAnswer = "throw";
  assert.equal((await send("refund.failed")).statusCode, 200, "refunds not set up: the sales webhook keeps answering 200");
  refundAnswer = { ok: true, handled: false, reason: "unknown_refund" };
  assert.equal((await send("refund.processed")).statusCode, 200);
});
