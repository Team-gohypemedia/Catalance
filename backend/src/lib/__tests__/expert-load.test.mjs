// Experts' running projects against their limit (expert-load.js), the same rule as "open to work".
import test from "node:test";
import assert from "node:assert/strict";

import { describeLoad, getExpertLoad } from "../expert-load.js";
import { NON_ACTIVE_PROJECT_STATUSES, OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT } from "../freelancer-open-to-work.js";

test("describeLoad: the default limit, a custom limit, and over only above the limit", () => {
  assert.deepEqual(describeLoad(3), { active: 3, limit: OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT, over: false });
  assert.deepEqual(describeLoad(5, null), { active: 5, limit: 5, over: false }, "at the limit: full, not over");
  assert.deepEqual(describeLoad(6), { active: 6, limit: 5, over: true });
  assert.deepEqual(describeLoad(2, 1), { active: 2, limit: 1, over: true });
  assert.deepEqual(describeLoad(0, 0), { active: 0, limit: 0, over: false });
});

test("getExpertLoad: two queries for any number of experts, every expert in the map", async () => {
  const calls = [];
  const db = {
    project: {
      findMany: async (args) => {
        calls.push(["project", args]);
        return [
          { id: "p1", proposals: [{ freelancerId: "e1" }] },
          { id: "p2", proposals: [{ freelancerId: "e1" }, { freelancerId: "e1" }] },
          { id: "p3", proposals: [{ freelancerId: "e2" }] },
        ];
      },
    },
    freelancerProfile: {
      findMany: async (args) => {
        calls.push(["profile", args]);
        return [{ userId: "e2", customProjectLimit: 1 }];
      },
    },
  };
  const loads = await getExpertLoad(db, ["e1", "e2", "e3", "e1", ""]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0][1].where, {
    status: { notIn: NON_ACTIVE_PROJECT_STATUSES },
    deletedAt: null,
    proposals: { some: { status: "ACCEPTED", freelancerId: { in: ["e1", "e2", "e3"] } } },
  });
  assert.deepEqual(loads.get("e1"), { active: 2, limit: 5, over: false }, "one project counts once");
  assert.deepEqual(loads.get("e2"), { active: 1, limit: 1, over: false });
  assert.deepEqual(loads.get("e3"), { active: 0, limit: 5, over: false });
  assert.equal((await getExpertLoad(db, [])).size, 0);
  assert.equal(calls.length, 2, "no ids: no queries");
});
