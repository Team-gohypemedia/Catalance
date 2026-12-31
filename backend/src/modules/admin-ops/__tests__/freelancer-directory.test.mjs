// Round 6 (R3): Admin → Freelancers took 20-30 s (every freelancer with every profile JSON, filtered in the
// browser). The list is now built on the server with a fixed number of queries; a fake prisma counts them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  computeFreelancerFacts,
  createFreelancerDirectory,
  parseDirectoryQuery,
  selectDirectoryPage,
  buildDirectoryAnalytics,
} from "../freelancers/freelancer-directory.js";
import { createFreelancerDirectoryHandler } from "../../../controllers/admin-freelancers.controller.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../../..");

// ---- sample freelancers -----------------------------------------------------------------------------------

const T0 = Date.parse("2026-01-01T00:00:00Z");
const makeUser = (i) => {
  const kind = i % 6;
  const services = kind === 0 ? [] : kind % 2 ? ["web_development", "seo"] : ["video_editing"];
  const serviceDetails =
    kind === 3
      ? {
          __profileDetails: {
            onboardingDraft: { selectedWorkPreference: "remote", basicProfileBio: "I build fast websites for shops", acceptInProgressProjectsValue: "yes", deliveryPolicyAccepted: true },
            onboardingProgress: { currentStep: "caseStudy", progressPercentage: 40 },
            portfolioProjects: [{ title: "Shop site", link: "https://example.test/shop" }],
            country: "India",
          },
          web_development: { title: "Websites", skills: ["react"], description: "Sites", startingPrice: 5000, caseStudies: [{ title: "Cafe", description: "A cafe site", budget: 9000 }] },
        }
      : kind === 4
        ? { onboardingProgress: { isCompleted: true } }
        : {};
  return {
    id: `u${i}`,
    fullName: `Freelancer ${String(i).padStart(5, "0")}`,
    email: `f${i}@example.test`,
    phone: kind === 1 ? `90000${String(i).padStart(5, "0")}` : null,
    phoneNumber: null,
    role: "FREELANCER",
    roles: ["FREELANCER"],
    status: kind === 5 ? "SUSPENDED" : kind === 2 ? "PENDING_APPROVAL" : "ACTIVE",
    isVerified: kind !== 2,
    onboardingComplete: kind === 1,
    isTest: false,
    deletedAt: null,
    createdAt: new Date(T0 + i * 60000),
    updatedAt: new Date(T0 + i * 60000),
    avatar: kind === 1 ? `https://cdn.example.test/a${i}.png` : null,
    freelancerProfile: {
      username: `user${i}`,
      profileRole: kind === 2 ? "Video editor" : null,
      professionalBio: kind === 1 ? "Ten years of web work for clients" : null,
      services,
      serviceDetails,
      profilePhoto: null,
      experienceYears: kind === 1 ? 10 : 0,
      resume: kind === 1 ? "https://cdn.example.test/cv.pdf" : null,
      acceptInProgressProjects: kind === 1 ? true : null,
      openToWork: kind !== 5,
      openToWorkOverride: null,
      isVerified: false,
      updatedAt: new Date(T0 + i * 60000),
    },
    managerProfile: null,
  };
};

const pickSelect = (row, select) => {
  const out = {};
  for (const [key, value] of Object.entries(select)) {
    if (!value) continue;
    if (value === true) out[key] = row[key];
    else if (value.select) out[key] = row[key] ? pickSelect(row[key], value.select) : null;
  }
  return out;
};

const createFakePrisma = (users, acceptedByUser = {}) => {
  const calls = { light: 0, facts: 0, photos: 0, groupBy: 0, other: 0, factsIds: 0 };
  const prisma = {
    calls,
    user: {
      async findMany({ where = {}, select = {} } = {}) {
        let rows = users.filter((user) => !user.deletedAt && user.role === "FREELANCER");
        if (where.id?.in) {
          const ids = new Set(where.id.in);
          rows = users.filter((user) => ids.has(user.id));
        }
        if (select.freelancerProfile?.select?.serviceDetails) {
          calls.facts += 1;
          calls.factsIds += rows.length;
        } else if (select.email) calls.light += 1;
        else if (select.avatar) calls.photos += 1;
        else calls.other += 1;
        return rows.map((row) => pickSelect(row, select));
      },
    },
    proposal: {
      async groupBy({ by, where }) {
        calls.groupBy += 1;
        assert.deepEqual(by, ["freelancerId"]);
        assert.equal(where.status, "ACCEPTED");
        assert.deepEqual(where.project, { deletedAt: null });
        return Object.entries(acceptedByUser).map(([freelancerId, count]) => ({ freelancerId, _count: { _all: count } }));
      },
    },
  };
  return prisma;
};

// The page's own helpers (src/components/features/admin/AdminUsers.jsx), taken from the source, so the server
// numbers are checked against exactly what the page used to work out.
const loadPageHelpers = () => {
  const source = readFileSync(path.join(repoRoot, "src/components/features/admin/AdminUsers.jsx"), "utf8").replace(/\r\n/g, "\n");
  const grab = (name) => {
    const start = source.indexOf(`const ${name} = (`);
    const end = source.indexOf("\n};\n", start);
    assert.ok(start >= 0 && end > start, `${name} not found in AdminUsers.jsx`);
    return source.slice(start, end + 3);
  };
  const code = ["computeUserOverallProfileCompletion", "getFreelancerAvailability", "computeUserOnboardingStats"].map(grab).join("\n");
  return new Function(`${code}\nreturn { computeUserOverallProfileCompletion, getFreelancerAvailability, computeUserOnboardingStats };`)();
};

// ---- tests ------------------------------------------------------------------------------------------------

test("the server's completion numbers are the page's own (same rules, same answers)", () => {
  const page = loadPageHelpers();
  for (let i = 0; i < 60; i += 1) {
    const user = makeUser(i);
    const facts = computeFreelancerFacts(user);
    assert.deepEqual(facts.overall, page.computeUserOverallProfileCompletion(user), `overall ${i}`);
    assert.deepEqual(facts.onboarding, page.computeUserOnboardingStats(user), `onboarding ${i}`);
    assert.equal(facts.availability, page.getFreelancerAvailability(user), `availability ${i}`);
  }
  // and the page uses the server's numbers when a row carries them
  const row = { directory: { overall: { percentage: 1 }, onboarding: { percentage: 2 }, availability: "BUSY" } };
  assert.equal(page.computeUserOverallProfileCompletion(row).percentage, 1);
  assert.equal(page.computeUserOnboardingStats(row).percentage, 2);
  assert.equal(page.getFreelancerAvailability(row), "BUSY");
});

test("3000 freelancers: a fixed number of queries (no per-row query), one page back, under 2 seconds", async () => {
  const users = Array.from({ length: 3000 }, (_, i) => makeUser(i));
  const prisma = createFakePrisma(users, { u1: 2, u7: 1 });
  const directory = createFreelancerDirectory({ getPrisma: async () => prisma, logger: { warn() {} } });

  const started = Date.now();
  const first = await directory.list({ page: "1", limit: "100" });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `took ${elapsed} ms`);

  assert.equal(prisma.calls.light, 1);
  assert.equal(prisma.calls.groupBy, 1);
  assert.equal(prisma.calls.photos, 1, "photos only for the page");
  assert.equal(prisma.calls.facts, 6, "profile JSON read in batches of 500 the first time");
  assert.equal(prisma.calls.other, 0);
  assert.equal(first.users.length, 100);
  assert.equal(first.pagination.total, 3000);
  assert.equal(first.pagination.totalPages, 30);
  assert.equal(first.stats.total, 3000);
  assert.equal(first.recomputed, 3000);

  // the page answer carries only the shown fields: no profile JSON, resume or proposals
  const json = JSON.stringify(first.users);
  assert.doesNotMatch(json, /serviceDetails|resume|professionalBio|proposals|onboardingDraft/);
  assert.ok(first.users.every((user) => user.directory?.overall && user.directory?.onboarding && user.directory?.availability));

  // second load, nothing changed: no profile JSON read at all (3 queries)
  const again = await directory.list({ page: "2", limit: "100" });
  assert.equal(prisma.calls.light, 2);
  assert.equal(prisma.calls.facts, 6, "no profile read when nothing changed");
  assert.equal(prisma.calls.groupBy, 2);
  assert.equal(prisma.calls.photos, 2);
  assert.equal(again.recomputed, 0);
  assert.equal(again.pagination.page, 2);

  // one freelancer edits the profile: only that one is read again
  users[10].freelancerProfile.updatedAt = new Date(T0 + 999999999);
  users[10].freelancerProfile.openToWork = false;
  const third = await directory.list({ search: "Freelancer 00010", limit: "100" });
  assert.equal(prisma.calls.facts, 7);
  assert.equal(prisma.calls.factsIds, 3001);
  assert.equal(third.recomputed, 1);
  assert.equal(third.users.length, 1);
  assert.equal(third.users[0].directory.availability, "BUSY");
});

test("filters, search, sort and paging work like the page did", async () => {
  const users = Array.from({ length: 120 }, (_, i) => makeUser(i));
  const accepted = { u1: 2, u7: 1, u13: 3 };
  const prisma = createFakePrisma(users, accepted);
  const directory = createFreelancerDirectory({ getPrisma: async () => prisma, logger: { warn() {} } });

  const suspended = await directory.list({ status: "SUSPENDED", limit: "ALL" });
  assert.equal(suspended.pagination.total, 20);
  assert.ok(suspended.users.every((user) => user.status === "SUSPENDED"));

  const pending = await directory.list({ status: "PENDING", limit: "ALL" });
  assert.ok(pending.users.every((user) => user.status === "PENDING_APPROVAL" || !user.isVerified));

  const working = await directory.list({ working: "WORKING", limit: "ALL" });
  assert.deepEqual(working.users.map((user) => user.id).sort(), ["u1", "u13", "u7"]);
  assert.equal(working.users.find((user) => user.id === "u13").activeProjectsCount, 3);
  const notWorking = await directory.list({ working: "NO_PROJECTS", limit: "ALL" });
  assert.equal(notWorking.pagination.total, 117);
  // the working filter is only on the "All freelancers" tab
  const onboardingTab = await directory.list({ tab: "ONBOARDING", working: "WORKING", limit: "ALL" });
  assert.equal(onboardingTab.pagination.total, 120);

  const bySearchPhone = await directory.list({ search: "9000000001", limit: "ALL" });
  assert.deepEqual(bySearchPhone.users.map((user) => user.id), ["u1"]);
  const byService = await directory.list({ service: "video_editing", limit: "ALL" });
  assert.ok(byService.users.length > 0 && byService.users.every((user) => user.freelancerProfile.services.includes("video_editing")));
  const byUsername = await directory.list({ search: "user42", limit: "ALL" });
  assert.deepEqual(byUsername.users.map((user) => user.id), ["u42"]);

  const complete = await directory.list({ step: "completed", limit: "ALL", tab: "ONBOARDING" });
  assert.ok(complete.users.every((user) => user.directory.onboarding.isComplete));
  const tier = await directory.list({ completion: "100", limit: "ALL", tab: "ONBOARDING" });
  assert.ok(tier.users.every((user) => user.directory.onboarding.percentage === 100));
  const busy = await directory.list({ availability: "BUSY", limit: "ALL" });
  assert.ok(busy.users.every((user) => user.directory.availability === "BUSY"));

  const byName = await directory.list({ sort: "NAME_ASC", limit: "5" });
  assert.deepEqual(byName.users.map((user) => user.fullName), ["Freelancer 00000", "Freelancer 00001", "Freelancer 00002", "Freelancer 00003", "Freelancer 00004"]);
  const newest = await directory.list({ sort: "CREATED_DESC", limit: "1" });
  assert.equal(newest.users[0].id, "u119");
  const best = await directory.list({ sort: "COMPLETION_DESC", limit: "ALL" });
  const pcts = best.users.map((user) => user.directory.overall.percentage);
  assert.deepEqual(pcts, [...pcts].sort((a, b) => b - a));

  // a page past the end shows the last page
  const past = await directory.list({ page: "99", limit: "50" });
  assert.equal(past.pagination.page, 3);
  assert.equal(past.users.length, 20);
});

test("the counts (cards, funnel, filter menus) are over every freelancer", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ ...makeUser(i), activeProjectsCount: i === 1 ? 1 : 0 })).map((row) => ({ ...row, directory: computeFreelancerFacts(row) }));
  const { stats, analytics } = buildDirectoryAnalytics(rows);
  assert.equal(stats.total, 12);
  assert.equal(stats.completed100 + stats.incomplete, 12);
  assert.equal(stats.workingOnProjects, 1);
  assert.equal(analytics.total, 12);
  assert.equal(Object.values(analytics.tiers).reduce((a, b) => a + b, 0), 12);
  assert.equal(Object.values(analytics.availability).reduce((a, b) => a + b, 0), 12);
  assert.equal(analytics.services[0].name, "web_development");
  const page = selectDirectoryPage(rows, { limit: "5", page: "3" });
  assert.equal(page.rows.length, 2);
});

test("query parsing: unknown values fall back, ALL is allowed, sizes are capped", () => {
  const query = parseDirectoryQuery({ tab: "X", page: "-4", limit: "999999", status: "weird", sort: "nope" });
  assert.equal(query.tab, "ALL_FREELANCERS");
  assert.equal(query.page, 1);
  assert.equal(query.limit, 5000);
  assert.equal(query.status, "ALL");
  assert.equal(query.sort, "COMPLETION_DESC");
  assert.equal(parseDirectoryQuery({ limit: "all" }).limit, "ALL");
  assert.deepEqual(parseDirectoryQuery(parseDirectoryQuery({ limit: "25", page: "2", service: "seo" })), parseDirectoryQuery({ limit: "25", page: "2", service: "seo" }));
});

test("the route handler answers { data } from the directory", async () => {
  const handler = createFreelancerDirectoryHandler({ getDirectory: () => ({ list: async (query) => ({ users: [], echo: query }) }) });
  let body = null;
  await handler({ query: { page: "2" } }, { json: (value) => { body = value; } }, (error) => { throw error; });
  assert.deepEqual(body, { data: { users: [], echo: { page: "2" } } });
});
