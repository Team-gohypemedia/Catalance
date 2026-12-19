import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { buildButtons, buildList, buildCtaUrl, buildText, describeMessage, LIMITS, formatInr } from "../whatsapp-payloads.js";
import { shouldRouteToWhatsappAgent, parseAllowlist, resolveAgentModel } from "../config.js";
import { signMagicLinkToken, verifyMagicLinkToken, sanitizeRedirectPath, buildMagicLinkUrl } from "../magic-link.js";
import { parseToolCall, CLIENT_TOOLS, FREELANCER_TOOLS } from "../tools.js";
import { invokeController } from "../invoke-controller.js";

const SECRET = "x".repeat(40);

test("buttons: max 3, titles clamped to 20 chars, duplicate ids dropped, body clamped", () => {
  const message = buildButtons({
    body: "b".repeat(2000),
    buttons: [
      { id: "a", title: "A very very long button title here" },
      { id: "a", title: "dup" },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
      { id: "d", title: "D" },
    ],
  });
  const buttons = message.interactive.action.buttons;
  assert.equal(message.interactive.type, "button");
  assert.equal(buttons.length, 3);
  assert.deepEqual(buttons.map((b) => b.reply.id), ["a", "b", "c"]);
  for (const button of buttons) assert.ok(button.reply.title.length <= LIMITS.REPLY_BUTTON_TITLE);
  assert.ok(message.interactive.body.text.length <= LIMITS.INTERACTIVE_BODY);
});

test("buttons with no valid buttons fall back to text", () => {
  assert.equal(buildButtons({ body: "hi", buttons: [] }).type, "text");
});

test("list: max 10 rows, row title 24, description 72, button 20", () => {
  const rows = Array.from({ length: 14 }, (_, i) => ({ id: `r${i}`, title: `Freelancer with a really long name ${i}`, description: "d".repeat(200) }));
  const message = buildList({ body: "pick", buttonText: "View all the freelancers now", rows });
  const section = message.interactive.action.sections[0];
  assert.equal(section.rows.length, 10);
  for (const row of section.rows) {
    assert.ok(row.title.length <= LIMITS.LIST_ROW_TITLE);
    assert.ok(row.description.length <= LIMITS.LIST_ROW_DESCRIPTION);
  }
  assert.ok(message.interactive.action.button.length <= LIMITS.LIST_BUTTON_TEXT);
});

test("cta_url only for https links; display text clamped", () => {
  const ok = buildCtaUrl({ body: "go", displayText: "Open the Catalance website now", url: "https://catalance.in/wa/continue?token=abc" });
  assert.equal(ok.interactive.type, "cta_url");
  assert.ok(ok.interactive.action.parameters.display_text.length <= LIMITS.CTA_DISPLAY_TEXT);
  assert.equal(buildCtaUrl({ body: "go", url: "javascript:alert(1)" }).type, "text");
});

test("describeMessage and formatInr", () => {
  assert.equal(describeMessage(buildText("hello")), "hello");
  assert.match(describeMessage(buildButtons({ body: "q", buttons: [{ id: "x", title: "Yes" }] })), /\[Yes\]/);
  assert.equal(formatInr(150000), "₹1,50,000");
  assert.equal(formatInr(null), "Not set");
});

test("routing gate: off by default, on when enabled, allowlist by last 10 digits", () => {
  assert.equal(shouldRouteToWhatsappAgent("919876543210", {}), false);
  assert.equal(shouldRouteToWhatsappAgent("919876543210", { WHATSAPP_AI_AGENT_ENABLED: "false" }), false);
  assert.equal(shouldRouteToWhatsappAgent("919876543210", { WHATSAPP_AI_AGENT_ENABLED: "true" }), true);
  const env = { WHATSAPP_AI_AGENT_ENABLED: "TRUE", WHATSAPP_AI_AGENT_ALLOWLIST: "+91 98765 43210, 9123456789" };
  assert.equal(shouldRouteToWhatsappAgent("919876543210", env), true);
  assert.equal(shouldRouteToWhatsappAgent("919123456789", env), true);
  assert.equal(shouldRouteToWhatsappAgent("919000000000", env), false);
  assert.deepEqual(parseAllowlist("123, 919876543210"), ["9876543210"]);
});

test("model guard mirrors the old bot", () => {
  assert.equal(resolveAgentModel({ OPENROUTER_MODEL: "openai/gpt-5.1" }), "openai/gpt-4o-mini");
  assert.equal(resolveAgentModel({ OPENROUTER_MODEL: "anthropic/claude-x" }), "anthropic/claude-x");
  assert.equal(resolveAgentModel({ OPENROUTER_MODEL: "openai/gpt-5.1", WHATSAPP_AI_AGENT_MODEL: "m/x" }), "m/x");
});

test("magic link: round trip, wrong secret, expiry, and not usable as access token", () => {
  const { token, jti } = signMagicLinkToken({ userId: "user_1", phone: "+91 98765-43210", redirectTo: "/client/proposal", jwtSecret: SECRET });
  const payload = verifyMagicLinkToken(token, { jwtSecret: SECRET });
  assert.equal(payload.sub, "user_1");
  assert.equal(payload.jti, jti);
  assert.equal(payload.ph, "919876543210");
  assert.equal(payload.redirectTo, "/client/proposal");
  assert.throws(() => verifyMagicLinkToken(token, { jwtSecret: "y".repeat(40) }), (e) => e.code === "INVALID_TOKEN");
  // requireAuth verifies with JWT_SECRET itself: the magic token must fail there.
  assert.throws(() => jwt.verify(token, SECRET));
  const expired = signMagicLinkToken({ userId: "u", phone: "1", redirectTo: "/", jwtSecret: SECRET, ttlSeconds: -10 });
  assert.throws(() => verifyMagicLinkToken(expired.token, { jwtSecret: SECRET }), (e) => e.code === "INVALID_TOKEN");
  // An ordinary access token is not a magic link.
  const access = jwt.sign({ sub: "u", role: "CLIENT" }, SECRET);
  assert.throws(() => verifyMagicLinkToken(access, { jwtSecret: SECRET }));
});

test("redirect sanitizing blocks open redirects", () => {
  assert.equal(sanitizeRedirectPath("/client/project/abc"), "/client/project/abc");
  assert.equal(sanitizeRedirectPath("//evil.com"), "/");
  assert.equal(sanitizeRedirectPath("https://evil.com"), "/");
  assert.equal(sanitizeRedirectPath("/\\evil.com"), "/");
  assert.equal(buildMagicLinkUrl({ frontendUrl: "https://catalance.in/", token: "a b" }), "https://catalance.in/wa/continue?token=a%20b");
});

test("tool calls are validated", () => {
  const call = (name, args) => ({ id: "1", function: { name, arguments: JSON.stringify(args) } });
  assert.equal(parseToolCall(call("start_project", { service_id: "seo", summary: "Rank my cafe on Google" }), CLIENT_TOOLS).args.service_id, "seo");
  assert.equal(parseToolCall(call("start_project", { evil: 1 }), CLIENT_TOOLS).ok, false);
  assert.equal(parseToolCall(call("send_proposal_to_freelancer", {}), CLIENT_TOOLS).ok, false);
  assert.equal(parseToolCall(call("find_freelancers", {}), FREELANCER_TOOLS).ok, false, "client tool not allowed for freelancers");
  assert.equal(parseToolCall({ id: "1", function: { name: "show_menu", arguments: "{bad" } }, CLIENT_TOOLS).ok, false);
  assert.equal(parseToolCall(call("start_project", { service_id: null, summary: "A logo for my bakery" }), CLIENT_TOOLS).ok, true);
  for (const removed of ["update_project_draft", "review_draft", "generate_proposal"]) {
    assert.equal(parseToolCall(call(removed, {}), CLIENT_TOOLS).ok, false, `${removed} is no longer an LLM tool`);
  }
});

test("invokeController resolves json, rejects errors and schema failures", async () => {
  const ok = await invokeController((req, res) => res.status(201).json({ id: req.user.sub, body: req.body }), { user: { id: "u1" }, body: { a: 1 } });
  assert.deepEqual(ok, { status: 201, body: { id: "u1", body: { a: 1 } } });
  const failing = (req, res, next) => Promise.resolve().then(() => { const e = new Error("nope"); e.statusCode = 409; throw e; }).catch(next);
  await assert.rejects(invokeController(failing, { user: { id: "u1" } }), (e) => e.statusCode === 409);
  const schema = { parse() { const e = new Error("bad"); e.issues = [{ path: ["body", "title"], message: "Required" }]; throw e; } };
  await assert.rejects(invokeController(() => {}, { user: { id: "u1" }, schema }), (e) => e.statusCode === 400 && /body.title/.test(e.message));
});
