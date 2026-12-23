// Part E: Talk to an expert (wa.me link + prefill, alerts, 10 min dedupe), ₹30,000+ alert, business hours.
// Fake notify, memory lead store, fixed clock. No real WhatsApp/email.
import test from "node:test";
import assert from "node:assert/strict";
import { createHandoff, createRealNotify, isBusinessHoursAt, isQuietHoursAt, loadAnswers, formatPhone, proposalRef } from "../handoff.js";
import { createMemoryLeadStore } from "../lead-store.js";

const IST = (iso) => new Date(`${iso}+05:30`); // wall-clock IST → Date
const makeClock = (iso = "2026-12-23T12:00:00") => {
  let t = IST(iso).getTime();
  return { now: () => t, advance: (ms) => (t += ms), set: (value) => (t = IST(value).getTime()) };
};
const makeNotify = () => {
  const sent = { whatsapp: [], email: [], admin: [] };
  return {
    sent,
    notify: {
      whatsappTemplate: async (msg) => sent.whatsapp.push(msg),
      email: async (msg) => sent.email.push(msg),
      adminHandoff: async (msg) => sent.admin.push(msg),
    },
  };
};
const settingsWith = (talk = null) => ({ get: async (key) => (key === "talk_to_expert" ? talk : null) });
const normalize = (s) => s.replace(/[’‘]/g, "'");

const seedLead = async (store, extra = {}) => {
  const lead = await store.ensure("919876543210", { displayName: "Priya Sharma", language: "en" });
  return store.update(lead.id, {
    projectId: "cmproj00000000000abc123",
    amount: 18000,
    brief: { services: ["website"], business: "restaurant", businessText: "cafe", businessName: "Brew Point", city: "Delhi" },
    options: { scenario: "Business website, 5 to 8 pages", recommended: { price: 22000 } },
    referral: { headline: "Get your cafe online", source_url: "https://fb.me/ad123", source_id: "123", ctwa_clid: "clid" },
    ...extra,
  });
};

test("talkLink: wa.me to the default +91 84477 88703 with the details typed, URL-encoded", async () => {
  const store = createMemoryLeadStore();
  const lead = await seedLead(store);
  const handoff = createHandoff({ settings: null, leadStore: store, notify: {}, frontendUrl: "https://catalance.in" });
  const { url, text } = await handoff.talkLink({ lead, project: { id: lead.projectId } });
  assert.ok(url.startsWith("https://wa.me/918447788703?text="), url);
  assert.equal(decodeURIComponent(url.split("?text=")[1]), text);
  assert.ok(!/[\s&#]/.test(url.split("?text=")[1]), "query value is encoded");
  assert.equal(proposalRef(lead.projectId), "ABC123");
  assert.match(text, /ABC123/);
  assert.match(text, /Brew Point/);
  assert.match(text, /₹18,000/);
  assert.match(normalize(text), /talk to an expert/i);
  if ((await loadAnswers()) === null) {
    // Part B's answers.js not present: the spec's English text word for word.
    assert.equal(text, "Hi, my Catalance proposal ABC123: Brew Point website, ₹18,000. I'd like to talk to an expert.");
  }
});

test("talkLink: number from admin settings; no amount yet → no empty ₹", async () => {
  const store = createMemoryLeadStore();
  const lead = await seedLead(store, { amount: null, options: null, projectId: null });
  const handoff = createHandoff({ settings: settingsWith({ number: "+91 99999-00000" }), leadStore: store, notify: {} });
  const { url, text } = await handoff.talkLink({ lead });
  assert.ok(url.startsWith("https://wa.me/919999900000?text="));
  assert.ok(!/₹\s*[.,]/.test(text) && !/₹$/.test(text), text);
  assert.match(text, new RegExp(proposalRef(lead.id)));
});

test("talkToExpert: alerts every WhatsApp number (template, one line) and email with all details; sets talkToExpertAt", async () => {
  const store = createMemoryLeadStore();
  const clock = makeClock("2026-12-23T12:00:00"); // Wednesday noon IST
  const lead = await seedLead(store);
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({
    settings: settingsWith({ alertWhatsapp: ["918447788703", "919000000001"], alertEmails: ["gourav@example.com"] }),
    leadStore: store,
    notify,
    frontendUrl: "https://catalance.in",
    now: clock.now,
  });
  const out = await handoff.talkToExpert({ lead, project: { id: lead.projectId }, reason: "typed" });
  assert.equal(out.outsideHours, false);
  assert.equal(out.alerted, true);
  assert.ok(out.url.startsWith("https://wa.me/918447788703?text="));
  assert.deepEqual(sent.whatsapp.map((m) => m.to), ["918447788703", "919000000001"]);
  const message = sent.whatsapp[0].message;
  assert.ok(!/\n/.test(message), "template parameters cannot contain new lines");
  for (const part of ["Priya Sharma", "+91 98765 43210", "website", "Business website, 5 to 8 pages", "Brew Point", "Delhi", "₹18,000 + GST", "https://catalance.in/admin/projects/cmproj00000000000abc123", "Get your cafe online", "https://fb.me/ad123"]) {
    assert.ok(message.includes(part), `WhatsApp alert has ${part}`);
  }
  assert.equal(sent.whatsapp[0].link, "/admin/projects/cmproj00000000000abc123");
  assert.equal(sent.email.length, 1);
  assert.equal(sent.email[0].to, "gourav@example.com");
  assert.match(sent.email[0].text, /What they need: .*website/i);
  assert.match(sent.email[0].text, /Proposal \(website\): https:\/\/catalance\.in\/client\/proposal\?projectId=/);
  assert.match(sent.email[0].html, /<table>/);
  assert.equal(sent.admin.length, 0, "emails configured: no in-app fallback");
  const saved = await store.getById(lead.id);
  assert.equal(new Date(saved.talkToExpertAt).getTime(), clock.now());
  assert.equal((await store.listEvents(lead.id, { type: "talk_to_expert" })).length, 1);
});

test("talkToExpert: deduped for 10 minutes, alerts again after; no alert emails → admin in-app fallback", async () => {
  const store = createMemoryLeadStore();
  const clock = makeClock("2026-12-23T12:00:00");
  const lead = await seedLead(store);
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({ settings: null, leadStore: store, notify, now: clock.now });
  assert.equal((await handoff.talkToExpert({ lead })).alerted, true);
  clock.advance(9 * 60 * 1000);
  const again = await handoff.talkToExpert({ lead, reason: "typed" });
  assert.equal(again.alerted, false);
  assert.ok(again.url.startsWith("https://wa.me/918447788703"), "the link still works");
  assert.equal(sent.whatsapp.length, 1, "default alert number once");
  assert.equal(sent.admin.length, 1, "no alertEmails → existing admin handoff notification");
  assert.equal(sent.admin[0].phone, "919876543210");
  clock.advance(2 * 60 * 1000);
  assert.equal((await handoff.talkToExpert({ lead })).alerted, true);
  assert.equal(sent.whatsapp.length, 2);
});

test("talkToExpert: outside Mon–Sat 9–21 IST is flagged (flow adds 'Our team replies after 9am')", async () => {
  const store = createMemoryLeadStore();
  const clock = makeClock("2026-12-23T22:15:00");
  const lead = await seedLead(store);
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({ settings: null, leadStore: store, notify, now: clock.now });
  const out = await handoff.talkToExpert({ lead });
  assert.equal(out.outsideHours, true);
  assert.match(sent.whatsapp[0].message, /outside Mon to Sat/);
});

test("alertHighValue: once per lead at ≥ ₹30,000; never below", async () => {
  const store = createMemoryLeadStore();
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({ settings: null, leadStore: store, notify, now: () => IST("2026-12-23T12:00:00").getTime() });
  const small = await seedLead(store, { amount: 29999 });
  assert.equal(await handoff.alertHighValue({ lead: small, amount: 29999 }), false);
  const other = await store.ensure("919800000077", { displayName: "Rahul" });
  const big = await store.update(other.id, { amount: 30000, projectId: "p_big", brief: { services: ["app"], business: "clinic" } });
  assert.equal(await handoff.alertHighValue({ lead: big, project: { id: "p_big" }, amount: 30000 }), true);
  assert.equal(await handoff.alertHighValue({ lead: big, project: { id: "p_big" }, amount: 30000 }), false);
  assert.equal(await handoff.alertHighValue({ lead: await store.getById(big.id), amount: 45000 }), false);
  assert.equal(sent.whatsapp.length, 1);
  assert.match(sent.whatsapp[0].title, /30,000\+/);
  assert.ok((await store.getById(big.id)).highValueAlertAt);
  const custom = createHandoff({ settings: settingsWith({ highValueThreshold: 20000 }), leadStore: store, notify, now: () => 0 });
  assert.equal(await custom.alertHighValue({ lead: await store.getById(small.id), amount: 29999 }), true);
});

test("alertTeam: sends to the recipients and records a lead event", async () => {
  const store = createMemoryLeadStore();
  const lead = await seedLead(store);
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({ settings: settingsWith({ alertEmails: ["ops@example.com"] }), leadStore: store, notify });
  await handoff.alertTeam({ lead, project: { id: lead.projectId }, subject: "No expert accepted in 24 hours", details: "Sent to 2 more experts.\nSkipped 1." });
  assert.equal(sent.whatsapp[0].title, "No expert accepted in 24 hours");
  assert.ok(!/\n/.test(sent.whatsapp[0].message));
  assert.match(sent.email[0].text, /Details: Sent to 2 more experts/);
  assert.equal((await store.listEvents(lead.id, { type: "team_alert" })).length, 1);
});

test("business hours: Mon–Sat 9:00–21:00 IST; quiet hours 21:00–9:00 every day", () => {
  const cases = [
    ["2026-12-21T09:00:00", true], // Monday 9:00
    ["2026-12-21T08:59:00", false],
    ["2026-12-26T20:59:00", true], // Saturday
    ["2026-12-26T21:00:00", false],
    ["2026-12-27T12:00:00", false], // Sunday
    ["2026-12-23T12:00:00", true],
  ];
  for (const [iso, expected] of cases) assert.equal(isBusinessHoursAt(IST(iso)), expected, iso);
  const handoff = createHandoff({ leadStore: createMemoryLeadStore(), now: () => IST("2026-12-27T12:00:00").getTime() });
  assert.equal(handoff.isBusinessHours(), false);
  assert.equal(handoff.isBusinessHours(IST("2026-12-28T10:00:00")), true);
  assert.equal(isQuietHoursAt(IST("2026-12-23T21:00:00")), true);
  assert.equal(isQuietHoursAt(IST("2026-12-24T08:59:00")), true);
  assert.equal(isQuietHoursAt(IST("2026-12-24T09:00:00")), false);
});

test("formatPhone and createRealNotify shape (no real calls made)", () => {
  assert.equal(formatPhone("918447788703"), "+91 84477 88703");
  const real = createRealNotify();
  assert.equal(typeof real.whatsappTemplate, "function");
  assert.equal(typeof real.email, "function");
  assert.equal(typeof real.adminHandoff, "function");
});
