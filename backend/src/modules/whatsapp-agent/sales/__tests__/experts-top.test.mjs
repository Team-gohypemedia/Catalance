// Part E: expert list (top 5, price ≤ amount/2, fit then rating, real photos/reviews, niche links) and
// sendRequests (keepPrivate, skip reasons). Fake prisma + fake matcher, no DB.
import test from "node:test";
import assert from "node:assert/strict";
import { createExpertFinder, parsePriceText, realPhotoUrl, pastWorkLinks, expertPrice } from "../experts.js";

const matchWhere = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return cond.some((sub) => matchWhere(row, sub));
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("hasSome" in cond) return (row[key] || []).some((v) => cond.hasSome.includes(v));
      if ("startsWith" in cond) return String(row[key] || "").startsWith(cond.startsWith);
      if ("not" in cond) return row[key] !== cond.not;
      return true;
    }
    return row[key] === cond;
  });

const detail = (price, extra = {}) => ({ serviceKey: "web_development", averageProjectPrice: price, pricingUnit: "project", deliveryTime: "2 weeks", caseStudies: [], ...extra });
const expert = (id, { price = "INR 5,000", status = "ACTIVE", onboardingComplete = true, avatar = null, profilePhoto = null, headline = null, detailExtra = {}, rating = 0, reviewCount = 0, startingPrice = null, details = null } = {}) => ({
  id,
  fullName: `${id.toUpperCase()} Kumar`,
  avatar,
  status,
  onboardingComplete, // round 4 (C1): approved = ACTIVE + onboarding complete
  role: "FREELANCER",
  freelancerProfile: {
    profilePhoto,
    serviceDetails: details || { web_development: detail(price, { title: headline, ...detailExtra }) },
    deliveryTimeline: "10 days",
    startingPrice,
    rating,
    reviewCount,
    serviceTitle: null,
  },
});

const makePrisma = ({ users, project, marketplace = [], portfolio = [], hired = [], completed = [], reviews = [], proposals = [] }) => ({
  project: { findUnique: async () => structuredClone(project) },
  user: { findMany: async ({ where }) => users.filter((u) => matchWhere(u, where)).map((u) => structuredClone(u)) },
  marketplace: { findMany: async ({ where }) => marketplace.filter((r) => matchWhere(r, where)) },
  freelancerProject: { findMany: async ({ where }) => portfolio.filter((r) => matchWhere(r, where)) },
  proposal: {
    findMany: async ({ where }) => {
      if (where.status === "ACCEPTED") return hired.filter((r) => matchWhere(r, { freelancerId: where.freelancerId }));
      return proposals.filter((r) => matchWhere(r, where));
    },
  },
  completedProject: { findMany: async ({ where }) => completed.filter((r) => matchWhere(r, where)) },
  review: { findMany: async ({ where }) => reviews.filter((r) => matchWhere(r, where)) },
});

const PROJECT = { id: "proj_1", ownerId: "client_1", budget: 18000, serviceKey: "website_uiux", paymentPlanVersion: "v3", status: "DRAFT", proposals: [{ freelancerId: "e7", status: "PENDING" }] };
const result = (id, matchPercent, extra = {}) => ({ freelancerId: id, matchPercent, serviceMatch: true, matchedService: { serviceKey: "web_development" }, ...extra });

test("parsePriceText: first number with k / lakh units", () => {
  assert.equal(parsePriceText("INR 5,000 - 10,000"), 5000);
  assert.equal(parsePriceText("Under INR 5,000"), 5000);
  assert.equal(parsePriceText("Over INR 10 Lakhs"), 1000000);
  assert.equal(parsePriceText("10k_50k"), 10000);
  assert.equal(parsePriceText("₹2.5k"), 2500);
  assert.equal(parsePriceText("500"), 500);
  assert.equal(parsePriceText(""), null);
  assert.equal(parsePriceText("ask me"), null);
});

test("expertPrice: per-unit pricing (page/word/...) is unknown, else detail then profile startingPrice", () => {
  assert.equal(expertPrice({}, { detail: { averageProjectPrice: "INR 8,000", pricingUnit: "project" } }), 8000);
  assert.equal(expertPrice({}, { detail: { averageProjectPrice: "500", pricingUnit: "page" } }), null);
  assert.equal(expertPrice({ startingPrice: "INR 4,000" }, { detail: { pricingUnit: "" } }), 4000);
  assert.equal(expertPrice({ startingPrice: "INR 4,000" }, null), 4000);
});

test("realPhotoUrl: never the random Unsplash portrait; real uploads in order avatar → identity → profilePhoto", () => {
  assert.equal(realPhotoUrl({ avatar: "https://source.unsplash.com/640x640/?indian,developer&sig=12" }), null);
  assert.equal(realPhotoUrl({ avatar: "https://images.unsplash.com/photo-1" }), null);
  assert.equal(realPhotoUrl({ avatar: "blob:http://x" }), null);
  assert.equal(realPhotoUrl({ avatar: "https://cdn.catalance.in/u/a.jpg" }), "https://cdn.catalance.in/u/a.jpg");
  assert.equal(
    realPhotoUrl({ avatar: null, freelancerProfile: { serviceDetails: { __profileDetails: { identity: { profilePhoto: { uploadedUrl: "https://cdn.catalance.in/id.png" } } } }, profilePhoto: "https://cdn.catalance.in/p.png" } }),
    "https://cdn.catalance.in/id.png"
  );
  assert.equal(realPhotoUrl({ freelancerProfile: { profilePhoto: "https://cdn.catalance.in/p.png" } }), "https://cdn.catalance.in/p.png");
});

test("pastWorkLinks: niche case study first, then same-service niche portfolio, https only, max 2", () => {
  const picked = {
    detail: {
      caseStudies: [
        { projectLink: "https://generic-shop.com", niche: "Fashion", title: "Fashion store" },
        { projectLink: "http://insecure-cafe.com", niche: "Restaurant" },
        { projectLink: "https://cafe-site.in", niche: "Cafe / Restaurant", title: "Cafe site" },
      ],
    },
  };
  const rows = [
    { link: "https://other-service.com", industriesOrNiches: ["Food"], serviceKey: "seo", title: "SEO for food" },
    { link: "https://dhaba.example.com", industriesOrNiches: ["Food"], serviceKey: "web_development", title: "Dhaba website" },
  ];
  const links = pastWorkLinks({ picked, portfolioRows: rows, nicheWords: ["restaurant", "cafe", "food"], targetKeys: ["website_uiux"] });
  assert.deepEqual(links, [
    { url: "https://cafe-site.in/", title: "Cafe site" },
    { url: "https://dhaba.example.com/", title: "Dhaba website" },
  ]);
});

test("top: price ≤ amount/2, ACTIVE only, invited/owner excluded, fit band then real rating, top 5", async () => {
  const users = [
    expert("e1", { price: "INR 5,000 - 10,000", avatar: "https://source.unsplash.com/640x640/?x&sig=1", profilePhoto: "https://cdn.catalance.in/e1.jpg", headline: "Website Developer" }),
    expert("e2", { price: "INR 12,000" }), // above ₹9,000 (half of ₹18,000): never shown
    expert("e3", { price: "INR 8,000", headline: "Website Developer", rating: 4.0, reviewCount: 0 }), // columns ignored (count 0)
    expert("e4", { price: "500", detailExtra: { pricingUnit: "page" } }), // unknown price
    expert("e5", { price: "9000", headline: "Cafe websites in 7 days" }),
    expert("e6", { price: "INR 3,000", status: "PENDING_APPROVAL" }),
    expert("e7", { price: "INR 3,000" }), // already invited
    expert("e8", { price: "INR 6,000" }),
    expert("e9", { price: "INR 7,000", rating: 4.6, reviewCount: 5 }), // no Review rows: columns used (both > 0)
    expert("e10", { price: "INR 4,000" }),
    expert("client_1", { price: "INR 1,000" }),
  ];
  const match = async () => ({
    results: [result("client_1", 70), result("e8", 58), result("e3", 49), result("e2", 49), result("e1", 47), result("e4", 46), result("e5", 45), result("e6", 44), result("e7", 44), result("e9", 31), result("e10", 31)],
  });
  const prisma = makePrisma({
    users,
    project: PROJECT,
    marketplace: [{ id: "mkt_e1", freelancerId: "e1", serviceKey: "website_uiux", service: "Website", isFeatured: false }],
    portfolio: [{ id: "fp_e3", freelancerId: "e3", serviceKey: "web_development", title: "Bakery site", link: "https://bakery.example.com", industriesOrNiches: ["Bakery"] }],
    hired: [
      { projectId: "p9", freelancerId: "e1", project: { status: "COMPLETED" } },
      { projectId: "p10", freelancerId: "e1", project: { status: "IN_PROGRESS" } },
    ],
    completed: [
      { id: "cp1", originalProjectId: "p9", freelancerIds: ["e1"] }, // same project as the hired p9: counted once
      { id: "cp2", originalProjectId: "p8", freelancerIds: ["e1", "e5"] },
    ],
    reviews: [
      { serviceId: "mkt_e1", rating: 5 },
      { serviceId: "project:p9", rating: 4 },
      { serviceId: "profile:e1:web_development", rating: 4 },
      { serviceId: "profile:e10:web_development", rating: 2 },
      { serviceId: "mkt_someone_else", rating: 1 },
    ],
  });
  const finder = createExpertFinder({ prisma, frontendUrl: "https://catalance.in/", match, logger: { error() {}, warn() {} } });
  const cards = await finder.top({ projectId: "proj_1", service: "website", business: "restaurant", businessText: "cafe", amount: 18000 });

  assert.equal(cards.length, 5);
  assert.deepEqual(cards.map((c) => c.freelancerId), ["e8", "e1", "e3", "e5", "e9"]);
  // e8: best fit band (50s) though "New"; in the 40s band e1 (4.3★, 47%) goes before e3 (New, 49%) and e5
  // (New, 45%, exactly ₹9,000 = half); the 30s band (e9 4.6★, e10) comes after; e10 falls off at 5;
  // e4 (unknown price) is not needed because 5 priced experts fit.
  const e1 = cards.find((c) => c.freelancerId === "e1");
  assert.equal(e1.rating, 4.3);
  assert.equal(e1.reviewCount, 3);
  assert.equal(e1.projectsDone, 2);
  assert.equal(e1.photoUrl, "https://cdn.catalance.in/e1.jpg");
  assert.equal(e1.price, 5000);
  assert.equal(e1.deliveryTime, "2 weeks");
  assert.equal(e1.profileUrl, "https://catalance.in/marketplace/service/mkt_e1");
  const e3 = cards.find((c) => c.freelancerId === "e3");
  assert.equal(e3.rating, null, "no Review rows and reviewCount 0 → New");
  assert.equal(e3.reviewCount, 0);
  assert.equal(e3.profileUrl, "https://catalance.in/marketplace/service/profile:e3:web_development");
  assert.deepEqual(e3.links, [{ url: "https://bakery.example.com/", title: "Bakery site" }]);
  assert.equal(cards.find((c) => c.freelancerId === "e9").rating, 4.6);
  const e5 = cards.find((c) => c.freelancerId === "e5");
  assert.equal(e5.projectsDone, 1);
  assert.equal(e5.headline, "Cafe websites in 7 days", "a unique headline is kept");
  // e10's review (profile:e10:...) is only read for e10, never for others
  const withE10 = await finder.top({ projectId: "proj_1", service: "website", business: "restaurant", amount: 18000, limit: 10 });
  assert.equal(withE10.find((c) => c.freelancerId === "e10").rating, 2);
  assert.equal(withE10.at(-1).freelancerId, "e4", "unknown price fills only after every priced expert");
  assert.ok(cards.every((c) => c.photoUrl === null || !/unsplash/.test(c.photoUrl)));
  assert.ok(cards.every((c) => c.price === null || c.price <= 9000));
  // Identical headline on e1 and e3 is dropped (no boilerplate repeated across cards).
  assert.equal(e1.headline, null);
  assert.equal(e3.headline, null);
  assert.ok(cards.every((c) => !("matchPercent" in c) && !("_rank" in c)));
});

test("top: unknown-price experts only fill the list when too few priced experts fit", async () => {
  const users = [expert("a1", { price: "INR 4,000" }), expert("a2", { price: "300", detailExtra: { pricingUnit: "word" } }), expert("a3", { price: "INR 50,000" }), expert("a4", { details: {} })];
  const match = async () => ({ results: [result("a3", 60), result("a2", 55), result("a1", 40), result("a4", 30)] });
  const prisma = makePrisma({ users, project: { ...PROJECT, proposals: [] } });
  const finder = createExpertFinder({ prisma, frontendUrl: "https://catalance.in", match });
  const cards = await finder.top({ projectId: "proj_1", service: "website", amount: 18000, limit: 5 });
  assert.deepEqual(cards.map((c) => [c.freelancerId, c.price]), [["a1", 4000], ["a2", null], ["a4", null]]);
  const one = await finder.top({ projectId: "proj_1", service: "website", amount: 18000, limit: 1 });
  assert.deepEqual(one.map((c) => c.freelancerId), ["a1"], "enough priced experts: unknown prices skipped");
});

test("top: excludeIds and no amount (no price filter)", async () => {
  const users = [expert("b1", { price: "INR 40,000" }), expert("b2", { price: "INR 4,000" })];
  const match = async () => ({ results: [result("b1", 60), result("b2", 50)] });
  const finder = createExpertFinder({ prisma: makePrisma({ users, project: { ...PROJECT, budget: null, proposals: [] } }), match });
  assert.deepEqual((await finder.top({ projectId: "proj_1", amount: null })).map((c) => c.freelancerId), ["b1", "b2"]);
  assert.deepEqual((await finder.top({ projectId: "proj_1", amount: null, excludeIds: ["b1"] })).map((c) => c.freelancerId), ["b2"]);
});

test("expertShare follows the invite pricing: half on v3, v1 without live offers is upgraded", () => {
  const finder = createExpertFinder({ prisma: {} });
  assert.equal(finder.expertShare({ paymentPlanVersion: "v3", proposals: [] }, 18000), 9000);
  assert.equal(finder.expertShare({ paymentPlanVersion: "v1", proposals: [] }, 18000), 9000);
  assert.equal(finder.expertShare({ paymentPlanVersion: "v1", proposals: [{ status: "PENDING" }] }, 18000), 18000);
  assert.equal(finder.expertShare({ paymentPlanVersion: "v3" }, null), null);
});

test("sendRequests: through sendProjectToSelectedFreelancers with keepPrivate, with skip reasons", async () => {
  const calls = [];
  const prisma = { proposal: { findMany: async () => [{ freelancerId: "x1", status: "PENDING" }] } };
  const sendProject = async (input) => {
    calls.push(input);
    return { status: "DRAFT", sentProposals: [{ id: "prop_9", freelancerId: "x2" }], limitReached: true };
  };
  const finder = createExpertFinder({ prisma, sendProject });
  const out = await finder.sendRequests({ user: { id: "client_1" }, projectId: "proj_1", freelancerIds: ["x1", "x2", "x3", "x2"] });
  assert.deepEqual(calls, [{ projectId: "proj_1", ownerId: "client_1", freelancerIds: ["x1", "x2", "x3"], keepPrivate: true }]);
  assert.deepEqual(out, {
    sent: [{ freelancerId: "x2", proposalId: "prop_9" }],
    skipped: [
      { freelancerId: "x1", reason: "already_invited" },
      { freelancerId: "x3", reason: "limit_reached" },
    ],
  });
});

test("sendRequests: service errors become skipped entries, never a throw", async () => {
  const prisma = { proposal: { findMany: async () => [] } };
  const sendProject = async () => {
    const error = new Error("Only the client who created this proposal can send it.");
    error.statusCode = 403;
    throw error;
  };
  const finder = createExpertFinder({ prisma, sendProject, logger: { error() {} } });
  assert.deepEqual(await finder.sendRequests({ user: { id: "someone" }, projectId: "proj_1", freelancerIds: ["x1"] }), {
    sent: [],
    skipped: [{ freelancerId: "x1", reason: "not_owner" }],
  });
  const hired = createExpertFinder({ prisma, sendProject: async () => ({ status: "AWAITING_PAYMENT", sentProposals: [], alreadyHired: true }) });
  assert.deepEqual((await hired.sendRequests({ user: { id: "c" }, projectId: "p", freelancerIds: ["x9"] })).skipped, [{ freelancerId: "x9", reason: "already_hired" }]);
});
