// Regressions for bugs found by the real-database e2e run (e2e-db.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";

import { safeQuote, scopeEscalation, moneyEscalation } from "../escalations.js";
import { checkOutgoing } from "../guard.js";

test("safeQuote redacts money words and secrets so PM alerts are never blocked", () => {
  const quote = safeQuote("Is my budget enough? I want some paisa back. My password is Bloom@123, card 4111 1111 1111 1111, OTP: 445566");
  assert.ok(!/budget|paisa|Bloom@123|4111|445566/i.test(quote), quote);
  const esc = moneyEscalation({ projectTitle: "Bloom Bakery website", message: { id: "m1", senderRole: "CLIENT", content: "What about the budget and commission? I paid ₹5,000 already, 2 lakh more?" } });
  assert.match(esc.whatHappened, /\[amount\] already/);
  assert.ok(checkOutgoing(`${esc.title}\n${esc.whatHappened}\n${esc.triedSoFar}\n${esc.decisionNeeded}`, { role: "PM" }).ok);
});

test("scopeEscalation 'unsure' wording does not claim the request is outside the proposal", () => {
  const sure = scopeEscalation({ projectTitle: "P", message: { id: "m", content: "Also add a blog" } });
  const unsure = scopeEscalation({ projectTitle: "P", message: { id: "m", content: "Also add a blog" }, unsure: true });
  assert.match(sure.whatHappened, /not in the approved proposal/);
  assert.match(unsure.whatHappened, /may not be in the approved proposal/);
  assert.equal(unsure.type, "SCOPE_CHANGE");
});

test("scopeEscalation quotes the client's own words, not the AI's summary of them", () => {
  const message = { id: "m", content: "Can you also add an online ordering page with home delivery slots?" };
  const sure = scopeEscalation({ projectTitle: "P", message, summary: "Client requests an online ordering page." });
  const unsure = scopeEscalation({ projectTitle: "P", message, summary: "Client requests an online ordering page.", unsure: true });
  for (const esc of [sure, unsure]) {
    assert.match(esc.whatHappened, /"Can you also add an online ordering page with home delivery slots\?"/);
    assert.doesNotMatch(esc.whatHappened, /Client requests/);
  }
  // No text (an attachment only): the summary is still used.
  assert.match(scopeEscalation({ projectTitle: "P", message: { id: "m", content: "" }, summary: "Asks for a blog" }).whatHappened, /Asks for a blog/);
});
