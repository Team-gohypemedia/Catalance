import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {
  buildCapiRequestBody,
  buildCapiUrl,
  buildFbcFromFbclid,
  buildPurchaseEventId,
  buildRequestContext,
  buildServerEvent,
  hashEmail,
  hashPhone,
  normalizeEmail,
  normalizePhone,
  sha256
} from "../meta-capi-payload.js";

const hex = (value) => crypto.createHash("sha256").update(value).digest("hex");

test("sha256 produces lowercase hex", () => {
  assert.equal(sha256("abc"), hex("abc"));
  assert.match(sha256("abc"), /^[a-f0-9]{64}$/);
});

test("emails are trimmed + lowercased before hashing; placeholders dropped", () => {
  assert.equal(normalizeEmail("  John.Doe@Example.COM "), "john.doe@example.com");
  assert.equal(hashEmail("  John.Doe@Example.COM "), hex("john.doe@example.com"));
  assert.equal(hashEmail("phone-919876543210@phone.catalance.local"), null);
  assert.equal(hashEmail("not-an-email"), null);
});

test("phones are digits-only with country code (India default)", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "919876543210");
  assert.equal(normalizePhone("09876543210"), "919876543210");
  assert.equal(normalizePhone("9876543210"), "919876543210");
  assert.equal(normalizePhone("+1 (650) 555-1234"), "16505551234");
  assert.equal(hashPhone("98765 43210"), hex("919876543210"));
  assert.equal(normalizePhone("123"), "");
});

test("already-hashed values are not double hashed", () => {
  const hashed = hex("john@example.com");
  assert.equal(hashEmail(hashed.toUpperCase()), null); // not an email, upper-case is not a valid hash
  assert.equal(hashPhone(""), null);
});

test("request context: IP from x-forwarded-for, UA, fbp/fbc from body or cookies", () => {
  const req = {
    headers: {
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
      "user-agent": "Mozilla/5.0 Test",
      cookie: "_fbp=fb.1.1700000000000.123456789; other=1",
      referer: "https://catalance.in/service"
    },
    ip: "10.0.0.1"
  };
  const context = buildRequestContext(req, { fbclid: "AbC_123" });
  assert.equal(context.clientIpAddress, "203.0.113.7");
  assert.equal(context.clientUserAgent, "Mozilla/5.0 Test");
  assert.equal(context.fbp, "fb.1.1700000000000.123456789");
  assert.match(context.fbc, /^fb\.1\.\d+\.AbC_123$/);
  assert.equal(context.eventSourceUrl, "https://catalance.in/service");

  const withBody = buildRequestContext(req, {
    fbp: "fb.1.1.999",
    fbc: "fb.1.2.click",
    eventSourceUrl: "javascript:alert(1)"
  });
  assert.equal(withBody.fbp, "fb.1.1.999");
  assert.equal(withBody.fbc, "fb.1.2.click");
  assert.equal(withBody.eventSourceUrl, "https://catalance.in/service");
});

test("fbc from fbclid follows fb.1.<ms>.<fbclid>", () => {
  assert.equal(buildFbcFromFbclid("xyz", 1700000000000), "fb.1.1700000000000.xyz");
  assert.equal(buildFbcFromFbclid("bad value<script>"), null);
});

test("Purchase event payload: hashed user data, unhashed IP/UA/fbp, value+currency", () => {
  const event = buildServerEvent({
    eventName: "Purchase",
    eventId: buildPurchaseEventId("pay_ABC123"),
    eventTime: 1763028000,
    user: { email: "Client@Example.com", phone: "9876543210", externalId: "user_1" },
    context: {
      clientIpAddress: "203.0.113.7",
      clientUserAgent: "UA",
      fbp: "fb.1.1.1",
      fbc: null,
      eventSourceUrl: "https://catalance.in/client/proposal"
    },
    custom: { value: 11800, currency: "inr", contentIds: ["proj_1"] }
  });

  assert.deepEqual(event, {
    event_name: "Purchase",
    event_time: 1763028000,
    action_source: "website",
    event_id: "purchase_pay_ABC123",
    event_source_url: "https://catalance.in/client/proposal",
    user_data: {
      em: [hex("client@example.com")],
      ph: [hex("919876543210")],
      external_id: [hex("user_1")],
      client_ip_address: "203.0.113.7",
      client_user_agent: "UA",
      fbp: "fb.1.1.1"
    },
    custom_data: {
      value: 11800,
      currency: "INR",
      content_ids: ["proj_1"],
      content_type: "product"
    }
  });
});

test("Lead event without user data still carries context; unknown events rejected", () => {
  const event = buildServerEvent({
    eventName: "Lead",
    eventId: "lead_abc12345",
    context: { clientIpAddress: "1.2.3.4", clientUserAgent: "UA" }
  });
  assert.equal(event.event_name, "Lead");
  assert.equal(event.event_id, "lead_abc12345");
  assert.deepEqual(event.user_data, { client_ip_address: "1.2.3.4", client_user_agent: "UA" });
  assert.equal(event.custom_data, undefined);
  assert.equal(typeof event.event_time, "number");

  assert.throws(() => buildServerEvent({ eventName: "AddToCart" }), /Unsupported/);
});

test("request body + URL", () => {
  const body = buildCapiRequestBody({
    events: [{ event_name: "Lead" }],
    accessToken: "token",
    testEventCode: "TEST123"
  });
  assert.deepEqual(body, {
    data: [{ event_name: "Lead" }],
    test_event_code: "TEST123",
    access_token: "token"
  });
  assert.equal(
    buildCapiUrl({ pixelId: "1603598261185095", graphVersion: "21.0" }),
    "https://graph.facebook.com/v21.0/1603598261185095/events"
  );
});

test("purchase event id is deterministic per Razorpay payment (dedup on retries)", () => {
  assert.equal(buildPurchaseEventId("pay_X1"), buildPurchaseEventId("pay_X1"));
  assert.equal(buildPurchaseEventId(""), null);
});
