// WS-F3: contact details in the project chat (backend/src/lib/chat-contact-privacy.js). The database
// keeps the original; the client and the expert get "[hidden]" everywhere (history, live socket,
// previews, notifications); staff get the original with a mark; staff and AI PM messages are never
// hidden; the switch lives in AI PM Control → Rules. Fakes only, no database.
import test from "node:test";
import assert from "node:assert/strict";

import {
  AI_PM_CHAT_SENDER_NAME,
  createChatContactPrivacy,
  isExemptChatMessage,
  isStaffRole,
  isStaffUser,
  presentChatMessageForViewer,
  staffRoomFor,
} from "../../../lib/chat-contact-privacy.js";
import { CONTACT_MASK } from "../../../lib/contact-mask.js";
import { AI_PM_SENDER_NAME } from "../constants.js";
import { AI_PM_SETTINGS_FIELDS, DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { createChatReader } from "../chat-reader.js";
import { createWhatsappBridge, VIA_WHATSAPP_PREFIX } from "../whatsapp-bridge.js";
import { createFakePrisma, quietLogger, seedProject } from "./messenger-fakes.mjs";

const H = CONTACT_MASK;
const quiet = { info() {}, warn() {}, error() {} };

const USERS = [
  { id: "client_1", role: "CLIENT", roles: ["CLIENT"] },
  { id: "fl_1", role: "FREELANCER", roles: ["FREELANCER", "CLIENT"] },
  { id: "pm_1", role: "PROJECT_MANAGER", roles: [] },
  { id: "admin_1", role: "ADMIN", roles: [] },
  { id: "multi_1", role: "FREELANCER", roles: ["FREELANCER", "ADMIN"] },
];

const fakePrisma = (users = USERS) => {
  const calls = [];
  return {
    calls,
    user: {
      findMany: async (args) => {
        calls.push(args);
        const ids = args?.where?.id?.in || [];
        return users.filter((user) => ids.includes(user.id));
      },
    },
  };
};

let seq = 0;
const message = (overrides = {}) => ({
  id: `m${++seq}`,
  conversationId: "conv_1",
  role: "user",
  senderId: "client_1",
  senderRole: "CLIENT",
  senderName: "Meera",
  content: "Call me on 98765 43210",
  attachment: null,
  createdAt: "2026-12-30T10:00:00.000Z",
  ...overrides,
});

// Socket.io-like fake: records every emit with its target rooms and excluded rooms.
const fakeIo = () => {
  const emits = [];
  const target = (rooms, except = []) => ({
    emit: (event, payload) => emits.push({ rooms, except, event, payload }),
    except: (room) => target(rooms, [...except, room]),
  });
  return { emits, to: (room) => target([room]) };
};
// What one socket in `rooms` receives.
const received = (io, rooms) =>
  io.emits.filter((e) => e.rooms.some((room) => rooms.includes(room)) && !e.except.some((room) => rooms.includes(room)));

test("the AI PM sender name matches the AI PM module", () => {
  assert.equal(AI_PM_CHAT_SENDER_NAME, AI_PM_SENDER_NAME);
});

test("staff roles and users: ADMIN, SUBADMIN and PROJECT_MANAGER (role or roles list)", () => {
  assert.equal(isStaffRole("ADMIN"), true);
  assert.equal(isStaffRole("SUBADMIN"), true);
  assert.equal(isStaffRole("project_manager"), true);
  assert.equal(isStaffRole("CLIENT"), false);
  assert.equal(isStaffRole("FREELANCER"), false);
  assert.equal(isStaffRole(null), false);
  assert.equal(isStaffUser({ role: "FREELANCER", roles: ["ADMIN"] }), true);
  assert.equal(isStaffUser({ role: "CLIENT", roles: ["FREELANCER"] }), false);
  assert.equal(isStaffUser(null), false);
});

test("exemptions: verified staff senders, the AI PM and the assistant; never a role the browser claims", () => {
  const staff = new Set(["pm_1", "admin_1"]);
  assert.equal(isExemptChatMessage(message({ senderId: "pm_1", senderRole: "PROJECT_MANAGER" }), staff), true);
  assert.equal(isExemptChatMessage(message({ senderId: "admin_1", senderRole: "ADMIN" }), staff), true);
  // A client who sends senderRole PROJECT_MANAGER / the AI PM's name is still a client.
  assert.equal(isExemptChatMessage(message({ senderId: "client_1", senderRole: "PROJECT_MANAGER" }), staff), false);
  assert.equal(isExemptChatMessage(message({ senderId: "client_1", senderName: AI_PM_SENDER_NAME, senderRole: "PROJECT_MANAGER" }), staff), false);
  // The AI PM writes with the human PM's id, or with no id when the project has no PM yet.
  assert.equal(isExemptChatMessage(message({ senderId: "pm_1", senderName: AI_PM_SENDER_NAME, senderRole: "PROJECT_MANAGER" }), staff), true);
  assert.equal(isExemptChatMessage(message({ senderId: null, senderName: AI_PM_SENDER_NAME, senderRole: "PROJECT_MANAGER" }), staff), true);
  assert.equal(isExemptChatMessage(message({ senderId: null, senderName: "Someone", senderRole: "CLIENT" }), staff), false);
  assert.equal(isExemptChatMessage(message({ role: "assistant", senderId: null }), staff), true);
});

test("presentChatMessageForViewer: hidden copy with a flag for parties, original with a mark for staff", () => {
  const original = message();
  const masked = { text: `Call me on ${H}`, masked: true, kinds: ["phone"] };
  assert.deepEqual(presentChatMessageForViewer(original, { masked, viewerIsStaff: false }), { ...original, content: `Call me on ${H}`, contactsHidden: true });
  assert.deepEqual(presentChatMessageForViewer(original, { masked, viewerIsStaff: true }), { ...original, contactsHidden: true, showsOriginal: true });
  assert.equal(presentChatMessageForViewer(original, { masked: null }), original);
  assert.equal(presentChatMessageForViewer(null, { masked }), null);
});

test("history for the client and the expert: details hidden, flag set, other messages untouched", async () => {
  const prisma = fakePrisma();
  const privacy = createChatContactPrivacy({ prisma, isEnabled: () => true, logger: quiet });
  const fromClient = message();
  const fromExpert = message({ senderId: "fl_1", senderRole: "FREELANCER", content: "Mail me at aman@gmail.com or pay aman@okaxis" });
  const plain = message({ content: "Budget is ₹20,000 for 5 to 10 photos by 30/12/2026" });
  const fromPm = message({ senderId: "pm_1", senderRole: "PROJECT_MANAGER", content: "PM here, my number is 98111 22233" });
  const fromAi = message({ senderId: "pm_1", senderName: AI_PM_SENDER_NAME, senderRole: "PROJECT_MANAGER", content: "Call the team on 1800-123-4567" });
  const attachmentOnly = message({ content: null, attachment: { name: "logo-9876543210.png", url: "/api/images/chat/x.png" } });

  const out = await privacy.presentMessages([fromClient, fromExpert, plain, fromPm, fromAi, attachmentOnly], { viewerIsStaff: false });
  assert.equal(out[0].content, `Call me on ${H}`);
  assert.equal(out[0].contactsHidden, true);
  assert.equal(out[0].showsOriginal, undefined);
  assert.equal(out[1].content, `Mail me at ${H} or pay ${H}`);
  assert.equal(out[2], plain, "nothing to hide: same object");
  assert.equal(out[3], fromPm, "staff message never hidden");
  assert.equal(out[4], fromAi, "AI PM message never hidden");
  assert.equal(out[5], attachmentOnly, "attachments are never touched");
  assert.equal(fromClient.content, "Call me on 98765 43210", "the stored message is not changed");
  // One role lookup for the senders of the messages that had something to hide.
  assert.equal(prisma.calls.length, 1);
  assert.deepEqual(prisma.calls[0].where.id.in.sort(), ["client_1", "fl_1", "pm_1"]);
});

test("history for staff: the original text with the mark", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  const [out] = await privacy.presentMessages([message()], { viewerIsStaff: true });
  assert.equal(out.content, "Call me on 98765 43210");
  assert.equal(out.contactsHidden, true);
  assert.equal(out.showsOriginal, true);
});

test("viewerIsStaff as a function is only called when something is hidden", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  let asked = 0;
  const viewerIsStaff = async () => {
    asked += 1;
    return true;
  };
  await privacy.presentMessages([message({ content: "hello" })], { viewerIsStaff });
  assert.equal(asked, 0);
  const [out] = await privacy.presentMessages([message()], { viewerIsStaff });
  assert.equal(asked, 1);
  assert.equal(out.showsOriginal, true);
  // A failing check counts as "not staff" (the safe side).
  const [safe] = await privacy.presentMessages([message()], { viewerIsStaff: async () => { throw new Error("db down"); } });
  assert.equal(safe.content, `Call me on ${H}`);
});

test("switch off: everyone sees the original, no flags, no role lookup", async () => {
  const prisma = fakePrisma();
  const privacy = createChatContactPrivacy({ prisma, isEnabled: async () => false, logger: quiet });
  const original = message();
  const [out] = await privacy.presentMessages([original], { viewerIsStaff: false });
  assert.equal(out, original);
  assert.equal(await privacy.partyText(original), "Call me on 98765 43210");
  assert.deepEqual(await privacy.staffMarks([original]), [{}]);
  assert.equal(prisma.calls.length, 0);
});

test("the switch is not even read when nothing needs hiding; a failing switch read keeps details hidden", async () => {
  let reads = 0;
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => { reads += 1; return true; }, logger: quiet });
  await privacy.presentMessages([message({ content: "₹20,000 for 5 pages" })]);
  assert.equal(reads, 0);
  const broken = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: async () => { throw new Error("no table"); }, logger: quiet });
  assert.equal(await broken.partyText(message()), `Call me on ${H}`);
});

test("a failing role lookup hides the details (never shows the original by mistake)", async () => {
  const prisma = { user: { findMany: async () => { throw new Error("db down"); } } };
  const privacy = createChatContactPrivacy({ prisma, isEnabled: () => true, logger: quiet });
  const [out] = await privacy.presentMessages([message({ senderId: "pm_1", senderRole: "PROJECT_MANAGER" })]);
  assert.equal(out.content, `Call me on ${H}`);
});

test("a staff account with ADMIN only in its roles list is staff", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  const [out] = await privacy.presentMessages([message({ senderId: "multi_1", senderRole: "FREELANCER" })]);
  assert.equal(out.contactsHidden, undefined);
  assert.equal(await privacy.isStaffUserId("multi_1"), true);
  assert.equal(await privacy.isStaffUserId("fl_1"), false);
  assert.equal(await privacy.isStaffUserId(null), false);
});

test("partyText: the notification / email / WhatsApp preview is always the hidden copy", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  assert.equal(await privacy.partyText(message()), `Call me on ${H}`);
  assert.equal(await privacy.partyText(message({ content: "see you at 5" })), "see you at 5");
  assert.equal(await privacy.partyText(message({ senderId: "admin_1", senderRole: "ADMIN" })), "Call me on 98765 43210");
  assert.equal(await privacy.partyText(null), "");
});

test("staffMarks: marks for staff views that build their own message shape", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  const marks = await privacy.staffMarks([message(), message({ content: "ok" }), message({ senderId: "pm_1", senderRole: "PROJECT_MANAGER" })]);
  assert.deepEqual(marks, [{ contactsHidden: true, showsOriginal: true }, {}, {}]);
});

test("live socket: the client and the expert get the hidden copy, staff sockets get the original, once each", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  const io = fakeIo();
  await privacy.emitToConversation(io, "conv_1", message());
  const clientGot = received(io, ["conv_1"]);
  const staffGot = received(io, ["conv_1", staffRoomFor("conv_1")]);
  assert.equal(clientGot.length, 1);
  assert.equal(clientGot[0].event, "chat:message");
  assert.equal(clientGot[0].payload.content, `Call me on ${H}`);
  assert.equal(clientGot[0].payload.contactsHidden, true);
  assert.equal(staffGot.length, 1);
  assert.equal(staffGot[0].payload.content, "Call me on 98765 43210");
  assert.equal(staffGot[0].payload.showsOriginal, true);
});

test("live socket: nothing to hide → one plain emit to the room", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  const io = fakeIo();
  const plain = message({ content: "Done with the menu page" });
  await privacy.emitToConversation(io, "conv_1", plain);
  assert.deepEqual(io.emits, [{ rooms: ["conv_1"], except: [], event: "chat:message", payload: plain }]);
  await privacy.emitToConversation(null, "conv_1", plain); // no socket server: nothing happens
  await privacy.emitToConversation(io, "", plain);
  assert.equal(io.emits.length, 1);
});

test("live socket without except(): everyone gets the hidden copy (never the original)", async () => {
  const privacy = createChatContactPrivacy({ prisma: fakePrisma(), isEnabled: () => true, logger: quiet });
  const emits = [];
  const io = { to: (room) => ({ emit: (event, payload) => emits.push({ room, payload }) }) };
  await privacy.emitToConversation(io, "conv_1", message());
  assert.equal(emits.length, 1);
  assert.equal(emits[0].payload.content, `Call me on ${H}`);
});

test("Rules switch: 'Hide contact details in the project chat', on by default, can be turned off", () => {
  const field = AI_PM_SETTINGS_FIELDS.find((entry) => entry.key === "hideChatContacts");
  assert.ok(field, "listed on the Rules tab");
  assert.equal(field.type, "boolean");
  assert.equal(field.group, "messages");
  assert.equal(DEFAULT_AI_PM_SETTINGS.hideChatContacts, true);
  assert.equal(resolveAiPmSettings({}).hideChatContacts, true);
  assert.equal(resolveAiPmSettings({ hideChatContacts: false }).hideChatContacts, false);
  assert.equal(resolveAiPmSettings({ hideChatContacts: "nonsense" }).hideChatContacts, true);
  assert.deepEqual(validateAiPmSettings({ hideChatContacts: false }), { stored: { hideChatContacts: false }, errors: [] });
  assert.deepEqual(validateAiPmSettings({ hideChatContacts: true }), { stored: {}, errors: [] });
});

test("AI PM chat reader: the AI reads client and expert words with contact details hidden", async () => {
  const OWNER = "u_owner";
  const FL = "u_fl";
  const prisma = {
    project: { findUnique: async () => ({ id: "p1", ownerId: OWNER }) },
    chatConversation: { findMany: async () => [{ id: "c1", service: `CHAT:p1:${OWNER}:${FL}` }] },
    chatMessage: {
      findMany: async () => [
        { id: "a", conversationId: "c1", senderId: OWNER, content: "Change the header. Call me on 98765 43210", createdAt: new Date("2026-12-21T09:00:00Z"), deleted: false },
        { id: "b", conversationId: "c1", senderId: FL, content: "[via WhatsApp] 1 done https://bloom.test/menu, my wa.me/919111111111", createdAt: new Date("2026-12-21T10:00:00Z"), deleted: false },
        { id: "c", conversationId: "c1", senderId: "u_pm", senderName: "Ravi", content: "Team line: 98111 22233", createdAt: new Date("2026-12-21T11:00:00Z"), deleted: false },
      ],
    },
  };
  const reader = createChatReader({ prisma, llm: null, logger: quiet });
  const out = await reader.loadNewMessages({ id: "ai_1", projectId: "p1", clientId: OWNER, freelancerId: FL }, {});
  assert.equal(out[0].content, `Change the header. Call me on ${H}`);
  assert.equal(out[1].content, `1 done https://bloom.test/menu, my ${H}`, "work links stay, contact links go");
  assert.equal(out[2].content, "Team line: 98111 22233", "Catalance team messages are read as written");
});

test("WhatsApp bridge: the reply is saved as typed; the live copy hides details from the parties", async () => {
  const NOW = new Date("2026-12-22T11:30:00Z");
  const prisma = createFakePrisma({ clock: () => NOW });
  const { aiProject, freelancer, pm } = seedProject(prisma);
  freelancer.role = "FREELANCER";
  pm.role = "PROJECT_MANAGER";
  prisma.tables.aiPmOutbox.push({
    id: "out_1",
    aiProjectId: aiProject.id,
    kind: "DAILY_TASKS",
    toRole: "FREELANCER",
    toUserId: freelancer.id,
    channels: ["CHAT", "WHATSAPP"],
    body: "tasks",
    status: "SENT",
    sentAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    deliveries: [{ channel: "WHATSAPP", ok: true }],
    createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
  });
  const io = fakeIo();
  const privacy = createChatContactPrivacy({ prisma, isEnabled: () => true, logger: quiet });
  const bridge = createWhatsappBridge({
    prisma,
    now: () => NOW,
    logger: quietLogger,
    emitChat: (conversationId, serialized) => privacy.emitToConversation(io, conversationId, serialized),
  });
  const result = await bridge.claimInbound({ phone: String(freelancer.phone).replace(/\D/g, ""), text: "1 done, call me 98765 43210" });
  assert.equal(result.claimed, true);
  const stored = prisma.tables.chatMessage[0];
  assert.equal(stored.content, `${VIA_WHATSAPP_PREFIX}1 done, call me 98765 43210`, "the database keeps the original");
  const conversationId = stored.conversationId;
  const partyCopies = received(io, [conversationId]);
  const staffCopies = received(io, [conversationId, staffRoomFor(conversationId)]);
  assert.equal(partyCopies.length, 1);
  assert.equal(partyCopies[0].payload.content, `${VIA_WHATSAPP_PREFIX}1 done, call me ${H}`);
  assert.equal(staffCopies.length, 1);
  assert.equal(staffCopies[0].payload.content, stored.content);
});
