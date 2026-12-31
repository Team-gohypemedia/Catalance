import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  amountWithGstText,
  clientPagePath,
  expertLoadInfo,
  expertPagePath,
  lateTaskText,
  pmPeopleApi,
  projectHealthInfo,
  projectPagePath,
  replyTimeText,
  waitingOnText,
  waitingSinceText,
} from "../../../modules/project-manager/services/pm-people-api.js";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

describe("replyTimeText", () => {
  it("says the usual reply time in plain words", () => {
    assert.equal(replyTimeText(5), "Usually replies in about 5 hours");
    assert.equal(replyTimeText(4.6), "Usually replies in about 5 hours");
    assert.equal(replyTimeText(1.2), "Usually replies in about an hour");
    assert.equal(replyTimeText(0.4), "Usually replies in under an hour");
    assert.equal(replyTimeText(26), "Usually replies in about a day");
    assert.equal(replyTimeText(60), "Usually replies in about 3 days");
  });

  it("says when there are not enough replies to tell", () => {
    assert.equal(replyTimeText(null), "Not enough replies in the last 60 days to tell yet");
    assert.equal(replyTimeText(undefined), "Not enough replies in the last 60 days to tell yet");
    assert.equal(replyTimeText("abc"), "Not enough replies in the last 60 days to tell yet");
  });
});

describe("expertLoadInfo", () => {
  it("is red over the limit", () => {
    assert.deepEqual(expertLoadInfo({ active: 6, limit: 5, over: true }), {
      text: "Has 6 active projects (limit 5)",
      tone: "red",
      warning: true,
      active: 6,
      limit: 5,
      help: "More active projects than the limit. You can still invite them, but check they have time first.",
    });
  });

  it("is amber at the limit and grey under it", () => {
    const atLimit = expertLoadInfo({ active: 5, limit: 5, over: false });
    assert.equal(atLimit.tone, "amber");
    assert.equal(atLimit.warning, true);
    const under = expertLoadInfo({ active: 1, limit: 5, over: false });
    assert.equal(under.text, "Has 1 active project (limit 5)");
    assert.equal(under.tone, "grey");
    assert.equal(under.warning, false);
    assert.equal(under.help, "");
  });

  it("trusts the server's over flag only when there is no limit", () => {
    assert.equal(expertLoadInfo({ active: 3, over: true }).tone, "red");
    assert.equal(expertLoadInfo({ active: 3 }).text, "Has 3 active projects");
  });

  it("is null with nothing to show", () => {
    assert.equal(expertLoadInfo(null), null);
    assert.equal(expertLoadInfo({}), null);
    assert.equal(expertLoadInfo({ active: "x" }), null);
  });
});

describe("project words", () => {
  it("uses the health status, else the raw status", () => {
    assert.deepEqual(projectHealthInfo({ health: { status: "STUCK" } }), { label: "Stuck", tone: "red" });
    assert.deepEqual(projectHealthInfo({ health: { status: "LATE" } }), { label: "Running late", tone: "amber" });
    assert.deepEqual(projectHealthInfo({ health: null, rawStatus: "IN_PROGRESS" }), { label: "Work in progress", tone: "blue" });
    assert.deepEqual(projectHealthInfo({ health: null, rawStatus: "COMPLETED" }), { label: "Finished", tone: "green" });
  });

  it("says who the project waits on", () => {
    assert.equal(waitingOnText({ waitingOn: "CLIENT", daysWaiting: 3 }), "Waiting on the client for 3 days");
    assert.equal(waitingOnText({ waitingOn: "EXPERT", daysWaiting: 1 }), "Waiting on the expert for 1 day");
    assert.equal(waitingOnText({ waitingOn: "PM", daysWaiting: 0 }), "Waiting on the project manager");
    assert.equal(waitingOnText({ waitingOn: "NONE" }), "");
    assert.equal(waitingOnText(null), "");
  });

  it("says how late a task is, in IST", () => {
    const now = Date.parse("2026-12-31T06:30:00.000Z");
    assert.equal(lateTaskText("2026-12-28T12:30:00.000Z", now), "Due 28 Dec 2026, 2 days late");
    assert.equal(lateTaskText("2026-12-27T12:30:00.000Z", now), "Due 27 Dec 2026, 3 days late");
    assert.equal(lateTaskText("2026-12-31T00:30:00.000Z", now), "Due 31 Dec 2026, late");
    assert.equal(lateTaskText(null, now), "Late");
  });

  it("shows money before GST with the GST beside it", () => {
    assert.equal(amountWithGstText(40000, 7200), "₹40,000 + ₹7,200 GST");
    assert.equal(amountWithGstText(240000, 43200), "₹2,40,000 + ₹43,200 GST");
  });

  it("says since when, or nothing", () => {
    assert.equal(waitingSinceText("2026-12-28T20:00:00.000Z"), "Waiting since 29 Dec 2026");
    assert.equal(waitingSinceText(null), "");
  });

  it("builds the page links", () => {
    assert.equal(clientPagePath("c 1"), "/project-manager/clients/c%201");
    assert.equal(expertPagePath("e1"), "/project-manager/profile/e1");
    assert.equal(projectPagePath("p1"), "/project-manager/projects/p1");
  });
});

describe("pmPeopleApi", () => {
  it("reads the expert work and client pages", async () => {
    const paths = [];
    const authFetch = async (path) => {
      paths.push(path);
      return jsonResponse(200, { data: { ok: path } });
    };
    assert.deepEqual(await pmPeopleApi.getExpertWork(authFetch, "e/1"), { ok: "/pm/experts/e%2F1/work" });
    assert.deepEqual(await pmPeopleApi.getClient(authFetch, "c1"), { ok: "/pm/clients/c1" });
    assert.deepEqual(paths, ["/pm/experts/e%2F1/work", "/pm/clients/c1"]);
  });

  it("asks loads for each expert once, and nothing for none", async () => {
    const paths = [];
    const authFetch = async (path) => {
      paths.push(path);
      return jsonResponse(200, { data: { e1: { active: 6, limit: 5, over: true } } });
    };
    assert.deepEqual(await pmPeopleApi.getExpertLoads(authFetch, []), {});
    assert.equal(paths.length, 0);
    const loads = await pmPeopleApi.getExpertLoads(authFetch, ["e1", "e2", "e1", ""]);
    assert.deepEqual(loads, { e1: { active: 6, limit: 5, over: true } });
    assert.deepEqual(paths, ["/pm/experts/load?ids=e1%2Ce2"]);
  });

  it("throws the server's message with the status", async () => {
    const authFetch = async () => jsonResponse(404, { message: "Client not found." });
    await assert.rejects(pmPeopleApi.getClient(authFetch, "x"), (error) => {
      assert.equal(error.message, "Client not found.");
      assert.equal(error.status, 404);
      return true;
    });
  });
});
