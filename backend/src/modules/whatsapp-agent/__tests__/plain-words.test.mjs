import { test } from "node:test";
import assert from "node:assert/strict";
import { toPlainText, toPlainWords } from "../plain-words.js";
import { buildButtons, buildCtaUrl, buildList } from "../whatsapp-payloads.js";
import { createWhatsappSender } from "../whatsapp-sender.js";

test("freelancer becomes expert, with the right article and case", () => {
  assert.equal(toPlainText("Find freelancers"), "Find experts");
  assert.equal(toPlainText("I'm a freelancer"), "I'm an expert");
  assert.equal(toPlainText("A freelancer accepted"), "An expert accepted");
  assert.equal(toPlainText("The Freelancer's profile"), "The Expert's profile");
  assert.equal(toPlainText("Hire vetted freelancers"), "Hire trusted experts");
  assert.equal(toPlainText("FREELANCER"), "EXPERT");
});

test("ids, links and paths are never rewritten", () => {
  const message = buildCtaUrl({ body: "See the freelancer", displayText: "Freelancer page", url: "https://catalance.in/freelancer/profile" });
  const out = toPlainWords(message);
  assert.equal(out.interactive.body.text, "See the expert");
  assert.equal(out.interactive.action.parameters.display_text, "Expert page");
  assert.equal(out.interactive.action.parameters.url, "https://catalance.in/freelancer/profile");
  assert.equal(out.interactive.action.name, "cta_url");
  const buttons = toPlainWords(buildButtons({ body: "x", buttons: [{ id: "wa_role:freelancer", title: "Freelancer" }] }));
  assert.equal(buttons.interactive.action.buttons[0].reply.id, "wa_role:freelancer");
  assert.equal(buttons.interactive.action.buttons[0].reply.title, "Expert");
  assert.equal(toPlainText("/freelancer/proposals"), "/freelancer/proposals");
});

test("the sender never lets the word freelancer reach the user", async () => {
  const sender = createWhatsappSender({ dryRun: true });
  await sender.send("919999999999", buildList({
    body: "I found 3 freelancers",
    buttonText: "View freelancers",
    footer: "Hire vetted freelancers",
    rows: [{ id: "fl_1", title: "Freelancer One", description: "Top freelancer" }],
  }));
  const sent = JSON.stringify(sender.outbox[0].message);
  assert.doesNotMatch(sent.replace(/"id":"[^"]*"/g, ""), /freelanc/i);
  assert.match(sent, /"id":"fl_1"/);
});
