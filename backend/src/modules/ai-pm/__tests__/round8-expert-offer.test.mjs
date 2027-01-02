// Round 8 (P1), senior's fix list 4.2: "'AI offers a new expert' does nothing. With it on, at 72 hours the AI
// still asks a person to take over instead of offering the client a new expert."
// Root cause: the offer and the takeover were due at the same hour (72 by default) in the same check, so the
// takeover went out next to the offer (forced to "AI and tell the manager"); the Test lab had no expert finder.
// Now the offer replaces the takeover: no takeover while the offer is due, with the client, or the client said
// yes. The takeover follows the Rules only when the offer ends without a switch.
// In-memory fakes only (the Test lab's sandbox world): no database, no network, no AI.
import test from "node:test";
import assert from "node:assert/strict";

import { EXPERT_OFFER_KIND, OFFER_STATUS } from "../expert-replacement.js";
import { HANDLED_BY_AI, INFO_NOTICE_TYPE, everyEventTo } from "../event-handling.js";
import { runAiPmSimulation, SANDBOX_OFFER_EXPERTS } from "../brain/simulator.js";
import { makeDecisionWorld, MON, at } from "./decision-world.mjs";

const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";
const FRI = "2027-01-08";
const SAT = "2027-01-09";
const NEXT_TUE = "2027-01-12";

const CARD = { freelancerId: "fl_meera", name: "Meera Kapoor", headline: "Websites for small food brands", rating: 4.8, reviewCount: 12, projectsDone: 9 };
const pmAlerts = (w) => w.outbox().filter((row) => row.toRole === "PM");
const infoNotices = (w, id) => w.captured.notifications.filter(([, notice]) => notice?.type === INFO_NOTICE_TYPE && (!id || notice?.data?.escalationId === id));
const offerOf = (w) => w.aiProject()?.settings?.expertOffer || null;
const candidateUser = (id, fullName, phoneNumber) => ({ id, fullName, email: `${id}@example.com`, phoneNumber, phone: null, role: "FREELANCER", roles: ["FREELANCER"] });

/** The silence starts on Tuesday's tasks. `handling`: Who handles each event (null = the built-in table). */
const offerWorld = async ({ settings = {}, handling = null, candidates = [CARD], users = true } = {}) => {
  const w = await makeDecisionWorld({
    handling,
    brain: { settings: { aiOffersNewExpert: true, ...settings } },
    engineDeps: {
      findExpertCandidates: async (input) => candidates.filter((card) => !input.excludeIds.includes(card.freelancerId)),
      changeExpertForClient: async () => ({ ok: true, payoutCheck: { declined: 0, check: 0 } }),
    },
  });
  if (users) await w.world.user.create({ data: candidateUser("fl_meera", "Meera Kapoor", "+91 90000 00011") });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  w.setTime(at(TUE, 19));
  await w.engine.sweep();
  return w;
};
const runDay = async (w, day) => {
  w.setTime(at(day, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  await w.engine.sweep();
};
const tap = (w, userId, choice) => w.engine.handleExpertOfferReply({ userId, buttonId: `aipm_xo:${w.aiProjectId}:${choice}` });

test("default hours (offer 72, takeover 72): at 72 hours the client gets the offer and no person is asked to take over", async () => {
  const w = await offerWorld();
  for (const day of [WED, THU, FRI]) await runDay(w, day);
  const offers = w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "CLIENT" });
  assert.equal(offers.length, 1, "the client gets one card");
  assert.match(offers[0].body, /Meera/);
  assert.equal(offerOf(w).status, OFFER_STATUS.OFFERED);
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 0, "no takeover next to the offer");
  assert.equal(w.outbox({ kind: "DELAY_NOTICE", toRole: "CLIENT" }).length, 0, "the offer is the client's note: no second one");
  assert.ok(w.runLogs().some((log) => JSON.stringify(log.changes || log).includes("no takeover while the client has the offer")), "logged");
});

test("with the takeover set to the manager, the offer still comes first: no alert while the client has the offer", async () => {
  const w = await offerWorld({ handling: "manager" });
  for (const day of [WED, THU]) await runDay(w, day);
  const alertsBefore = pmAlerts(w).filter((row) => /take over/i.test(`${row.subject} ${row.body}`)).length;
  await runDay(w, FRI);
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "CLIENT" }).length, 1);
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 0);
  assert.equal(pmAlerts(w).filter((row) => /take over/i.test(`${row.subject} ${row.body}`)).length, alertsBefore, "no takeover alert");

  // Keep waiting ends the offer: the takeover follows the Rules (the manager, with WhatsApp and email).
  const waited = await tap(w, w.people.client.id, "wait");
  assert.equal(waited.claimed, true);
  await runDay(w, SAT);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover, "the takeover follows after Keep waiting");
  assert.equal(takeover.status, "OPEN");
  assert.ok(w.outbox({ kind: "ESCALATION", toRole: "PM" }).some((row) => row.dedupeKey === `esc:${takeover.dedupeKey}`), "the manager is alerted as the Rules say");
});

test("an offer nobody answers in time ends, then the takeover follows (AI only: handled and logged)", async () => {
  const w = await offerWorld({ settings: { newExpertAcceptHours: 24 } });
  for (const day of [WED, THU, FRI]) await runDay(w, day);
  assert.equal(offerOf(w).status, OFFER_STATUS.OFFERED);
  await runDay(w, SAT);
  assert.equal(offerOf(w).status, OFFER_STATUS.EXPIRED);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover, "the takeover follows the expired offer");
  assert.equal(takeover.status, "RESOLVED");
  assert.equal(takeover.pmDecision, HANDLED_BY_AI);
  assert.equal(infoNotices(w, takeover.id).length, 0);
});

test("offer hours later than the takeover hours: the takeover waits for the offer", async () => {
  const w = await offerWorld({ settings: { newExpertOfferHours: 96 } });
  for (const day of [WED, THU, FRI]) await runDay(w, day);
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 0, "not before the client had the offer");
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND }).length, 0, "the offer is not due yet");
  await runDay(w, SAT); // 96 working hours: the offer
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "CLIENT" }).length, 1, "then the offer");
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 0);
  // Nobody answers within 24 hours (Sundays not counted): the takeover follows.
  await runDay(w, NEXT_TUE);
  assert.equal(offerOf(w).status, OFFER_STATUS.EXPIRED);
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 1);
});

test("the client tapped Switch but the invite could not be sent: the client was promised a person, so AI only reaches one", async () => {
  // fl_ghost has no account, so the invite to the offered expert cannot be sent.
  const w = await offerWorld({ candidates: [{ ...CARD, freelancerId: "fl_ghost", name: "Ghost Expert" }], users: false });
  for (const day of [WED, THU, FRI]) await runDay(w, day);
  assert.equal(offerOf(w).status, OFFER_STATUS.OFFERED);
  const switched = await tap(w, w.people.client.id, "switch");
  assert.equal(switched.claimed, true);
  assert.equal(offerOf(w).status, OFFER_STATUS.FAILED);
  assert.equal(offerOf(w).how, "invite_not_sent");
  await runDay(w, SAT);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover, "the takeover follows");
  assert.equal(takeover.status, "OPEN", "a person was promised: the floor lifts AI only to AI and tell the manager");
  assert.notEqual(takeover.pmDecision, HANDLED_BY_AI);
  assert.equal(infoNotices(w, takeover.id).length, 1, "one in-app notice");
});

test("switch off: today's behaviour, the takeover at 72 hours follows the Rules", async () => {
  const w = await offerWorld({ settings: { aiOffersNewExpert: false }, handling: "manager" });
  for (const day of [WED, THU, FRI]) await runDay(w, day);
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND }).length, 0);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover);
  assert.equal(takeover.status, "OPEN");
  assert.ok(w.outbox({ kind: "ESCALATION", toRole: "PM" }).some((row) => row.dedupeKey === `esc:${takeover.dedupeKey}`));
});

test("Test lab: with the switch on, the silent expert script shows the offer to the client with a sample expert, and no takeover", async () => {
  const result = await runAiPmSimulation({ scenarioId: "silent-expert", serviceKey: "website", content: { settings: { ...everyEventTo("ai"), aiOffersNewExpert: true } } });
  const messages = result.steps.flatMap((step) => step.messages);
  const offer = messages.find((message) => message.kind === EXPERT_OFFER_KIND && message.to === "CLIENT");
  assert.ok(offer, "the client gets the offer");
  assert.ok(offer.body.includes(SANDBOX_OFFER_EXPERTS[0].name.split(" ")[0]), "with the sample expert");
  const escalations = result.steps.flatMap((step) => step.escalations);
  assert.equal(escalations.filter((row) => row.type === "EXPERT_TAKEOVER").length, 0, "no takeover next to the offer");
  assert.ok(escalations.every((row) => row.handling === "ai"), "everything else is handled by the AI");
});
