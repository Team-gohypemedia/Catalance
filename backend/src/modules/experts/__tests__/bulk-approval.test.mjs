// Round 8 (P2): Admin → Approvals → "Bulk review" (modules/experts/bulk-approval.js). Fake prisma, no DB.
// Made-up experts (example.com).
import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_BULK_APPROVE,
  bulkApproveExperts,
  checkBulkFilters,
  createNoticeQueue,
  expertServiceKeys,
  listBulkCandidates,
  profileScoreOf,
} from "../bulk-approval.js";

const samples = [
  { id: "s1", title: "Cafe site", link: "https://example.com/a" },
  { id: "s2", title: "Salon site", link: "https://example.com/b" },
  { id: "s3", title: "Gym site", link: "https://example.com/c" },
];

const expert = (id, { services = ["web-development"], complete = true, kyc = "PENDING", full = false, status = "PENDING_APPROVAL", createdAt = "2026-12-01T00:00:00Z" } = {}) => ({
  id,
  fullName: `Expert ${id}`,
  email: `${id}@example.com`,
  role: "FREELANCER",
  roles: [],
  status,
  onboardingComplete: status === "ACTIVE",
  isVerified: true,
  createdAt: new Date(createdAt),
  avatar: full ? "https://example.com/p.png" : null,
  freelancerProfile: {
    professionalBio: complete ? "I build fast websites for small shops and cafes." : "",
    services,
    serviceDetails: complete ? { [services[0] || "web"]: { skillsAndTechnologies: ["React"] } } : {},
    kycStatus: kyc,
    city: full ? "Pune" : null,
    country: full ? "India" : null,
    resume: full ? "https://example.com/cv.pdf" : null,
    workExperience: full ? [{ title: "Developer" }] : [],
    deliveryPolicyAccepted: full,
    communicationPolicyAccepted: full,
  },
  freelancerProjects: complete ? samples : [],
  _count: { freelancerSkills: complete ? 2 : 0 },
});

const fakeDb = (users) => {
  const byId = new Map(users.map((user) => [user.id, structuredClone(user)]));
  const calls = { findMany: [] };
  return {
    byId,
    calls,
    whatsAppBotSetting: { findUnique: async () => null, upsert: async () => ({}) },
    user: {
      findMany: async (args) => {
        calls.findMany.push(args);
        return [...byId.values()].filter((user) => user.status === "PENDING_APPROVAL" || (user.status === "ACTIVE" && !user.onboardingComplete)).map((user) => structuredClone(user));
      },
      findUnique: async ({ where }) => structuredClone(byId.get(where.id) || null),
      update: async ({ where, data }) => Object.assign(byId.get(where.id), data),
    },
    freelancerProfile: {
      upsert: async ({ where, update }) => {
        const user = byId.get(where.userId);
        user.freelancerProfile = { ...(user.freelancerProfile || {}), ...update };
        return user.freelancerProfile;
      },
    },
  };
};

test("bulk review: profile score and services", () => {
  assert.ok(profileScoreOf(expert("a", { full: true })) >= 90);
  assert.ok(profileScoreOf(expert("b", { complete: false })) < 50);
  assert.deepEqual(expertServiceKeys(expert("c", { services: ["SEO / GMB", "Website Development"] })).sort(), ["seo", "web_development"]);
  assert.deepEqual(checkBulkFilters({ minScore: "150", kyc: "approved", onlyComplete: "false", service: "seo-gmb" }), {
    service: "seo",
    minScore: 100,
    kyc: "APPROVED",
    onlyComplete: false,
    search: "",
  });
  assert.equal(checkBulkFilters({}).kyc, "any");
  assert.equal(checkBulkFilters({}).onlyComplete, true, "complete profiles only by default: the others can't be approved");
});

test("bulk review: filter by service, minimum score and KYC; best profiles first", async () => {
  const db = fakeDb([
    expert("web_full", { full: true, kyc: "APPROVED" }),
    expert("web_basic", { kyc: "PENDING" }),
    expert("seo_full", { services: ["seo"], full: true, kyc: "APPROVED" }),
    expert("web_empty", { complete: false }),
    expert("approved", { status: "ACTIVE" }),
  ]);
  db.byId.get("approved").onboardingComplete = true;
  const all = await listBulkCandidates(db, {});
  assert.deepEqual(all.rows.map((row) => row.id).sort(), ["seo_full", "web_basic", "web_full"], "complete profiles only; approved experts are not listed");
  assert.equal(all.pendingTotal, 4);
  assert.deepEqual(all.services.find((entry) => entry.key === "web_development"), { key: "web_development", label: "Web development", count: 3 });
  const web = await listBulkCandidates(db, { service: "Website Development" });
  assert.deepEqual(web.rows.map((row) => row.id), ["web_full", "web_basic"], "best score first");
  const kyc = await listBulkCandidates(db, { kyc: "APPROVED" });
  assert.deepEqual(kyc.rows.map((row) => row.id).sort(), ["seo_full", "web_full"]);
  const scored = await listBulkCandidates(db, { minScore: 90 });
  assert.ok(scored.rows.every((row) => row.profileScore >= 90));
  const everyone = await listBulkCandidates(db, { onlyComplete: false });
  assert.equal(everyone.total, 4);
  assert.ok(db.calls.findMany[0].take >= 760, "reads enough pending experts at once");
});

test("bulk approve: the same approval as one by one; incomplete ones are left; counts come back", async () => {
  const db = fakeDb([expert("e1"), expert("e2"), expert("e3", { complete: false }), { ...expert("client"), role: "CLIENT" }]);
  db.byId.get("e2").status = "ACTIVE";
  db.byId.get("e2").onboardingComplete = true; // already approved
  const sent = [];
  const result = await bulkApproveExperts(db, { userIds: ["e1", "e2", "e3", "client", "nobody", "e1"], actorId: "admin_1", notify: async (userId, payload) => sent.push({ userId, title: payload.title }), gapMs: 0 });
  assert.deepEqual(result.counts, { approved: 1, alreadyApproved: 1, notComplete: 1, skipped: 2, failed: 0 });
  assert.equal(db.byId.get("e1").status, "ACTIVE");
  assert.equal(db.byId.get("e1").onboardingComplete, true);
  assert.equal(db.byId.get("e1").freelancerProfile.reviewStatus, "APPROVED");
  assert.equal(db.byId.get("e1").freelancerProfile.reviewedById, "admin_1");
  assert.equal(db.byId.get("e3").status, "PENDING_APPROVAL", "an incomplete profile is not approved");
  assert.match(result.notComplete[0].reason, /not complete/);
  await result.noticesDone;
  assert.deepEqual(sent, [{ userId: "e1", title: "Account Activated" }], "one notice per newly approved expert");
});

test("bulk approve: at most 200 per request, at least one", async () => {
  const db = fakeDb([]);
  await assert.rejects(bulkApproveExperts(db, { userIds: [] }), /at least one/);
  const many = Array.from({ length: MAX_BULK_APPROVE + 1 }, (_, index) => `x${index}`);
  await assert.rejects(bulkApproveExperts(db, { userIds: many }), /at most 200/);
});

test("bulk approve: notices go one after another in the background, never all at once", async () => {
  let running = 0;
  let most = 0;
  const order = [];
  const queue = createNoticeQueue({
    gapMs: 0,
    logger: { warn() {} },
    notify: async (userId) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(userId);
      running -= 1;
      if (userId === "b") throw new Error("mail server busy");
    },
  });
  await Promise.all(["a", "b", "c"].map((id) => queue.push(id, {})));
  assert.deepEqual(order, [], "push returns before any notice is sent");
  await queue.done();
  assert.deepEqual(order, ["a", "b", "c"], "in order, a failure does not stop the rest");
  assert.equal(most, 1, "one at a time");
  assert.equal(queue.queued, 3);
});
