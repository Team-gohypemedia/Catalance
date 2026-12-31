// PM portal: project list status mapping and who may read internal expert reviews (pm.controller.js).
// In-memory fakes only: no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import { createGetInternalReviews, mapAssignedProjectStatus } from "../pm.controller.js";

test("mapAssignedProjectStatus shows finished projects as Completed and paused ones as Paused", () => {
  assert.equal(mapAssignedProjectStatus({ status: "COMPLETED" }), "Completed");
  assert.equal(mapAssignedProjectStatus({ status: "PAUSED" }), "Paused");
  assert.equal(mapAssignedProjectStatus({ status: "DRAFT" }), "Proposal");
  assert.equal(mapAssignedProjectStatus({ status: "IN_PROGRESS" }), "In Progress");
  assert.equal(mapAssignedProjectStatus({ status: "OPEN" }), "Started");
  assert.equal(
    mapAssignedProjectStatus({ status: "COMPLETED", disputes: [{ status: "OPEN" }] }),
    "Issue Raised",
    "an open dispute still shows first",
  );
  assert.equal(mapAssignedProjectStatus({ status: "COMPLETED", disputes: [{ status: "RESOLVED" }] }), "Completed");
});

const reviews = [
  { id: "r1", freelancerId: "fl_1", managerId: "pm_1", notes: "Good", projectId: "p1" },
  { id: "r2", freelancerId: "fl_1", managerId: "pm_2", notes: "Late once", projectId: "p2" },
  { id: "r3", freelancerId: "fl_2", managerId: "pm_2", notes: "Other expert", projectId: "p2" },
  { id: "r4", freelancerId: "fl_2", managerId: "pm_3", notes: "Own note", projectId: null },
];

const makeDb = () => {
  const users = {
    admin_1: { role: "ADMIN", roles: [] },
    pm_1: { role: "PROJECT_MANAGER", roles: [] },
    pm_3: { role: "PROJECT_MANAGER", roles: [] },
  };
  // fl_1 has a proposal on p1, which pm_1 manages.
  const proposals = [{ id: "prop_1", freelancerId: "fl_1", project: { id: "p1", managerId: "pm_1" } }];
  return {
    user: { findUnique: async ({ where }) => users[where.id] || null },
    proposal: {
      findFirst: async ({ where }) =>
        proposals.find(
          (row) => row.freelancerId === where.freelancerId && row.project.managerId === where.project.managerId,
        ) || null,
    },
    internalFreelancerReview: {
      findMany: async ({ where }) =>
        reviews.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)),
    },
  };
};

const call = (handler, { userId, freelancerId }) =>
  new Promise((resolve) => {
    const res = {
      json(payload) {
        resolve({ body: payload });
      },
    };
    handler({ user: { id: userId }, params: { freelancerId } }, res, (error) => resolve({ error }));
  });

const idsOf = (result) => result.body.data.map((row) => row.id);

test("internal reviews: an admin sees every review of the expert", async () => {
  const result = await call(createGetInternalReviews({ db: makeDb() }), { userId: "admin_1", freelancerId: "fl_1" });
  assert.deepEqual(idsOf(result), ["r1", "r2"]);
  assert.equal(result.body.data[0].comment, "Good");
});

test("internal reviews: a PM whose project has the expert sees every review of that expert", async () => {
  const result = await call(createGetInternalReviews({ db: makeDb() }), { userId: "pm_1", freelancerId: "fl_1" });
  assert.deepEqual(idsOf(result), ["r1", "r2"]);
});

test("internal reviews: a PM without a project with the expert sees only the reviews they wrote", async () => {
  const otherPm = await call(createGetInternalReviews({ db: makeDb() }), { userId: "pm_3", freelancerId: "fl_1" });
  assert.deepEqual(idsOf(otherPm), []);

  const ownOnly = await call(createGetInternalReviews({ db: makeDb() }), { userId: "pm_3", freelancerId: "fl_2" });
  assert.deepEqual(idsOf(ownOnly), ["r4"]);
});

test("internal reviews: no user answers 401", async () => {
  const result = await call(createGetInternalReviews({ db: makeDb() }), { userId: null, freelancerId: "fl_1" });
  assert.equal(result.error?.statusCode, 401);
});
