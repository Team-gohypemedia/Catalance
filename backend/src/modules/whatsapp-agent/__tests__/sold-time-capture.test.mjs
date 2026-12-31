// Round 5 (P4): the price row's time of the option the client chose ("2 to 3 weeks") is kept with the proposal
// (proposalContext.soldTime → Project.proposalJson.contextSnapshot.soldTime), so the AI project manager can fit
// the plan to it. Pure builders only: nothing is saved, no database, no network.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/sold-time-capture.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { buildProjectPayload, buildProposalContext } from "../platform.js";
import { buildProposal } from "../sales/proposal-doc.js";

const options = { rowId: "web_business", time: "2 to 3 weeks", unit: "one_time", scenario: "Business website" };
const brief = { services: ["website"], businessName: "Bloom Bakery" };

test("sold time: the proposal context and the project payload carry it, cleaned", () => {
  const { draft } = buildProposal({ brief, options, chosenOption: "recommended", amount: 20000 });
  const want = { text: "2 to 3 weeks", rowId: "web_business", unit: "one_time", from: "price_table" };
  assert.deepEqual(buildProposalContext(draft, "Priya").soldTime, want);
  assert.deepEqual(buildProjectPayload({ draft, markdown: "# Proposal" }).proposalContext.soldTime, want);
  // An odd value is cleaned; none is left out.
  assert.deepEqual(buildProposalContext({ soldTime: { time: "3 to 7 days", unit: "MONTH", extra: "x" } }).soldTime, { text: "3 to 7 days", unit: "month", from: "price_table" });
  assert.equal(buildProposalContext({ serviceName: "Website" }).soldTime, undefined);
  assert.equal(buildProposalContext({ soldTime: { text: "" } }).soldTime, undefined);
});
