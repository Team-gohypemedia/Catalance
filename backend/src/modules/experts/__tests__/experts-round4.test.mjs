// Round 4 (C1): approval gate helper, internal team list, profile check, expert rules, client label,
// owner stripping for experts, admin review (approve / reject / KYC) and the WhatsApp expert ranking.
// Fake prisma, no DB. Made-up people only (example.com).
import test from "node:test";
import assert from "node:assert/strict";

import {
  APPROVED_EXPERT_WHERE,
  APPROVED_FREELANCER_WHERE,
  expertApprovalState,
  filterApprovedExperts,
  isApprovedExpert,
  withApprovedExpert,
} from "../approval.js";
import {
  INTERNAL_TEAM_KEY,
  clearInternalTeamCache,
  isInternalExpert,
  listInternalExpertIds,
  restoreInternalTeamVersion,
  setInternalExpert,
} from "../internal-team.js";
import { checkExpertProfile, describeMissing, normalizeProfileRules, profileRulesSetting } from "../profile-completeness.js";
import { clientBusinessLabel, isExpertHiredOnProject, presentOwnerForUnhiredExpert } from "../client-label.js";
import { presentProjectForFreelancer } from "../../projects/freelancer-view.js";
import { approveExpertAccount, listApprovals, rejectExpertAccount, reviewExpertKyc } from "../admin-review.js";
import {
  DEFAULT_MATCHING_RULES,
  matchingRulesSetting,
  normalizeMatchingRules,
  rankExpertCards,
} from "../../whatsapp-agent/sales/matching-rules.js";
import { createExpertFinder } from "../../whatsapp-agent/sales/experts.js";

// ------------------------------------------------------------------ fakes
const fakeVersions = () => {
  const rows = [];
  return {
    rows,
    save: async ({ scope, value, note, userId }) => {
      const row = { id: `v${rows.length + 1}`, scope, value: structuredClone(value), note, createdById: userId, createdAt: new Date() };
      rows.unshift(row);
      return row.id;
    },
    list: async (scope) => rows.filter((row) => row.scope === scope).map(({ value, ...rest }) => rest),
    get: async (id) => rows.find((row) => row.id === id) || null,
  };
};

const settingsDb = (initial = {}) => {
  const store = new Map(Object.entries(initial));
  let reads = 0;
  return {
    store,
    reads: () => reads,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => {
        reads += 1;
        return store.has(where.key) ? { key: where.key, value: structuredClone(store.get(where.key)), updatedAt: new Date(), updatedById: null } : null;
      },
      upsert: async ({ where, create, update }) => {
        store.set(where.key, structuredClone(store.has(where.key) ? update.value : create.value));
        return { key: where.key };
      },
    },
  };
};

// ------------------------------------------------------------------ approval
test("approval: approved = ACTIVE + onboarding complete; pending, suspended and half-done are not", () => {
  assert.equal(isApprovedExpert({ status: "ACTIVE", onboardingComplete: true }), true);
  assert.equal(isApprovedExpert({ status: "PENDING_APPROVAL", onboardingComplete: true }), false);
  assert.equal(isApprovedExpert({ status: "ACTIVE", onboardingComplete: false }), false);
  assert.equal(isApprovedExpert({ status: "SUSPENDED", onboardingComplete: true }), false);
  assert.equal(isApprovedExpert(null), false);
  assert.equal(expertApprovalState({ status: "PENDING_APPROVAL", onboardingComplete: true }), "PENDING");
  assert.equal(expertApprovalState({ status: "SUSPENDED" }), "SUSPENDED");
  assert.equal(expertApprovalState({ status: "ACTIVE", onboardingComplete: true }), "APPROVED");
  assert.deepEqual(APPROVED_EXPERT_WHERE, { status: "ACTIVE", onboardingComplete: true });
  assert.equal(APPROVED_FREELANCER_WHERE.status, "ACTIVE");
  assert.deepEqual(withApprovedExpert({ OR: [{ a: 1 }] }), { AND: [{ OR: [{ a: 1 }] }, { status: "ACTIVE", onboardingComplete: true }] });
  assert.deepEqual(withApprovedExpert(), { status: "ACTIVE", onboardingComplete: true });
  assert.deepEqual(filterApprovedExperts([{ id: "a", status: "ACTIVE", onboardingComplete: true }, { id: "b", status: "PENDING_APPROVAL", onboardingComplete: true }]).map((u) => u.id), ["a"]);
});

// ------------------------------------------------------------------ internal team
test("internal team: list, add, remove, cached reads, a copy before each change, restore", async () => {
  const db = settingsDb();
  const versions = fakeVersions();
  assert.deepEqual(await listInternalExpertIds(db), []);
  assert.equal(await isInternalExpert(db, "exp_1"), false);
  assert.deepEqual(await setInternalExpert(db, "exp_1", true, "admin_1", { versions }), { changed: true, ids: ["exp_1"] });
  assert.deepEqual(await setInternalExpert(db, "exp_2", true, "admin_1", { versions }), { changed: true, ids: ["exp_1", "exp_2"] });
  assert.deepEqual(await setInternalExpert(db, "exp_2", true, "admin_1", { versions }), { changed: false, ids: ["exp_1", "exp_2"] });
  assert.equal(await isInternalExpert(db, "exp_2"), true);
  const readsBefore = db.reads();
  await listInternalExpertIds(db);
  await isInternalExpert(db, "exp_1");
  assert.equal(db.reads(), readsBefore, "cached for 30 s");
  await setInternalExpert(db, "exp_1", false, "admin_1", { versions });
  assert.deepEqual(await listInternalExpertIds(db), ["exp_2"]);
  assert.equal(db.store.get(INTERNAL_TEAM_KEY).updatedById, "admin_1");
  // copies: [] → [exp_1] → [exp_1, exp_2] (newest first)
  assert.deepEqual(versions.rows.map((row) => row.value.expertIds), [["exp_1", "exp_2"], ["exp_1"], []]);
  await restoreInternalTeamVersion(db, versions.rows[0].id, "admin_1", { versions });
  assert.deepEqual(await listInternalExpertIds(db), ["exp_1", "exp_2"]);
  await assert.rejects(() => setInternalExpert(db, "bad id!", true, null, { versions }), /valid expert id/);
});

test("internal team: reads never throw (no table, failing table)", async () => {
  assert.deepEqual(await listInternalExpertIds(null), []);
  assert.deepEqual(await listInternalExpertIds({}), []);
  const broken = { whatsAppBotSetting: { findUnique: async () => { throw new Error("relation does not exist"); } } };
  clearInternalTeamCache(broken);
  assert.deepEqual(await listInternalExpertIds(broken), []);
  assert.equal(await isInternalExpert(broken, "x"), false);
});

// ------------------------------------------------------------------ profile check
const fullProfile = {
  profileDetails: { professionalBio: "I build fast websites for cafes.", skills: ["React"], serviceDetails: {} },
  freelancerProjects: [{ title: "Cafe site", link: "https://a.example.com" }, { title: "Shop", link: "https://b.example.com" }, { title: "Clinic", link: "https://c.example.com" }],
};

test("profile check: bio, 3 work samples and 1 skill by default; says what is missing", () => {
  assert.equal(checkExpertProfile(fullProfile).complete, true);
  const empty = checkExpertProfile({ profileDetails: {}, freelancerProjects: [{ title: "One", link: "https://x.example.com" }] });
  assert.equal(empty.complete, false);
  assert.deepEqual(empty.missing.map((m) => m.key), ["bio", "work_samples", "skills"]);
  assert.match(describeMissing(empty), /a bio \(0 now\), at least 3 work samples \(1 now\), at least 1 skill \(0 now\)/);
  // case studies in the service details count, the same link twice counts once
  const withCases = checkExpertProfile({
    profileDetails: { professionalBio: "Bio", serviceDetails: { web: { skillsAndTechnologies: ["Figma"], caseStudies: [{ title: "A", projectLink: "https://a.example.com" }, { title: "D", projectLink: "https://d.example.com" }] } } },
    freelancerProjects: [{ title: "A again", link: "https://a.example.com" }, { title: "B", link: "https://b.example.com" }],
  });
  assert.equal(withCases.counts.workSamples, 3);
  assert.equal(withCases.complete, true);
  // admin can change the numbers
  assert.equal(checkExpertProfile(fullProfile, { minWorkSamples: 5 }).complete, false);
  assert.equal(checkExpertProfile({ profileDetails: {} }, { enabled: false }).complete, true);
  assert.equal(normalizeProfileRules({ minWorkSamples: "x" }).ok, false);
  assert.deepEqual(normalizeProfileRules({}).value, { enabled: true, requireBio: true, minBioChars: 1, minWorkSamples: 3, minSkills: 1 });
});

test("profile rules setting: Save, History (a copy before), Restore", async () => {
  const db = settingsDb();
  const versions = fakeVersions();
  profileRulesSetting.clear(db);
  assert.equal((await profileRulesSetting.read(db)).saved, false);
  await profileRulesSetting.save(db, { minWorkSamples: 2 }, "admin_1", { versions });
  assert.equal((await profileRulesSetting.get(db)).minWorkSamples, 2);
  await assert.rejects(() => profileRulesSetting.save(db, { minSkills: -1 }, "admin_1", { versions }), (error) => error.statusCode === 400 && error.errors.length === 1);
  await profileRulesSetting.restore(db, versions.rows[0].id, "admin_1", { versions });
  assert.equal((await profileRulesSetting.get(db)).minWorkSamples, 3, "back to the copy saved before the change");
});

// ------------------------------------------------------------------ client label + owner stripping
const ownerRow = { id: "client_1", fullName: "Priya Example", email: "priya@example.com", phone: "9XXXXXXXXX", passwordHash: "x", avatar: "https://cdn.example.com/p.jpg" };

test("client label: business name, else business type + service, never the client's name", () => {
  assert.equal(clientBusinessLabel({ businessName: "Brew Point", clientName: "Priya Example" }), "Brew Point");
  assert.equal(clientBusinessLabel({ businessCategory: "Restaurant", serviceType: "Website Development", clientName: "Priya Example" }), "Restaurant · Website Development");
  assert.equal(clientBusinessLabel({ clientName: "Priya Example" }), "Catalance client");
  assert.deepEqual(presentOwnerForUnhiredExpert(ownerRow, { businessName: "Brew Point" }), { id: "client_1", fullName: "Brew Point", name: "Brew Point", businessName: "Brew Point", clientHidden: true });
  assert.equal(isExpertHiredOnProject({ proposals: [{ freelancerId: "exp_1", status: "ACCEPTED" }] }, { viewerId: "exp_1" }), true);
  assert.equal(isExpertHiredOnProject({ proposals: [{ freelancerId: "exp_1", status: "PENDING" }] }, { viewerId: "exp_1" }), false);
});

test("freelancer view: before hire the owner is only the business name (no email/phone); after hire unchanged", () => {
  const project = {
    id: "proj_1",
    businessName: "Brew Point",
    clientName: "Priya Example",
    budget: 20000,
    description: "Client Name: Priya Example\nBusiness Name: Brew Point\n- **Client:** Priya Example\nA website for Priya Example's cafe",
    proposalJson: { clientName: "Priya Example", summary: "Made for Priya Example" },
    owner: ownerRow,
    proposals: [{ id: "p1", freelancerId: "exp_1", status: "PENDING", amount: 10000 }],
  };
  const invited = presentProjectForFreelancer(project, { viewerId: "exp_1" });
  assert.equal(invited.owner.fullName, "Brew Point");
  assert.equal(invited.owner.email, undefined);
  assert.equal(invited.owner.phone, undefined);
  assert.equal(invited.owner.avatar, undefined);
  assert.equal(invited.clientName, "Brew Point");
  assert.ok(!JSON.stringify(invited).includes("Priya"), "the client's name never reaches the expert before hire");
  assert.match(invited.description, /Client Name: Brew Point/);
  assert.match(invited.description, /Client Goals|Brew Point's cafe/i);
  const hired = presentProjectForFreelancer({ ...project, proposals: [{ id: "p1", freelancerId: "exp_1", status: "ACCEPTED", amount: 10000 }] }, { viewerId: "exp_1" });
  assert.equal(hired.owner.fullName, "Priya Example", "a running project keeps the client details");
  assert.equal(hired.owner.passwordHash, undefined);
  // proposal payloads (GET /proposals) pass the own proposal
  const viaProposal = presentProjectForFreelancer({ ...project, proposals: undefined }, { viewerId: "exp_1", ownProposal: { freelancerId: "exp_1", status: "QUOTED" } });
  assert.equal(viaProposal.owner.fullName, "Brew Point");
});

// ------------------------------------------------------------------ matching rules
const card = (id, extra = {}) => ({ freelancerId: id, name: id, price: 5000, rating: null, reviewCount: 0, _serviceMatch: true, _band: 5, _rank: 0, _matchPercent: 50, _openToWork: true, ...extra });

test("matching rules: defaults reproduce the old order (priced first, service, fit band, rating, reviews, rank)", () => {
  const cards = [
    card("unpriced", { price: null, _band: 9, _rank: 0 }),
    card("low_band", { _band: 3, _rank: 1 }),
    card("rated", { _band: 5, rating: 4.8, reviewCount: 3, _rank: 2 }),
    card("rated_more", { _band: 5, rating: 4.8, reviewCount: 9, _rank: 3 }),
    card("related", { _serviceMatch: false, _band: 9, _rank: 4 }),
    card("too_dear", { price: 20000, _band: 9, _rank: 5 }),
  ];
  const chosen = rankExpertCards(cards, { maxPrice: 9000, limit: 10 });
  assert.deepEqual(chosen.map((c) => c.freelancerId), ["rated_more", "rated", "low_band", "related", "unpriced"], "above-price hidden");
  assert.ok(chosen[0].whyShown.includes("Offers this service"));
  assert.ok(chosen[0].whyShown.some((r) => /fits \(up to ₹9,000\)/.test(r)));
  assert.ok(chosen[0].whyShown.includes("Rated 4.8 (9 reviews)"));
  assert.equal(chosen[0].position, 1);
});

test("matching rules: weights, internal team first, show above price, factors off, validation", () => {
  const cards = [card("a", { rating: 5, reviewCount: 1, _band: 2 }), card("b", { _band: 9, _rank: 1 }), card("dear", { price: 20000, _band: 10, _rank: 2 })];
  const weights = { ...DEFAULT_MATCHING_RULES, mode: "weights", factors: [{ key: "rating", on: true, weight: 80 }, { key: "fit", on: true, weight: 20 }] };
  const byWeight = rankExpertCards(cards, { rules: weights, maxPrice: 9000, limit: 3 });
  assert.deepEqual(byWeight.map((c) => c.freelancerId), ["a", "b"]);
  assert.equal(typeof byWeight[0].score, "number");
  const internal = rankExpertCards(cards, { rules: { ...DEFAULT_MATCHING_RULES, internalTeamFirst: true }, maxPrice: 9000, internalIds: ["b"], limit: 3 });
  assert.equal(internal[0].freelancerId, "b");
  assert.equal(internal[0].whyShown[0], "Internal team");
  const showDear = rankExpertCards(cards, { rules: { ...DEFAULT_MATCHING_RULES, hideAbovePrice: false }, maxPrice: 9000, limit: 3 });
  assert.equal(showDear.length, 3);
  assert.equal(showDear[2].freelancerId, "dear", "above price comes last when shown");
  assert.equal(normalizeMatchingRules({ showCount: 9 }).ok, false);
  assert.equal(normalizeMatchingRules({ mode: "weights", factors: [{ key: "rating", on: true, weight: 0 }] }).ok, false);
  assert.equal(normalizeMatchingRules({ factors: [{ key: "nope" }] }).ok, false);
  const filled = normalizeMatchingRules({ factors: [{ key: "rating", on: true, weight: 10 }] }).value;
  assert.deepEqual(filled.factors.map((f) => f.key), ["rating", "budget_fit", "service", "fit", "availability"], "missing factors are added, switched off");
});

test("matching rules setting: Save, History, Restore (key expert_matching_rules)", async () => {
  const db = settingsDb();
  const versions = fakeVersions();
  matchingRulesSetting.clear(db);
  await matchingRulesSetting.save(db, { ...DEFAULT_MATCHING_RULES, showCount: 2 }, "admin_1", { versions });
  assert.equal(db.store.get("expert_matching_rules").showCount, 2);
  assert.equal((await matchingRulesSetting.read(db)).saved, true);
  await matchingRulesSetting.restore(db, versions.rows[0].id, "admin_1", { versions });
  assert.equal((await matchingRulesSetting.get(db)).showCount, 3);
});

// ------------------------------------------------------------------ WhatsApp expert cards (top) with rules
const matchWhere = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return cond.some((sub) => matchWhere(row, sub));
    if (cond && typeof cond === "object" && !Array.isArray(cond)) {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("hasSome" in cond) return (row[key] || []).some((v) => cond.hasSome.includes(v));
      if ("startsWith" in cond) return String(row[key] || "").startsWith(cond.startsWith);
      if ("has" in cond) return (row[key] || []).includes(cond.has);
      return true;
    }
    return row[key] === cond;
  });
const expertRow = (id, { status = "ACTIVE", onboardingComplete = true, price = "INR 5,000" } = {}) => ({
  id,
  fullName: `Expert ${id}`,
  status,
  onboardingComplete,
  role: "FREELANCER",
  roles: [],
  freelancerProfile: { serviceDetails: { web_development: { serviceKey: "web_development", averageProjectPrice: price, pricingUnit: "project" } }, rating: 0, reviewCount: 0, openToWork: true },
});

const topPrisma = (users, events) => ({
  project: { findUnique: async () => ({ id: "proj_1", ownerId: "client_1", budget: 18000, serviceKey: "website_uiux", paymentPlanVersion: "v3", status: "DRAFT", proposals: [] }) },
  user: { findMany: async ({ where }) => users.filter((u) => matchWhere(u, where)).map((u) => structuredClone(u)) },
  marketplace: { findMany: async () => [] },
  freelancerProject: { findMany: async () => [] },
  proposal: { findMany: async () => [] },
  completedProject: { findMany: async () => [] },
  review: { findMany: async () => [] },
  whatsAppLead: { findFirst: async () => ({ id: "lead_1" }) },
  whatsAppLeadEvent: { create: async ({ data }) => events.push(data) },
});

test("top: pending experts are never shown; why each was shown is saved as a lead event; rules count", async () => {
  const users = [expertRow("approved_1"), expertRow("pending_1", { status: "PENDING_APPROVAL" }), expertRow("half_1", { onboardingComplete: false }), expertRow("approved_2"), expertRow("internal_1")];
  const events = [];
  const match = async () => ({ results: users.map((u, index) => ({ freelancerId: u.id, matchPercent: 60 - index * 5, serviceMatch: true, matchedService: { serviceKey: "web_development" }, matchReasons: ["Skills match"] })) });
  const finder = createExpertFinder({
    prisma: topPrisma(users, events),
    match,
    logger: { error() {}, warn() {} },
    getRules: async () => ({ value: { ...DEFAULT_MATCHING_RULES, internalTeamFirst: true, showCount: 2 }, saved: true }),
    getInternalIds: async () => ["internal_1"],
  });
  const cards = await finder.top({ projectId: "proj_1", amount: 18000, limit: 5 });
  assert.deepEqual(cards.map((c) => c.freelancerId), ["internal_1", "approved_1", "approved_2"]);
  assert.equal(cards[0].whyShown, undefined, "cards keep their old shape (no admin reasons for the client)");
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "experts_shown");
  assert.deepEqual(events[0].data.experts.map((e) => e.freelancerId), ["internal_1", "approved_1", "approved_2"]);
  assert.equal(events[0].data.experts[0].whyShown[0], "Internal team");
  assert.ok(events[0].data.experts[1].whyShown.includes("Matcher: Skills match"));
  assert.equal(await finder.showCount(), 2, "the saved count wins over Bot Control");
  const unsaved = createExpertFinder({ prisma: topPrisma(users, []), match, getRules: async () => ({ value: DEFAULT_MATCHING_RULES, saved: false }) });
  assert.equal(await unsaved.showCount(), null, "not saved: Bot Control decides");
});

// ------------------------------------------------------------------ admin review (approve / reject / KYC)
const reviewDb = (users) => {
  const byId = new Map(users.map((u) => [u.id, structuredClone(u)]));
  const notified = [];
  const db = {
    notified,
    byId,
    whatsAppBotSetting: { findUnique: async () => null, upsert: async () => ({}) },
    user: {
      findUnique: async ({ where }) => structuredClone(byId.get(where.id) || null),
      findMany: async () => [...byId.values()].map((u) => structuredClone(u)),
      count: async () => byId.size,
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
  return db;
};
const pendingExpert = (id, profile = {}, projects = []) => ({
  id,
  fullName: `Expert ${id}`,
  email: `${id}@example.com`,
  role: "FREELANCER",
  roles: [],
  status: "PENDING_APPROVAL",
  onboardingComplete: true,
  isVerified: true,
  freelancerProfile: { professionalBio: "", serviceDetails: {}, kycStatus: "PENDING", ...profile },
  freelancerProjects: projects,
  _count: { freelancerSkills: 0 },
});
const notify = (list) => async (userId, payload) => list.push({ userId, title: payload.title, message: payload.message });

test("admin review: approve needs a complete profile; then ACTIVE + payout eligible", async () => {
  const incomplete = pendingExpert("exp_a");
  const complete = pendingExpert("exp_b", { professionalBio: "Websites for cafes.", serviceDetails: { web: { skillsAndTechnologies: ["React"] } } }, fullProfile.freelancerProjects);
  const db = reviewDb([incomplete, complete]);
  const sent = [];
  await assert.rejects(
    () => approveExpertAccount(db, "exp_a", { actorId: "admin_1", notify: notify(sent) }),
    (error) => error.statusCode === 400 && error.details.code === "PROFILE_INCOMPLETE" && error.details.missing.length === 3,
  );
  assert.equal(db.byId.get("exp_a").status, "PENDING_APPROVAL", "nothing changed");
  const { row } = await approveExpertAccount(db, "exp_b", { actorId: "admin_1", notify: notify(sent) });
  assert.equal(row.accountState, "APPROVED");
  assert.equal(row.payoutEligible, true);
  assert.equal(row.kycStatus, "PENDING", "KYC not reviewed yet does not take payouts away");
  assert.equal(db.byId.get("exp_b").freelancerProfile.reviewStatus, "APPROVED");
  assert.equal(sent.length, 1);
});

test("admin review: reject keeps a distinct Rejected state with the reason and tells the expert", async () => {
  const db = reviewDb([pendingExpert("exp_c")]);
  const sent = [];
  await assert.rejects(() => rejectExpertAccount(db, "exp_c", { reason: "", notify: notify(sent) }), /reason/);
  const { row } = await rejectExpertAccount(db, "exp_c", { actorId: "admin_1", reason: "Work samples are not yours", message: "", notify: notify(sent) });
  assert.equal(db.byId.get("exp_c").status, "SUSPENDED");
  assert.equal(row.accountState, "REJECTED");
  assert.equal(row.reviewNote, "Work samples are not yours");
  assert.match(sent[0].message, /Reason: Work samples are not yours/);
  await rejectExpertAccount(db, "exp_c", { reason: "Again", message: "Please upload your own work.", notify: notify(sent) });
  assert.equal(sent[1].message, "Please upload your own work.");
});

test("admin review: KYC approve / reject (reason) is recorded apart from isVerified", async () => {
  const approved = { ...pendingExpert("exp_d"), status: "ACTIVE" };
  const db = reviewDb([approved]);
  const sent = [];
  await assert.rejects(() => reviewExpertKyc(db, "exp_d", { action: "reject", note: "", notify: notify(sent) }), /reason/);
  let { row } = await reviewExpertKyc(db, "exp_d", { actorId: "admin_1", action: "reject", note: "ID photo unreadable", notify: notify(sent) });
  assert.equal(row.kycStatus, "REJECTED");
  assert.equal(row.payoutEligible, true, "approved experts keep payout eligibility");
  assert.equal(db.byId.get("exp_d").isVerified, true, "code-verified flag untouched");
  ({ row } = await reviewExpertKyc(db, "exp_d", { actorId: "admin_1", action: "approve", notify: notify(sent) }));
  assert.equal(row.kycStatus, "APPROVED");
  assert.equal(sent.length, 2);
  await assert.rejects(() => reviewExpertKyc(db, "exp_d", { action: "maybe" }), /approve/);
});

test("admin review: approvals list shows account / KYC state, payout eligible and what is missing", async () => {
  const db = reviewDb([pendingExpert("exp_e")]);
  const out = await listApprovals(db, { tab: "account" });
  assert.equal(out.rows.length, 1);
  const [row] = out.rows;
  assert.equal(row.accountState, "PENDING");
  assert.equal(row.payoutEligible, false, "pending: no payouts (code verified alone is not enough)");
  assert.equal(row.codeVerified, true);
  assert.equal(row.kycStatus, "PENDING");
  assert.equal(row.profileComplete, false);
  assert.deepEqual(row.profileMissing.map((m) => m.key), ["bio", "work_samples", "skills"]);
  assert.deepEqual(Object.keys(out.counts), ["account", "kyc", "rejected"]);
});
