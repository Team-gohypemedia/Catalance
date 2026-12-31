import test from "node:test";
import assert from "node:assert/strict";

import {
  AD_SPEND_NOTE,
  buildClientProposalView,
  formatClientPriceWithGst,
  isAdSpendSectionTitle,
  isAdSpendText,
  isHiddenClientProposalSection,
  toClientFriendlyProposalList,
  toClientFriendlyProposalText,
} from "../client-proposal-display.js";

test("adds + 18% GST to client prices", () => {
  assert.equal(formatClientPriceWithGst("INR 50,000"), "INR 50,000 + 18% GST");
  assert.equal(formatClientPriceWithGst("₹25,000"), "₹25,000 + 18% GST");
  assert.equal(formatClientPriceWithGst("INR 50,000 + 18% GST"), "INR 50,000 + 18% GST");
  assert.equal(formatClientPriceWithGst("To be discussed"), "To be discussed");
  assert.equal(formatClientPriceWithGst(""), "");
});

test("hides internal tech sections from clients", () => {
  for (const title of ["Frontend Framework", "Backend Technology", "Database", "Hosting", "Tech Stack", "SOP", "API Integrations"]) {
    assert.equal(isHiddenClientProposalSection(title), true, title);
  }
  for (const title of ["Project Overview", "Features/Deliverables Included", "Primary Objectives", "Page Count"]) {
    assert.equal(isHiddenClientProposalSection(title), false, title);
  }
});

test("rewrites jargon into plain language", () => {
  assert.equal(toClientFriendlyProposalText("Payment gateway API integration"), "Payment gateway connections to other tools");
  assert.doesNotMatch(toClientFriendlyProposalText("Admin panel built with React and Node.js"), /react|node/i);
  assert.deepEqual(
    toClientFriendlyProposalList(["React", "Next.js frontend", "Online booking with reminders", "MongoDB database"]),
    ["Online booking with reminders"]
  );
});

test("builds a client view with GST and without tech sections", () => {
  const view = buildClientProposalView({
    fields: { budget: "INR 40,000", serviceType: "Web Development" },
    sections: [
      { key: "overview", title: "Project Overview", lines: ["A bakery website with an SOP for orders."], list: [] },
      { key: "frontend", title: "Frontend Framework", lines: ["Next.js"], list: [] },
      { key: "hosting", title: "Hosting", lines: ["Vercel"], list: [] },
      { key: "features", title: "Features/Deliverables Included", lines: [], list: ["Online ordering", "PostgreSQL"] },
    ],
  });

  assert.equal(view.fields.budget, "INR 40,000 + 18% GST");
  assert.deepEqual(view.sections.map((section) => section.title), ["Project Overview", "Features/Deliverables Included"]);
  assert.doesNotMatch(view.sections[0].lines[0], /\bSOP\b/);
  assert.deepEqual(view.sections[1].list, ["Online ordering"]);
});

// Round 4 (doc 2.5): no GST on ad spend.
test("ad spend never gets GST: it says the client pays Meta/Google, the fee keeps + 18% GST", () => {
  assert.equal(AD_SPEND_NOTE, "(paid by you to Meta/Google, no GST)");
  assert.equal(formatClientPriceWithGst("Ad spend: ₹20,000/month"), `Ad spend: ₹20,000/month ${AD_SPEND_NOTE}`);
  assert.equal(formatClientPriceWithGst("Meta ads budget ₹30,000"), `Meta ads budget ₹30,000 ${AD_SPEND_NOTE}`);
  assert.equal(formatClientPriceWithGst("Google Ads management fee ₹10,000"), "Google Ads management fee ₹10,000 + 18% GST");
  assert.equal(formatClientPriceWithGst("₹15,000 management fee (excluding ad spend)"), "₹15,000 management fee (excluding ad spend) + 18% GST");
  assert.equal(formatClientPriceWithGst("Ad spend paid by you, no GST"), "Ad spend paid by you, no GST");
  assert.equal(isAdSpendText("Ads budget"), true);
  assert.equal(isAdSpendText("Management fee"), false);
});

test("a mixed budget line adds GST only to the fee part and one ad-spend note", () => {
  assert.equal(
    formatClientPriceWithGst("Management fee ₹15,000/month; Ad spend ₹20,000/month"),
    `Management fee ₹15,000/month + 18% GST; Ad spend ₹20,000/month ${AD_SPEND_NOTE}`
  );
  assert.equal(formatClientPriceWithGst("₹15,000/month + ad spend"), `₹15,000/month + 18% GST + ad spend ${AD_SPEND_NOTE}`);
  const once = formatClientPriceWithGst("Ad spend: ₹20,000/month, paid directly to Meta");
  assert.equal(once.split(AD_SPEND_NOTE).length - 1, 1);
  assert.doesNotMatch(once, /18% GST/);
});

test("an ad budget section has no GST on its amounts, a budget section with ad spend keeps GST on the fee", () => {
  assert.equal(isAdSpendSectionTitle("Ad Budget"), true);
  assert.equal(isAdSpendSectionTitle("Budget & Ad Spend"), false);
  const view = buildClientProposalView({
    fields: { budget: "₹25,000 per month" },
    sections: [
      { key: "ads", title: "Monthly Ad Budget", lines: ["₹20,000 per month", "Spent on your own ad account"], list: [] },
      { key: "budget", title: "Budget & Ad Spend", lines: ["Management fee ₹25,000 per month", "Ad spend ₹20,000 per month"], list: [] },
    ],
  });
  assert.equal(view.fields.budget, "₹25,000 per month + 18% GST");
  assert.deepEqual(view.sections[0].lines, [`₹20,000 per month ${AD_SPEND_NOTE}`, "Spent on your own ad account"]);
  assert.deepEqual(view.sections[1].lines, ["Management fee ₹25,000 per month + 18% GST", `Ad spend ₹20,000 per month ${AD_SPEND_NOTE}`]);
});
