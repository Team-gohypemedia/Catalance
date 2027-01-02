import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  amountWithGstText,
  clientPagePath,
  duePaymentLinkInfo,
  expertLoadInfo,
  expertPagePath,
  expertProfilePath,
  lateTaskText,
  nextPaymentWhenText,
  partText,
  peopleLinksOf,
  peopleProjectRowView,
  pmPeopleApi,
  projectHealthInfo,
  projectPagePath,
  replyBasisText,
  replyTimeText,
  serviceLabel,
  servicesText,
  waitingOnText,
  waitingSinceText,
} from "../../../modules/project-manager/services/pm-people-api.js";
import { safeHttpUrl } from "../../../modules/project-manager/services/pm-files-api.js";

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

  it("says when there are not enough replies to tell (round 7: the last 30 days)", () => {
    assert.equal(replyTimeText(null), "Not enough replies in the last 30 days to tell yet");
    assert.equal(replyTimeText(undefined), "Not enough replies in the last 30 days to tell yet");
    assert.equal(replyTimeText("abc"), "Not enough replies in the last 30 days to tell yet");
    assert.equal(replyTimeText(null, 14), "Not enough replies in the last 14 days to tell yet");
  });

  it("says what the reply time is based on", () => {
    assert.equal(replyBasisText(4, 30), "From 4 replies to the client or project manager in the last 30 days");
    assert.equal(replyBasisText(1), "From 1 reply to the client or project manager in the last 30 days");
    assert.equal(replyBasisText(0), "");
    assert.equal(replyBasisText(undefined), "");
  });
});

describe("round 7: expert and client page words", () => {
  it("names services plainly", () => {
    assert.equal(serviceLabel("web_development"), "Web development");
    assert.equal(serviceLabel("seo"), "SEO");
    assert.equal(serviceLabel("ui-ux_design"), "UI UX design");
    assert.equal(serviceLabel("Web Development"), "Web Development");
    assert.equal(serviceLabel(""), "");
    assert.equal(servicesText(["web_development", "seo", ""]), "Web development · SEO");
    assert.equal(servicesText(null), "");
  });

  it("says which part of the work plan the project is on", () => {
    assert.equal(partText({ number: 2, total: 4, name: "Build", allDone: false }), "Part 2 of 4: Build");
    assert.equal(partText({ number: 1, total: 3, name: "", allDone: false }), "Part 1 of 3");
    assert.equal(partText({ number: 4, total: 4, name: "QA", allDone: true }), "All 4 parts done");
    assert.equal(partText({ number: 1, total: 1, name: "Only", allDone: true }), "The only part is done");
    assert.equal(partText({ number: 2, total: 4, name: "Build" }, { status: "FINISHED" }), "Finished");
    assert.equal(partText(null), "No work plan yet");
  });

  it("builds a project line with the same words as Home", () => {
    const view = peopleProjectRowView(
      {
        id: "p1",
        title: "Shop website",
        rawStatus: "IN_PROGRESS",
        part: { number: 2, total: 4, name: "Build", allDone: false },
        health: {
          status: "LATE",
          reason: "1 task is late.",
          waitingOn: "EXPERT",
          daysWaiting: 2,
          tasks: { total: 24, done: 18, late: 1 },
          endDate: "2027-01-20T12:30:00.000Z",
          managedBy: { mode: "HUMAN", pmId: "pm1", pmName: "Priya PM" },
        },
        client: { id: "c1", name: "Ravi" },
      },
      "pm1"
    );
    assert.deepEqual(view, {
      id: "p1",
      title: "Shop website",
      status: { label: "Running late", tone: "amber" },
      reason: "1 task is late.",
      waiting: "Waiting on the expert for 2 days",
      tasksDone: "18 of 24 tasks done",
      part: "Part 2 of 4: Build",
      endDate: "20 Jan 2027",
      managedBy: "Priya PM (you)",
      client: { id: "c1", name: "Ravi" },
      expert: null,
    });
    const ai = peopleProjectRowView({ id: "p2", health: { status: "ON_TRACK", managedBy: { mode: "AI", pmId: "pm1", pmName: "Priya PM" } } });
    assert.equal(ai.managedBy, "AI");
    assert.equal(ai.endDate, "No end date");
    assert.equal(ai.tasksDone, "");
    const bare = peopleProjectRowView({ id: "p3", rawStatus: "COMPLETED", health: null, expert: { id: "e1", name: "" } });
    assert.equal(bare.status.label, "Finished");
    assert.equal(bare.managedBy, "Not known");
    assert.deepEqual(bare.expert, { id: "e1", name: "Expert" });
  });

  it("says whether the payment due now has a link, with safe links only", () => {
    const sent = duePaymentLinkInfo({ link: { url: "https://rzp.io/l/abc", sentAt: "2026-12-30T06:30:00.000Z" } }, safeHttpUrl);
    assert.deepEqual(sent, { status: "Link sent, waiting for the client", url: "https://rzp.io/l/abc", sent: "Link sent 30 Dec 2026" });
    assert.equal(duePaymentLinkInfo({ link: { url: "javascript:alert(1)", sentAt: null } }, safeHttpUrl).url, "");
    assert.deepEqual(duePaymentLinkInfo({ link: null }), { status: "Due now, no link sent yet", url: "", sent: "" });
    assert.equal(nextPaymentWhenText({ afterParts: 2 }), "Due after part 2 is done");
    assert.equal(nextPaymentWhenText({ afterParts: null }), "");
  });

  it("links a project line's client and expert to their pages", () => {
    assert.deepEqual(peopleLinksOf({ client: { id: "c1" }, expert: { id: "e 1" } }), {
      client: "/project-manager/clients/c1",
      expert: "/project-manager/experts/e%201",
    });
    assert.deepEqual(peopleLinksOf({ client: null, expert: { name: "No id" } }), { client: null, expert: null });
    assert.deepEqual(peopleLinksOf(undefined), { client: null, expert: null });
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
    // Round 7: the expert's page is its own route; the full profile stays where it was.
    assert.equal(expertPagePath("e1"), "/project-manager/experts/e1");
    assert.equal(expertProfilePath("e1"), "/project-manager/profile/e1");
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
