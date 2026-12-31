// Round 4 (D): admin account tools: soft delete, test accounts, Open to Work switch, team experts, duplicates
// and merge. Fakes only (no database). Made-up data (example.com, 9XXXXXXXXX style numbers).
import { test } from "node:test";
import assert from "node:assert/strict";

import { ACCOUNT_AUDIT_ACTION, MERGE_MOVES, createAccountAdmin, groupDuplicateAccounts, maskEmail, maskPhone } from "../account-admin.js";

const NOW = new Date("2026-12-31T10:00:00.000Z");
const quietLogger = { warn() {}, info() {}, error() {} };

const makeWorld = (users) => {
  const rows = new Map(users.map((user) => [user.id, { ...user }]));
  const audits = [];
  const moved = [];
  const profiles = new Map();
  const calls = { team: [], synced: [], reassigned: [], transactions: 0 };
  const modelWith = (model) => ({
    updateMany: async ({ where, data }) => {
      const [field] = Object.keys(where);
      moved.push({ model, field, from: where[field], to: data[field] });
      return { count: model === "project" && field === "ownerId" ? 2 : model === "notification" ? 5 : 0 };
    },
    count: async () => (model === "project" ? 2 : 0),
  });
  const db = {
    user: {
      findUnique: async ({ where }) => (rows.has(where.id) ? { ...rows.get(where.id) } : null),
      findFirst: async ({ where }) => [...rows.values()].find((row) => String(row.email || "").toLowerCase() === String(where.email?.equals || "").toLowerCase()) || null,
      findMany: async () => [...rows.values()].map((row) => ({ ...row })),
      update: async ({ where, data }) => ({ ...Object.assign(rows.get(where.id), data) }),
      create: async ({ data }) => {
        const row = { id: `u${rows.size + 1}`, ...data };
        rows.set(row.id, row);
        return row;
      },
    },
    freelancerProfile: {
      upsert: async ({ where, create, update }) => {
        const current = profiles.get(where.userId);
        const next = current ? { ...current, ...update } : { ...create };
        profiles.set(where.userId, next);
        return next;
      },
      findUnique: async ({ where }) => profiles.get(where.userId) || null,
    },
    engagementAdminAuditLog: { create: async ({ data }) => (audits.push(data), { id: `a${audits.length}`, ...data }) },
  };
  for (const [model] of MERGE_MOVES) if (!db[model]) db[model] = modelWith(model);
  const prisma = {
    ...db,
    $transaction: async (fn) => {
      calls.transactions += 1;
      return fn(db);
    },
  };
  const admin = createAccountAdmin({
    prisma,
    logger: quietLogger,
    now: () => NOW,
    hashPassword: async () => "unusable-hash",
    setInternalExpert: async (_db, id, on) => calls.team.push([id, on]),
    isInternalExpert: async () => false,
    reassignFromManager: async (id) => (calls.reassigned.push(id), { moved: 0 }),
    syncOpenToWork: async (id) => calls.synced.push(id),
  });
  return { admin, rows, audits, moved, profiles, calls };
};

const client = (extra = {}) => ({
  id: "c1",
  fullName: "Asha Client",
  email: "asha@example.com",
  phone: "9000000001",
  phoneNumber: "+919000000001",
  role: "CLIENT",
  roles: [],
  status: "ACTIVE",
  isTest: false,
  deletedAt: null,
  ...extra,
});

test("masking: emails and phones are masked for screens and logs", () => {
  assert.equal(maskEmail("asha@example.com"), "as***@example.com");
  assert.equal(maskPhone("+91 90000 00001"), "********0001");
  assert.equal(maskPhone(""), "");
});

test("delete from admin is soft: suspended, personal details hidden, records kept, audit with masked contacts", async () => {
  const world = makeWorld([client(), { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE" }]);
  await assert.rejects(world.admin.deleteAccount({ userId: "c1", actorId: "admin1", reason: "" }), /why/);
  await assert.rejects(world.admin.deleteAccount({ userId: "admin1", actorId: "admin1", reason: "test" }), /own account/);
  const result = await world.admin.deleteAccount({ userId: "c1", actorId: "admin1", reason: "Asked by the client" });
  assert.equal(result.deleted, true);
  const row = world.rows.get("c1");
  assert.equal(row.status, "SUSPENDED");
  assert.ok(row.deletedAt);
  assert.equal(row.fullName, "Deleted account");
  assert.match(row.email, /^deleted-c1@/);
  assert.equal(row.phone, null);
  assert.equal(row.phoneNumber, null);
  assert.equal(row.passwordHash, "unusable-hash");
  const entry = world.audits[0];
  assert.equal(entry.action, ACCOUNT_AUDIT_ACTION.DELETED);
  assert.equal(entry.reason, "Asked by the client");
  assert.equal(entry.oldValue.email, "as***@example.com");
  assert.ok(!JSON.stringify(entry).includes("9000000001"), "no full phone number in the log");
  await assert.rejects(world.admin.deleteAccount({ userId: "c1", actorId: "admin1", reason: "again" }), /already deleted/);
});

test("test account flag and the Open to Work switch (on / off / automatic) are saved and logged", async () => {
  const world = makeWorld([client(), { ...client({ id: "e1", role: "FREELANCER", email: "e1@example.com" }) }]);
  const flagged = await world.admin.setTestAccount({ userId: "c1", actorId: "admin1", isTest: true });
  assert.equal(flagged.changed, true);
  assert.equal(world.rows.get("c1").isTest, true);
  assert.equal(world.audits[0].action, ACCOUNT_AUDIT_ACTION.TEST_FLAG);
  assert.equal((await world.admin.setTestAccount({ userId: "c1", actorId: "admin1", isTest: true })).changed, false);
  await assert.rejects(world.admin.setTestAccount({ userId: "c1", actorId: "admin1", isTest: "yes" }), /true or false/);

  await world.admin.setOpenToWork({ userId: "e1", actorId: "admin1", mode: "off" });
  assert.equal(world.profiles.get("e1").openToWorkOverride, "OFF");
  await world.admin.setOpenToWork({ userId: "e1", actorId: "admin1", mode: "AUTO" });
  assert.equal(world.profiles.get("e1").openToWorkOverride, null);
  assert.deepEqual(world.calls.synced, ["e1", "e1"]);
  await assert.rejects(world.admin.setOpenToWork({ userId: "c1", actorId: "admin1", mode: "ON" }), /expert/i);
});

test("team member as expert: an existing account gets the FREELANCER role and joins the team; a new one is made", async () => {
  const world = makeWorld([client({ id: "pm1", role: "PROJECT_MANAGER", email: "pm@example.com" })]);
  await world.admin.addTeamExpert({ actorId: "admin1", userId: "pm1" });
  assert.ok(world.rows.get("pm1").roles.includes("FREELANCER"));
  assert.deepEqual(world.calls.team[0], ["pm1", true]);

  const made = await world.admin.addTeamExpert({ actorId: "admin1", fullName: "New Teammate", email: "new.teammate@example.com", phone: "9000000002" });
  const row = world.rows.get(made.id || made.user?.id);
  assert.ok(row, "a new account is created");
  assert.equal(row.role, "FREELANCER");
  assert.equal(row.phoneNumber, "919000000002", "saved like sign-up: with the country code");
  assert.equal(world.calls.team.at(-1)[1], true);
  await assert.rejects(world.admin.addTeamExpert({ actorId: "admin1", fullName: "Again", email: "NEW.teammate@example.com" }), /already exists/);
});

test("duplicates: grouped by the same email (any case) or the same last 10 phone digits; placeholders ignored", () => {
  const groups = groupDuplicateAccounts([
    { id: "a", email: "Asha@Example.com", phone: null, createdAt: "2026-01-01" },
    { id: "b", email: "asha@example.com", phone: null, createdAt: "2026-02-01" },
    { id: "c", email: "x@example.com", phoneNumber: "+919000000003" },
    { id: "d", email: "y@example.com", phone: "9000000003" },
    { id: "e", email: "9000000004@phone.catalance.local" },
    { id: "f", email: "9000000004@phone.catalance.local".replace("9000000004", "9000000005") },
    { id: "g", email: "solo@example.com" },
  ]);
  const sets = groups.map((group) => group.accounts.map((account) => account.id).sort().join(","));
  assert.deepEqual(sets.sort(), ["a,b", "c,d"]);
  assert.ok(groups.find((group) => group.accounts[0].id === "a").matchedBy.includes("same email"));
  assert.ok(groups.find((group) => group.accounts.some((account) => account.id === "c")).matchedBy.includes("same phone"));
});

test("merge: in one transaction every record moves to the account that stays, the duplicate is suspended, and it is logged", async () => {
  const world = makeWorld([
    client({ id: "keep", email: "asha@example.com", phone: null, phoneNumber: null, role: "CLIENT", roles: [] }),
    client({ id: "dup", email: "asha.other@example.com", role: "FREELANCER", roles: [] }),
  ]);
  const preview = await world.admin.previewMerge({ keepId: "keep", mergeId: "dup" });
  assert.ok(preview.moves.some((row) => row.model === "project"));
  assert.deepEqual(preview.addRoles, ["FREELANCER"]);
  assert.equal(preview.copyPhone, true);

  const result = await world.admin.mergeAccounts({ keepId: "keep", mergeId: "dup", actorId: "admin1", reason: "Same person, two sign-ups" });
  assert.equal(world.calls.transactions, 1);
  for (const [model, field] of MERGE_MOVES) {
    assert.ok(world.moved.some((row) => row.model === model && row.field === field && row.from === "dup" && row.to === "keep"), `${model}.${field} moved`);
  }
  assert.equal(result.moved["project.ownerId"].count, 2);
  const keep = world.rows.get("keep");
  assert.ok(keep.roles.includes("FREELANCER"));
  assert.equal(keep.phoneNumber, "+919000000001");
  const dup = world.rows.get("dup");
  assert.equal(dup.status, "SUSPENDED");
  assert.equal(dup.phoneNumber, null);
  const entry = world.audits.at(-1);
  assert.equal(entry.action, ACCOUNT_AUDIT_ACTION.MERGED);
  assert.equal(entry.entityId, "dup");
  assert.equal(entry.targetUserId, "keep");
  assert.equal(entry.reason, "Same person, two sign-ups");

  await assert.rejects(world.admin.mergeAccounts({ keepId: "keep", mergeId: "keep", actorId: "admin1" }), /two different/);
});
