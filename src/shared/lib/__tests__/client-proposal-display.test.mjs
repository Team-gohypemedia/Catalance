import test from "node:test";
import assert from "node:assert/strict";

import {
  buildClientProposalView,
  formatClientPriceWithGst,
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
