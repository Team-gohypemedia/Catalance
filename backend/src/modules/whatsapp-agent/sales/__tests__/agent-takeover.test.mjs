// With the sales flow on for a number, the old project questionnaire never starts or resumes for it:
// a known client's half-done form, Hire an expert (expert mode), an old service or answer button and
// the AI's start_project all open the sales flow. A lead who already paid keeps the old flow; with
// the switch off nothing changes.
import test from "node:test";
import assert from "node:assert/strict";

import { setupSales, makeUnderstander, PHONE, rowIds, allText } from "./flow-fakes.helper.mjs";

const client = { id: "u_9", fullName: "Meera Iyer", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };
const expert = { id: "u_8", fullName: "Arjun Rao", role: "FREELANCER", roles: ["FREELANCER"], phone: PHONE };

const halfDoneForm = (s, extra = {}) =>
  s.store.save({
    phone: PHONE,
    userId: client.id,
    mode: "client",
    step: "q_flow",
    state: {},
    draft: { serviceKey: "website_uiux", serviceName: "Web Development", flow: { serviceKey: "website_uiux", index: 2, answers: {} } },
    lastProjectId: null,
    ...extra,
  });

test("a known client with a half-done old form: 'Hi' opens the sales flow, not the old questions", async () => {
  const s = setupSales();
  s.platform.users.set(client.id, client);
  await halfDoneForm(s);
  const { out, result } = await s.say("hi");
  assert.equal(result.sales, true);
  assert.ok(rowIds(out.at(-1)).includes("ws_svc:website"), "the sales hello with the service list");
  assert.ok(await s.lead(), "a lead exists");
  const session = await s.store.load(PHONE);
  assert.equal(session.step, null, "the old form step is cleared");
});

test("a typed answer inside a half-done old form goes to the sales flow with that text", async () => {
  const understander = makeUnderstander({ "Need a website for my cafe Brew Point in Delhi": { fields: { services: ["website"], business: "restaurant", businessName: "Brew Point", city: "Delhi" } } });
  const s = setupSales({ understander });
  s.platform.users.set(client.id, client);
  await halfDoneForm(s);
  const { result } = await s.say("Need a website for my cafe Brew Point in Delhi");
  assert.equal(result.sales, true);
  assert.ok(understander.calls.some((c) => c.text === "Need a website for my cafe Brew Point in Delhi"));
  const lead = await s.lead();
  assert.deepEqual(lead.brief.services, ["website"]);
  assert.equal(lead.brief.businessName, "Brew Point");
});

test("inside a half-done old form, 'my projects' and 'menu' still go to the agent", async () => {
  const s = setupSales();
  s.platform.users.set(client.id, client);
  await halfDoneForm(s);
  let { result } = await s.say("my projects");
  assert.equal(result.sales, undefined);
  await halfDoneForm(s);
  ({ result } = await s.say("menu"));
  assert.equal(result.sales, undefined);
  assert.equal(await s.lead(), null);
});

test("an expert taps Hire an expert: hiring mode, then the sales flow (not the old questions)", async () => {
  const s = setupSales();
  s.platform.users.set(expert.id, expert);
  await s.store.save({ phone: PHONE, userId: expert.id, mode: "freelancer", step: null, state: {}, draft: null, lastProjectId: null });
  const { out } = await s.say("Hire an expert", "wa_hire");
  assert.match(allText(out), /Hiring mode is on/);
  assert.ok(rowIds(out.at(-1)).includes("ws_svc:website"));
  assert.equal((await s.store.load(PHONE)).mode, "client");
  assert.ok(await s.lead());
});

test("a tap on an old service button opens the sales flow with that service", async () => {
  const understander = makeUnderstander({ "Web Development": { fields: { services: ["website"] } } });
  const s = setupSales({ understander });
  s.platform.users.set(client.id, client);
  const { out } = await s.say("Web Development", "wa_svc:website_uiux");
  assert.ok(understander.calls.some((c) => c.text === "Web Development"));
  assert.deepEqual((await s.lead()).brief.services, ["website"]);
  assert.ok(rowIds(out.at(-1)).some((id) => id.startsWith("ws_biz:")), "next: the business list");
});

test("a tap on an old answer button (no lead yet) opens the sales hello", async () => {
  const s = setupSales();
  s.platform.users.set(client.id, client);
  await halfDoneForm(s);
  const { out, result } = await s.say("Restaurant", "wa_qa:2:1");
  assert.equal(result.sales, true);
  assert.ok(rowIds(out.at(-1)).includes("ws_svc:website"));
});

test("a lead who already paid keeps that project: Start a project uses the old flow and the lead is untouched", async () => {
  const s = setupSales();
  s.platform.users.set(client.id, client);
  const lead = await s.leadStore.ensure(PHONE, {});
  await s.leadStore.update(lead.id, { stage: "paid" });
  const { out, result } = await s.say("Start a project", "wa_new");
  assert.equal(result.sales, undefined);
  assert.equal((await s.lead()).stage, "paid");
  assert.ok(!rowIds(out.at(-1)).some((id) => id.startsWith("ws_")), "the old service list");
});

test("switch off: a half-done old form resumes in the agent, no lead", async () => {
  const s = setupSales({ enabled: false });
  s.platform.users.set(client.id, client);
  await halfDoneForm(s);
  const { out, result } = await s.say("hi");
  assert.equal(result.sales, undefined);
  assert.equal(await s.lead(), null);
  assert.ok(!JSON.stringify(out).includes("ws_"));
});

test("number not on the allowlist: the old form still resumes", async () => {
  const s = setupSales({ isSalesFlowEnabled: () => false });
  s.platform.users.set(client.id, client);
  await halfDoneForm(s);
  const { out, result } = await s.say("hi");
  assert.equal(result.sales, undefined);
  assert.equal(await s.lead(), null);
  assert.ok(!JSON.stringify(out).includes("ws_"));
});
