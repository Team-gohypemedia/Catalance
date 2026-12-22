// The optional AI project manager hook in agent.js: claimed replies get the bridge's answer and stop;
// with no bridge, an unclaimed message or a bridge error, the agent behaves exactly as before.

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";

const SECRET = "s".repeat(40);
const PHONE = "919111111111";
const quiet = { info() {}, warn() {}, error() {} };

const makePlatform = () => ({
  findUserByPhone: async (phone) => (phone === PHONE ? { id: "fl_1", fullName: "Aman Verma", role: "FREELANCER", roles: ["FREELANCER"], phone: PHONE } : null),
  getUser: async (id) => (id === "fl_1" ? { id: "fl_1", fullName: "Aman Verma", role: "FREELANCER", roles: ["FREELANCER"], phone: PHONE } : null),
  listServices: async () => [],
  listFreelancerProposals: async () => [],
  hasRecentAdminReply: async () => false,
  notifyAdminsOfHandoff: async () => 1,
});

const setup = (aiPmBridge) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const agent = createAgent({ platform: makePlatform(), store, sender, llm: null, frontendUrl: "https://catalance.test", jwtSecret: SECRET, logger: quiet, aiPmBridge });
  const say = async (text, buttonId = null, phone = PHONE) => {
    const before = sender.outbox.length;
    const result = await agent.handleMessage({ phone, text, buttonId, senderName: "Aman" });
    return { result, out: sender.outbox.slice(before) };
  };
  return { say, sender };
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("claimed reply: bridge reply is sent, onClaimed fires, normal flow is skipped", async () => {
  const calls = [];
  const bridge = {
    claimInbound: async (input) => (calls.push(["claim", input]), { claimed: true, aiProjectId: "ai_1", chatMessageId: "m1", reply: "Got it, I've noted your update for Bloom Bakery website." }),
    onClaimed: async (id, result) => calls.push(["event", id, result.chatMessageId]),
  };
  const { say } = setup(bridge);
  const { result, out } = await say("1 done https://x.test");
  await tick();
  assert.equal(result.status, "handled");
  assert.equal(result.aiPm, true);
  assert.equal(out.length, 1);
  assert.equal(out[0].text, "Got it, I've noted your update for Bloom Bakery website.");
  assert.deepEqual(calls[0], ["claim", { phone: PHONE, text: "1 done https://x.test", buttonId: null, senderName: "Aman", userId: "fl_1" }]);
  assert.deepEqual(calls[1], ["event", "ai_1", "m1"]);
});

test("ambiguous project: pick buttons are sent and no event fires yet", async () => {
  let events = 0;
  const bridge = {
    claimInbound: async () => ({ claimed: true, aiProjectId: null, reply: "Which project is this update for?", ask: [{ id: "aipm_pick:ai_1", title: "Bloom Bakery" }, { id: "aipm_pick:ai_2", title: "Spice Hub SEO" }] }),
    onClaimed: async () => (events += 1),
  };
  const { say } = setup(bridge);
  const { out } = await say("all done");
  await tick();
  const ids = out[0].message.interactive.action.buttons.map((b) => b.reply.id);
  assert.deepEqual(ids, ["aipm_pick:ai_1", "aipm_pick:ai_2"]);
  assert.equal(events, 0);
});

const normalReply = async (bridge) => {
  const { say } = setup(bridge);
  return (await say("menu")).out.map((entry) => entry.text);
};

test("unclaimed, throwing or missing bridge: the agent behaves exactly as without it", async () => {
  const baseline = await normalReply(null);
  assert.ok(baseline.length > 0);
  assert.deepEqual(await normalReply({ claimInbound: async () => ({ claimed: false }) }), baseline);
  assert.deepEqual(await normalReply({ claimInbound: async () => { throw new Error("db down"); } }), baseline);
  assert.deepEqual(await normalReply({}), baseline);
  // A failing engine trigger never breaks the turn.
  const { say } = setup({ claimInbound: async () => ({ claimed: true, aiProjectId: "ai_1", reply: "ok" }), onClaimed: async () => { throw new Error("engine down"); } });
  const { result } = await say("done");
  await tick();
  assert.equal(result.status, "handled");
});

test("unknown numbers never reach the bridge", async () => {
  let called = 0;
  const { say } = setup({ claimInbound: async () => ((called += 1), { claimed: true, reply: "x" }) });
  await say("hi", null, "919000000001");
  assert.equal(called, 0);
});
