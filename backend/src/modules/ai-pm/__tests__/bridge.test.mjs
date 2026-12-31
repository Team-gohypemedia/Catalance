import test from "node:test";
import assert from "node:assert/strict";

import { createWhatsappBridge, VIA_WHATSAPP_PREFIX } from "../whatsapp-bridge.js";
import { createMessenger, projectChatServiceKey } from "../messenger.js";
import { createFakePrisma, quietLogger, seedProject } from "./messenger-fakes.mjs";

const NOW = new Date("2026-12-22T11:30:00Z"); // Tue 17:00 IST
const HOUR = 60 * 60 * 1000;

const sentRow = (aiProject, user, { kind = "DAILY_TASKS", hoursAgo = 1, whatsappOk = true, channels = ["CHAT", "WHATSAPP", "EMAIL"] } = {}) => ({
  id: `out_${Math.random().toString(36).slice(2)}`,
  aiProjectId: aiProject.id,
  kind,
  toRole: aiProject.freelancerId === user.id ? "FREELANCER" : "CLIENT",
  toUserId: user.id,
  channels,
  body: "tasks",
  status: "SENT",
  sentAt: new Date(NOW.getTime() - hoursAgo * HOUR),
  deliveries: channels.map((channel) => ({ channel, ok: channel === "WHATSAPP" ? whatsappOk : true })),
  createdAt: new Date(NOW.getTime() - hoursAgo * HOUR),
});

const setup = () => {
  const prisma = createFakePrisma({ clock: () => NOW });
  const emitted = [];
  const bridge = createWhatsappBridge({ prisma, now: () => NOW, logger: quietLogger, emitChat: async (id, msg) => emitted.push({ id, msg }) });
  return { prisma, bridge, emitted };
};

const digits = (v) => String(v).replace(/\D/g, "");

test("claims a reply after today's tasks and saves it into the project chat", async () => {
  const { prisma, bridge, emitted } = setup();
  const { aiProject, freelancer, project } = seedProject(prisma);
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer, { hoursAgo: 7 }));

  const result = await bridge.claimInbound({ phone: digits(freelancer.phone), text: "1 done https://bloom.test/menu 2 partly", senderName: "Aman" });
  assert.equal(result.claimed, true);
  assert.equal(result.aiProjectId, aiProject.id);
  assert.equal(result.reply, "Got it, I've noted your update for Bloom Bakery website.");

  const conversation = prisma.tables.chatConversation[0];
  assert.equal(conversation.service, projectChatServiceKey({ projectId: project.id, ownerId: project.ownerId, freelancerId: freelancer.id }));
  const message = prisma.tables.chatMessage[0];
  assert.equal(result.chatMessageId, message.id);
  assert.equal(message.content, `${VIA_WHATSAPP_PREFIX}1 done https://bloom.test/menu 2 partly`);
  assert.equal(message.senderId, freelancer.id);
  assert.equal(message.senderRole, "FREELANCER");
  assert.equal(message.senderName, freelancer.fullName);
  assert.equal(emitted.length, 1);
});

test("uses the existing project conversation and works for the client's approval reply", async () => {
  const { prisma, bridge } = setup();
  const { aiProject, client, project, freelancer } = seedProject(prisma);
  const key = `CHAT:${project.id}:${project.ownerId}:${freelancer.id}`;
  prisma.tables.chatConversation.push({ id: "conv_existing", service: key, updatedAt: new Date(0) });
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, client, { kind: "APPROVAL_REQUEST", hoursAgo: 2 }));
  const result = await bridge.claimInbound({ phone: digits(client.phoneNumber), text: "looks good, approved" });
  assert.equal(result.claimed, true);
  assert.equal(prisma.tables.chatMessage[0].conversationId, "conv_existing");
  assert.equal(prisma.tables.chatMessage[0].senderRole, "CLIENT");
});

test("does not claim without a recent WhatsApp task/approval message", async () => {
  const { prisma, bridge } = setup();
  const { aiProject, freelancer } = seedProject(prisma);
  const phone = digits(freelancer.phone);
  assert.equal((await bridge.claimInbound({ phone, text: "hi" })).claimed, false); // nothing sent
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer, { hoursAgo: 19 }));
  assert.equal((await bridge.claimInbound({ phone, text: "hi" })).claimed, false); // older than 18 h
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer, { hoursAgo: 1, kind: "PROGRESS" }));
  assert.equal((await bridge.claimInbound({ phone, text: "hi" })).claimed, false); // not a claiming kind
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer, { hoursAgo: 1, whatsappOk: false }));
  assert.equal((await bridge.claimInbound({ phone, text: "hi" })).claimed, false); // WhatsApp delivery failed
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer, { hoursAgo: 1, channels: ["CHAT", "EMAIL"] }));
  assert.equal((await bridge.claimInbound({ phone, text: "hi" })).claimed, false); // not sent on WhatsApp
  assert.equal(prisma.tables.chatMessage.length, 0);
  assert.equal((await bridge.claimInbound({ phone: "919000000000", text: "hi" })).claimed, false); // unknown person
});

test("a paused project does not claim", async () => {
  const { prisma, bridge } = setup();
  const { aiProject, freelancer } = seedProject(prisma);
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer));
  prisma.tables.aiPmProject[0].status = "PAUSED";
  assert.equal((await bridge.claimInbound({ phone: digits(freelancer.phone), text: "done" })).claimed, false);
});

test("taken over: the client's WhatsApp reply goes to the project chat for the manager, never to the bot", async () => {
  const prisma = createFakePrisma({ clock: () => NOW });
  const told = [];
  const bridge = createWhatsappBridge({ prisma, now: () => NOW, logger: quietLogger, notifyStaff: async (id, info) => told.push({ id, info }) });
  const { aiProject, client, project } = seedProject(prisma);
  Object.assign(prisma.tables.aiPmProject[0], { takeoverById: "pm_1", takeoverAt: new Date(NOW.getTime() - 72 * HOUR) });
  const phone = digits(client.phoneNumber);

  // No AI message was sent recently: a typed message is still claimed.
  const result = await bridge.claimInbound({ phone, text: "Can we talk about the home page?" });
  assert.equal(result.claimed, true);
  assert.equal(result.aiProjectId, aiProject.id);
  assert.equal(result.reply, null, "a person answers, not the bot");
  assert.equal(prisma.tables.chatMessage[0].content, `${VIA_WHATSAPP_PREFIX}Can we talk about the home page?`);
  assert.equal(prisma.tables.chatMessage[0].senderRole, "CLIENT");
  assert.equal(told[0].id, "pm_1");
  assert.equal(told[0].info.projectId, project.id);

  // Also while paused. A tap on another bot's button is still that bot's.
  prisma.tables.aiPmProject[0].status = "PAUSED";
  assert.equal((await bridge.claimInbound({ phone, text: "Are you there?" })).claimed, true);
  assert.equal((await bridge.claimInbound({ phone, text: "Pay now", buttonId: "sales_pay" })).claimed, false);

  // Handed back: as before (nothing sent recently, so not claimed).
  Object.assign(prisma.tables.aiPmProject[0], { status: "ACTIVE", takeoverById: null, takeoverAt: null });
  assert.equal((await bridge.claimInbound({ phone, text: "hello" })).claimed, false);
});

test("an aipm_ button is claimed even without a recent message", async () => {
  const { prisma, bridge } = setup();
  const { aiProject, freelancer } = seedProject(prisma);
  const result = await bridge.claimInbound({ phone: digits(freelancer.phone), text: "Done", buttonId: "aipm_status:done" });
  assert.equal(result.claimed, true);
  assert.equal(result.aiProjectId, aiProject.id);
});

test("two projects: the most recent outbound wins", async () => {
  const { prisma, bridge } = setup();
  const a = seedProject(prisma, { title: "Bloom Bakery website" });
  const b = seedProject(prisma, { title: "Spice Hub SEO" });
  // Same expert on both projects.
  prisma.tables.aiPmProject[1].freelancerId = a.freelancer.id;
  prisma.tables.aiPmOutbox.push(sentRow(a.aiProject, a.freelancer, { hoursAgo: 6 }));
  prisma.tables.aiPmOutbox.push(sentRow(prisma.tables.aiPmProject[1], a.freelancer, { hoursAgo: 1, kind: "ASK_LINK" }));
  const result = await bridge.claimInbound({ phone: digits(a.freelancer.phone), text: "here is the link https://x.test" });
  assert.equal(result.aiProjectId, b.aiProject.id);
});

test("two projects messaged together: ask with aipm_pick buttons, then save the waiting text to the picked one", async () => {
  const { prisma, bridge } = setup();
  const a = seedProject(prisma, { title: "Bloom Bakery website with a very long name" });
  const b = seedProject(prisma, { title: "Spice Hub SEO" });
  prisma.tables.aiPmProject[1].freelancerId = a.freelancer.id;
  prisma.tables.aiPmOutbox.push(sentRow(a.aiProject, a.freelancer, { hoursAgo: 7 }));
  prisma.tables.aiPmOutbox.push(sentRow(prisma.tables.aiPmProject[1], a.freelancer, { hoursAgo: 7 }));
  const phone = digits(a.freelancer.phone);

  const ask = await bridge.claimInbound({ phone, text: "all done today" });
  assert.equal(ask.claimed, true);
  assert.equal(ask.aiProjectId, null);
  assert.equal(ask.reply, "Which project is this update for?");
  assert.equal(ask.ask.length, 2);
  for (const option of ask.ask) {
    assert.match(option.id, /^aipm_pick:ai_\d+$/);
    assert.ok(option.title.length <= 20, option.title);
  }
  assert.equal(prisma.tables.chatMessage.length, 0);

  const picked = await bridge.claimInbound({ phone, text: "Spice Hub SEO", buttonId: `aipm_pick:${b.aiProject.id}` });
  assert.equal(picked.claimed, true);
  assert.equal(picked.aiProjectId, b.aiProject.id);
  assert.equal(prisma.tables.chatMessage.length, 1);
  assert.equal(prisma.tables.chatMessage[0].content, `${VIA_WHATSAPP_PREFIX}all done today`);
  assert.match(prisma.tables.chatConversation[0].service, new RegExp(`^CHAT:${b.project.id}:`));

  // The text named one project: no question needed.
  const named = await bridge.claimInbound({ phone, text: "Bloom Bakery website with a very long name: logo done" });
  assert.equal(named.aiProjectId, a.aiProject.id);
});

test("a pick for a project the person is not on is not saved anywhere", async () => {
  const { prisma, bridge } = setup();
  const a = seedProject(prisma);
  const other = seedProject(prisma, { title: "Someone else" });
  const result = await bridge.claimInbound({ phone: digits(a.freelancer.phone), text: "x", buttonId: `aipm_pick:${other.aiProject.id}` });
  assert.equal(result.claimed, true);
  assert.equal(result.aiProjectId, null);
  assert.equal(prisma.tables.chatMessage.length, 0);
});

test("a pick after a restart finds the waiting text in the WhatsApp inbox", async () => {
  const { prisma } = setup();
  const a = seedProject(prisma);
  prisma.tables.whatsAppMessage.push(
    { id: "w1", fromPhone: digits(a.freelancer.phone), direction: "INBOUND", messageType: "text", body: "logo done https://x.test/logo", createdAt: new Date(NOW.getTime() - 5 * 60 * 1000) },
    { id: "w2", fromPhone: digits(a.freelancer.phone), direction: "INBOUND", messageType: "interactive", body: "Bloom Bakery web", createdAt: new Date(NOW.getTime() - 1000) }
  );
  const fresh = createWhatsappBridge({ prisma, now: () => NOW, logger: quietLogger });
  const result = await fresh.claimInbound({ phone: digits(a.freelancer.phone), text: "Bloom Bakery web", buttonId: `aipm_pick:${a.aiProject.id}` });
  assert.equal(result.aiProjectId, a.aiProject.id);
  assert.equal(prisma.tables.chatMessage[0].content, `${VIA_WHATSAPP_PREFIX}logo done https://x.test/logo`);
});

test("Hinglish reply and never throws", async () => {
  const { prisma, bridge } = setup();
  const { aiProject, freelancer } = seedProject(prisma);
  prisma.tables.aiPmOutbox.push(sentRow(aiProject, freelancer));
  const result = await bridge.claimInbound({ phone: digits(freelancer.phone), text: "haan ho gaya bhai, link bhej raha hoon" });
  assert.equal(result.reply, "Theek hai, Bloom Bakery website ke liye aapka update note kar liya.");

  prisma.aiPmProject.findMany = async () => {
    throw new Error("db down");
  };
  const failed = await bridge.claimInbound({ phone: digits(freelancer.phone), text: "done" });
  assert.equal(failed.claimed, false);
  assert.equal((await bridge.claimInbound({ phone: "", text: "x" })).claimed, false);
});

test("end to end: messenger sends today's tasks on WhatsApp, the reply is claimed", async () => {
  const { prisma, bridge } = setup();
  const { aiProject, freelancer } = seedProject(prisma);
  const messenger = createMessenger({ prisma, now: () => NOW, logger: quietLogger, sendWhatsapp: async () => ({ ok: true, id: "wamid.9" }), sendEmail: async () => true });
  const sent = await messenger.enqueue(aiProject, { kind: "DAILY_TASKS", toRole: "FREELANCER", body: "Hi Aman, here are today's priority tasks.\n1. Fix the menu.", dedupeKey: "daily:2026-12-22" });
  assert.equal(sent.status, "SENT");
  const result = await bridge.claimInbound({ phone: digits(freelancer.phone), text: "1 done https://x.test", userId: freelancer.id });
  assert.equal(result.claimed, true);
  assert.equal(prisma.tables.chatConversation.length, 1); // same conversation as the AI's message
  assert.equal(prisma.tables.chatMessage.length, 2);
});
