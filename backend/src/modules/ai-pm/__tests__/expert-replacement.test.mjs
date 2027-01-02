// Round 5 (P3): the AI offers the client a new expert when the expert is silent (Rules switch, off by
// default). Round 8 (P1): the offer replaces the takeover (no takeover while the client has the offer or said
// yes), and "AI only" on the takeover is handled and logged (the round 5 "AI and tell the manager" rule is gone).
// In-memory fakes only (the Test lab's sandbox world): no database, no network, no AI.
import test from "node:test";
import assert from "node:assert/strict";

import {
  EXPERT_OFFER_KIND,
  MAX_OFFERED_EXPERTS,
  OFFER_STATUS,
  expertOfferInteractive,
  isExpertOfferReply,
  offerCardText,
  parseOfferReply,
} from "../expert-replacement.js";
import { HANDLED_BY_AI, INFO_NOTICE_TYPE } from "../event-handling.js";
import { makeDecisionWorld, MON, at } from "./decision-world.mjs";

const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";
const FRI = "2027-01-08";

// ------------------------------------------------------------------ pure parts

test("parseOfferReply: the buttons, and typed words only when the whole message is the choice", () => {
  assert.deepEqual(parseOfferReply({ buttonId: "aipm_xo:ai_1:switch" }), { aiProjectId: "ai_1", choice: "switch", typed: false });
  assert.deepEqual(parseOfferReply({ buttonId: "aipm_xo:ai_1:accept" }), { aiProjectId: "ai_1", choice: "accept", typed: false });
  assert.equal(parseOfferReply({ buttonId: "aipm_xo:ai_1:nonsense" }), null);
  assert.equal(parseOfferReply({ buttonId: "ws_talk" }), null, "another button is not ours");
  assert.equal(parseOfferReply({ text: "Keep waiting." }).choice, "wait");
  assert.equal(parseOfferReply({ text: "switch" }).choice, "switch");
  assert.equal(parseOfferReply({ text: "talk to a person" }).choice, "person");
  assert.equal(parseOfferReply({ text: "ACCEPT" }).choice, "accept");
  assert.equal(parseOfferReply({ text: "Can we switch the colours on the home page?" }), null, "a normal sentence is never a choice");
  assert.equal(isExpertOfferReply({ text: "decline" }), true);
  assert.equal(isExpertOfferReply({ text: "hello" }), false);
  assert.equal(isExpertOfferReply(null), false);
});

const CARD = {
  freelancerId: "fl_meera",
  name: "Meera Kapoor",
  headline: "Websites for small food brands",
  rating: 4.8,
  reviewCount: 12,
  projectsDone: 9,
  links: [{ title: "Cafe site", url: "https://example.com/cafe" }],
  deliveryTime: "3 weeks",
  photoUrl: "https://example.com/meera.jpg",
};

test("offerCardText: the name always, the rest as Rules, What an expert card shows allows", () => {
  const full = offerCardText(CARD);
  assert.match(full, /^\*Meera Kapoor\*/);
  assert.match(full, /Websites for small food brands/);
  assert.match(full, /Rating 4\.8\/5 \(12 reviews\)/);
  assert.match(full, /9 projects done/);
  assert.match(full, /Cafe site: https:\/\/example\.com\/cafe/);
  assert.match(full, /Delivery: 3 weeks/);
  assert.match(full, /Photo: https:\/\/example\.com\/meera\.jpg/);

  const short = offerCardText(CARD, ["RATING"]);
  assert.equal(short, "*Meera Kapoor*\nRating 4.8/5 (12 reviews)");
  assert.equal(offerCardText({ name: "New Person" }, ["RATING"]), "*New Person*\nNew on Catalance");
});

test("expertOfferInteractive: three buttons for the client, two for the offered expert, the photo as the picture", () => {
  const client = expertOfferInteractive({ kind: EXPERT_OFFER_KIND, aiProjectId: "ai_1", dedupeKey: "expert-offer:ai_1-2027-01-05", body: `Hi\n${offerCardText(CARD)}` });
  assert.ok(client);
  const text = JSON.stringify(client);
  for (const id of ["aipm_xo:ai_1:switch", "aipm_xo:ai_1:wait", "aipm_xo:ai_1:person"]) assert.ok(text.includes(id), id);
  assert.ok(text.includes("https://example.com/meera.jpg"), "the photo becomes the picture");
  assert.ok(!/Photo: https/.test(text), "the photo line is taken out of the text");

  const expert = expertOfferInteractive({ kind: EXPERT_OFFER_KIND, aiProjectId: "ai_1", dedupeKey: "expert-invite:ai_1-2027-01-05:fl_meera", body: "Join?" });
  const expertText = JSON.stringify(expert);
  assert.ok(expertText.includes("aipm_xo:ai_1:accept") && expertText.includes("aipm_xo:ai_1:decline"));
  assert.ok(!expertText.includes(":switch"));

  assert.equal(expertOfferInteractive({ kind: "NOTE", aiProjectId: "ai_1", dedupeKey: "expert-offer:x", body: "x" }), null);
  assert.equal(expertOfferInteractive({ kind: EXPERT_OFFER_KIND, aiProjectId: "ai_1", dedupeKey: "other:x", body: "x" }), null);
});

// ------------------------------------------------------------------ the engine, on the Test lab's world

const pmAlerts = (w) => w.outbox().filter((row) => row.toRole === "PM");
const infoNotices = (w) => w.captured.notifications.filter(([, notice]) => notice?.type === INFO_NOTICE_TYPE);
const offerOf = (w) => w.aiProject()?.settings?.expertOffer || null;
const candidateUser = (id, fullName, phoneNumber) => ({ id, fullName, email: `${id}@example.com`, phoneNumber, phone: null, role: "FREELANCER", roles: ["FREELANCER"] });

/** A world with the fake expert finder and the fake expert change. `settings`: AI PM Rules. */
const replacementWorld = async ({ settings = {}, candidates = [CARD, { ...CARD, freelancerId: "fl_kabir", name: "Kabir Rao" }] } = {}) => {
  const calls = { find: [], change: [] };
  const w = await makeDecisionWorld({
    handling: null, // the built-in table: the silent expert (takeover) is "AI only"
    brain: { settings },
    engineDeps: {
      findExpertCandidates: async (input) => {
        calls.find.push(input);
        return candidates.filter((card) => !input.excludeIds.includes(card.freelancerId));
      },
      changeExpertForClient: async (input) => {
        calls.change.push(input);
        return { ok: true, payoutCheck: { declined: 0, check: 0 } };
      },
    },
  });
  await w.world.user.create({ data: candidateUser("fl_meera", "Meera Kapoor", "+91 90000 00011") });
  await w.world.user.create({ data: candidateUser("fl_kabir", "Kabir Rao", "+91 90000 00012") });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" }); // the day's tasks: the silence starts here
  w.setTime(at(TUE, 19));
  await w.engine.sweep();
  return { w, calls };
};
const runDay = async (w, day) => {
  w.setTime(at(day, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  await w.engine.sweep();
};
const tap = (w, userId, choice) => w.engine.handleExpertOfferReply({ userId, buttonId: `aipm_xo:${w.aiProjectId}:${choice}` });

test("switch off (the default): no offer, and the takeover under AI only is handled by the AI and logged, no notice, no WhatsApp or email", async () => {
  const { w, calls } = await replacementWorld();
  const alertsBefore = pmAlerts(w).length;
  for (const day of [WED, THU, FRI]) await runDay(w, day);

  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND }).length, 0, "nothing is offered while the switch is off");
  assert.equal(calls.find.length, 0);
  assert.equal(offerOf(w), null);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover, "the takeover is recorded");
  // round 8 (P1, 4.1): AI only is followed: handled and logged, nothing waits in Problems
  assert.equal(takeover.status, "RESOLVED", "AI only: handled by the AI");
  assert.equal(takeover.pmDecision, HANDLED_BY_AI);
  assert.equal(infoNotices(w).filter(([, notice]) => notice?.data?.escalationId === takeover.id).length, 0, "no in-app notice");
  assert.equal(pmAlerts(w).length, alertsBefore, "no WhatsApp or email to the manager");
  assert.ok(w.outbox({ kind: "DELAY_NOTICE", toRole: "CLIENT" }).length >= 1, "the client is told the project is looked after");

  // The next checks raise nothing new.
  await runDay(w, "2027-01-09");
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 1);
  assert.equal(infoNotices(w).filter(([, notice]) => notice?.data?.escalationId === takeover.id).length, 0);
});

test("switch on: the client taps Switch, so no takeover while the offered expert is asked; the offered expert accepts and the expert is changed by the system", async () => {
  const { w, calls } = await replacementWorld({ settings: { aiOffersNewExpert: true, newExpertOfferHours: 24, newExpertAcceptHours: 72 } });
  await runDay(w, WED); // 24 working hours of silence: the offer

  const offers = w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "CLIENT" });
  assert.equal(offers.length, 1, "one card to the client");
  assert.match(offers[0].body, /Meera/);
  assert.deepEqual(offers[0].channels || ["WHATSAPP"], ["WHATSAPP"]);
  assert.equal(offerOf(w).status, OFFER_STATUS.OFFERED);
  assert.equal(offerOf(w).candidateId, "fl_meera");
  assert.ok(calls.find[0].excludeIds.includes(w.people.expert.id), "never the current expert");

  // A stranger's tap changes nothing.
  assert.equal((await tap(w, "sandbox_pm", "switch")).claimed, false);

  const switched = await tap(w, w.people.client.id, "switch");
  assert.equal(switched.claimed, true);
  assert.ok(switched.reply, "the client gets a short reply");
  assert.equal(offerOf(w).status, OFFER_STATUS.INVITED);
  assert.ok(offerOf(w).saidYesAt);
  const invites = w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "FREELANCER" });
  assert.equal(invites.length, 1, "the offered expert is asked");
  assert.equal(invites[0].toUserId, "fl_meera");
  assert.equal(calls.change.length, 0, "nothing changes before the offered expert accepts");

  const alertsBefore = pmAlerts(w).length;
  await runDay(w, THU);
  await runDay(w, FRI); // 72 working hours: the takeover would be due
  // round 8 (P1, 4.2): the offer replaces the takeover while the client's yes is being acted on
  assert.equal(w.escalations("EXPERT_TAKEOVER").length, 0, "no takeover while the offered expert is asked");
  assert.equal(pmAlerts(w).length, alertsBefore, "nothing reaches the manager");

  const accepted = await tap(w, "fl_meera", "accept");
  assert.equal(accepted.claimed, true);
  assert.equal(calls.change.length, 1, "the expert is changed once");
  assert.equal(calls.change[0].projectId, w.people.project.id);
  assert.equal(calls.change[0].freelancerId, "fl_meera");
  assert.equal(calls.change[0].previousFreelancerId, w.people.expert.id);
  assert.equal(offerOf(w).status, OFFER_STATUS.DONE);
  assert.equal(w.aiProject().freelancerId, "fl_meera", "the new expert joins the AI project");

  // A second tap is answered but changes nothing.
  const again = await tap(w, "fl_meera", "accept");
  assert.equal(again.claimed, true);
  assert.equal(calls.change.length, 1);
});

test("switch on: Keep waiting leaves the expert, and the takeover then follows the Rules (AI only: handled and logged)", async () => {
  const { w, calls } = await replacementWorld({ settings: { aiOffersNewExpert: true, newExpertOfferHours: 24 } });
  await runDay(w, WED);
  const waited = await tap(w, w.people.client.id, "wait");
  assert.equal(waited.claimed, true);
  assert.equal(offerOf(w).status, OFFER_STATUS.KEEP_WAITING);
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "FREELANCER" }).length, 0, "no expert is asked");
  const alertsBefore = pmAlerts(w).length;
  await runDay(w, THU);
  await runDay(w, FRI);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.equal(takeover.status, "RESOLVED", "round 8 (P1): AI only is handled and logged");
  assert.equal(takeover.pmDecision, HANDLED_BY_AI);
  assert.equal(infoNotices(w).filter(([, notice]) => notice?.data?.escalationId === takeover.id).length, 0);
  assert.equal(pmAlerts(w).length, alertsBefore);
  assert.equal(calls.change.length, 0);
});

test("switch on: no matched expert free, so nothing is offered and the takeover follows the Rules", async () => {
  const { w } = await replacementWorld({ settings: { aiOffersNewExpert: true, newExpertOfferHours: 24 }, candidates: [] });
  await runDay(w, WED);
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND }).length, 0);
  assert.equal(offerOf(w).status, OFFER_STATUS.NO_CANDIDATE);
  await runDay(w, THU);
  await runDay(w, FRI);
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover, "the takeover follows");
  assert.equal(takeover.status, "RESOLVED", "round 8 (P1): AI only is handled and logged");
  assert.equal(takeover.pmDecision, HANDLED_BY_AI);
});

test("switch on: the offered expert declines, so the client gets the next match (at most three in all)", async () => {
  const { w, calls } = await replacementWorld({ settings: { aiOffersNewExpert: true, newExpertOfferHours: 24, newExpertAcceptHours: 72 } });
  await runDay(w, WED);
  await tap(w, w.people.client.id, "switch");
  const declined = await tap(w, "fl_meera", "decline");
  assert.equal(declined.claimed, true);
  const offers = w.outbox({ kind: EXPERT_OFFER_KIND, toRole: "CLIENT" });
  assert.equal(offers.length, 2, "a second card");
  assert.match(offers[1].body, /Kabir/);
  assert.equal(offerOf(w).status, OFFER_STATUS.OFFERED);
  assert.equal(offerOf(w).candidateId, "fl_kabir");
  assert.deepEqual(offerOf(w).triedIds, ["fl_meera", "fl_kabir"]);
  assert.ok(offerOf(w).triedIds.length <= MAX_OFFERED_EXPERTS);
  assert.equal(calls.change.length, 0);
  // Meera's old invite is closed for her now.
  const late = await tap(w, "fl_meera", "accept");
  assert.equal(late.claimed, false, "no open invite for her any more");
  assert.equal(calls.change.length, 0);
});

test("switch on: only silences that start after the switch was turned on count", async () => {
  const { w } = await replacementWorld(); // the silence starts with the switch off
  w.state.brain = { settings: { aiOffersNewExpert: true, newExpertOfferHours: 24 } };
  await runDay(w, WED);
  await runDay(w, THU);
  assert.equal(w.outbox({ kind: EXPERT_OFFER_KIND }).length, 0, "this silence started before the switch");
});
