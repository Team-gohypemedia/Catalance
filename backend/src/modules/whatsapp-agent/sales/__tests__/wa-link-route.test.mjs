// A notification template whose link button is broken in Meta ("https://catalance.in/%7B%7B1%7D%7D{{1}}":
// a literal {{1}} typed into the fixed part) sends every expert, client and PM to
// "catalance.in/{{1}}freelancer/project/..." (404). These check how that is spotted and routed around.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeTemplate, notificationLinkRoute, urlButtonProblem } from "../wa-templates.js";

const v2 = (url) => ({
  name: "catalance_notification_v2",
  language: "en",
  status: "APPROVED",
  category: "UTILITY",
  components: [
    { type: "BODY", text: "Hi {{1}},\n\n*{{2}}*\n\n{{3}}\n\nPlease log in to your account for details.\n\nThank you,\nCatalance Team" },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Visit website", url }] },
  ],
});
const textOnly = {
  name: "catalance_notification",
  language: "en",
  status: "APPROVED",
  category: "UTILITY",
  components: [
    { type: "HEADER", format: "TEXT", text: "Catalance" },
    { type: "BODY", text: "Hello {{1}},\n\nNotification: {{2}}\n\nMessage: {{3}}\n\nThank you,\nCatalance Team" },
  ],
};
const BROKEN = "https://catalance.in/%7B%7B1%7D%7D{{1}}";
const GOOD = "https://catalance.in/{{1}}";

test("urlButtonProblem: a typed {{1}} in the fixed part, or no / before {{1}}, is broken; a good or static link is not", () => {
  assert.match(urlButtonProblem(v2(BROKEN)).reason, /typed \{\{1\}\}/);
  assert.equal(urlButtonProblem(v2(BROKEN)).fixed, "https://catalance.in/%7B%7B1%7D%7D");
  assert.match(urlButtonProblem(v2("https://catalance.in{{1}}")).reason, /no \//);
  assert.equal(urlButtonProblem(v2(GOOD)), null);
  assert.equal(urlButtonProblem(v2("https://catalance.in/freelancer/profile")), null, "a static link has no value to fill");
  assert.equal(urlButtonProblem(textOnly), null);
  assert.equal(urlButtonProblem(null), null);
});

test("notificationLinkRoute: broken button + a template without one -> the link goes in the text", () => {
  const route = notificationLinkRoute({ templates: [v2(BROKEN), textOnly], templateName: "catalance_notification_v2" });
  assert.equal(route.mode, "text");
  assert.equal(route.templateName, "catalance_notification");
  assert.equal(route.origin, "https://catalance.in");
  assert.ok(route.problem);
});

test("notificationLinkRoute: fixed in Meta, unknown template or no list -> the button, as before", () => {
  assert.deepEqual(notificationLinkRoute({ templates: [v2(GOOD), textOnly], templateName: "catalance_notification_v2" }), { mode: "button" });
  assert.deepEqual(notificationLinkRoute({ templates: [textOnly], templateName: "catalance_notification_v2" }), { mode: "button" });
  assert.deepEqual(notificationLinkRoute({ templates: null, templateName: "catalance_notification_v2" }), { mode: "button" });
});

test("notificationLinkRoute: broken button but no usable text template -> the button stays, the problem is reported", () => {
  const noText = notificationLinkRoute({ templates: [v2(BROKEN)], templateName: "catalance_notification_v2" });
  assert.equal(noText.mode, "button");
  assert.ok(noText.problem);
  const twoValues = { ...textOnly, components: [{ type: "BODY", text: "Hello {{1}}, {{2}}" }] };
  assert.equal(notificationLinkRoute({ templates: [v2(BROKEN), twoValues], templateName: "catalance_notification_v2" }).mode, "button");
  const withButton = { ...v2(GOOD), name: "catalance_notification" };
  assert.equal(notificationLinkRoute({ templates: [v2(BROKEN), withButton], templateName: "catalance_notification_v2" }).mode, "button");
});

test("describeTemplate: the admin Templates list says the link button is broken and how to fix it", () => {
  const warnings = describeTemplate(v2(BROKEN)).warnings.join(" ");
  assert.match(warnings, /broken in Meta/);
  assert.match(warnings, /https:\/\/catalance\.in\/\{\{1\}\}/);
  assert.doesNotMatch(describeTemplate(v2(GOOD)).warnings.join(" "), /broken in Meta/);
});
