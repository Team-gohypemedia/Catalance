import test from "node:test";
import assert from "node:assert/strict";
import {
  CLOSURE_ITEMS,
  PROJECT_TABS,
  describeMessageAudience,
  missingClosureLabels,
  messageScopeTag,
  readMessageScope,
  tabFromQuery,
  tabPurpose,
  taskRoleLabel,
  taskStatusLabel,
} from "../../../modules/project-manager/lib/pm-project-view.js";

test("PROJECT_TABS: seven tabs, each with a purpose", () => {
  assert.deepEqual(
    PROJECT_TABS.map((tab) => tab.label),
    ["Overview", "Work plan", "Payments", "Messages", "Meetings", "Close project", "Updates"]
  );
  PROJECT_TABS.forEach((tab) => assert.ok(tab.purpose.length > 10, tab.value));
});

test("tabFromQuery: known tabs, old names, the refund link and the default", () => {
  assert.equal(tabFromQuery(new URLSearchParams("tab=payments")), "payments");
  assert.equal(tabFromQuery(new URLSearchParams("tab=Work-Plan")), "work-plan");
  assert.equal(tabFromQuery(new URLSearchParams("tab=milestones")), "work-plan");
  assert.equal(tabFromQuery(new URLSearchParams("tab=notifications")), "updates");
  assert.equal(tabFromQuery(new URLSearchParams("tab=closure")), "close");
  assert.equal(tabFromQuery(new URLSearchParams("refund=1")), "payments");
  assert.equal(tabFromQuery(new URLSearchParams("tab=messages&refund=1")), "messages");
  assert.equal(tabFromQuery(new URLSearchParams("tab=nope")), "overview");
  assert.equal(tabFromQuery(new URLSearchParams("")), "overview");
  assert.equal(tabFromQuery({ tab: "meetings" }), "meetings");
  assert.equal(tabFromQuery(null), "overview");
});

test("tabPurpose", () => {
  assert.match(tabPurpose("payments"), /payment links and refunds/);
  assert.equal(tabPurpose("nope"), "");
});

test("readMessageScope: the stored tag and the text", () => {
  assert.deepEqual(readMessageScope("[SCOPE:CLIENT] Hello"), { scope: "CLIENT", text: "Hello" });
  assert.deepEqual(readMessageScope("[scope:freelancer]  Fix it"), { scope: "FREELANCER", text: "Fix it" });
  assert.deepEqual(readMessageScope("[SCOPE:BOTH] Hi all"), { scope: "BOTH", text: "Hi all" });
  assert.deepEqual(readMessageScope("Plain text"), { scope: "BOTH", text: "Plain text" });
  assert.deepEqual(readMessageScope("[SCOPE:CLIENT]"), { scope: "CLIENT", text: "" });
  assert.deepEqual(readMessageScope("[System] Meeting set"), { scope: "BOTH", text: "[Project Manager] Meeting set" });
  assert.deepEqual(readMessageScope(null), { scope: "BOTH", text: "" });
});

test("describeMessageAudience: who will see it", () => {
  const names = { clientName: "Rohit Bansal", expertName: "Kabir Malhotra" };
  assert.deepEqual(describeMessageAudience("BOTH", names), {
    text: "Rohit Bansal (client) and Kabir Malhotra (expert) will see this.",
    blocked: false,
  });
  assert.equal(describeMessageAudience("CLIENT", names).text, "Only Rohit Bansal (client) will see this. Kabir Malhotra will not.");
  assert.equal(describeMessageAudience("FREELANCER", names).text, "Only Kabir Malhotra (expert) will see this. Rohit Bansal will not.");
  assert.equal(describeMessageAudience("FREELANCER", { clientName: "Rohit" }).blocked, true);
  assert.equal(describeMessageAudience("BOTH", { clientName: "Rohit" }).text, "Rohit (client) will see this. There is no expert on this project yet.");
  assert.equal(describeMessageAudience("CLIENT", {}).text, "Only the client will see this.");
  assert.equal(describeMessageAudience("BOTH", {}).text, "The client will see this. There is no expert on this project yet.");
});

test("CLOSURE_ITEMS and missingClosureLabels", () => {
  assert.equal(CLOSURE_ITEMS.length, 5);
  CLOSURE_ITEMS.forEach((item) => assert.ok(item.help.length > 10, item.key));
  assert.deepEqual(missingClosureLabels(["receiptConfirmed", "handoverConfirmed"]), ["Handover done", "Client confirmed receipt"]);
  assert.deepEqual(missingClosureLabels(null), []);
});

test("taskStatusLabel and taskRoleLabel", () => {
  assert.equal(taskStatusLabel("VERIFIED"), "Checked");
  assert.equal(taskStatusLabel("COMPLETED"), "Waiting for your check");
  assert.equal(taskStatusLabel("PENDING"), "Not done yet");
  assert.equal(taskRoleLabel("FREELANCER"), "Expert");
  assert.equal(taskRoleLabel("PROJECT_MANAGER"), "Project manager");
  assert.equal(taskRoleLabel("CLIENT"), "Client");
});

test("messageScopeTag", () => {
  assert.equal(messageScopeTag("CLIENT"), "Client only");
  assert.equal(messageScopeTag("FREELANCER"), "Expert only");
  assert.equal(messageScopeTag("BOTH"), "");
});
