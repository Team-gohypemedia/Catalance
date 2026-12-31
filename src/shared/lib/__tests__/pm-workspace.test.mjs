import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildHourWindow,
  collectMeetingDayKeys,
  conversationFromProject,
  countMeetingsWithinNextHours,
  filterConversations,
  filterMeetingsByDay,
  filterProjectRows,
  isActiveProjectStatus,
  isHttpUrl,
  isMeetingNotEnded,
  isMeetingWithinNextHours,
  isUsableMeetingLink,
  matchesSearch,
  matchesSyncFilter,
  normalizeConversation,
  readMeetingConflicts,
  toHourWindowParts,
  toLocalDayKey,
} from "../pm-workspace.js";

const HOUR = 60 * 60 * 1000;
const NOW = new Date(2026, 11, 30, 10, 0, 0).getTime();
const at = (offsetHours, lengthHours = 1, extra = {}) => ({
  startsAt: new Date(NOW + offsetHours * HOUR).toISOString(),
  endsAt: new Date(NOW + (offsetHours + lengthHours) * HOUR).toISOString(),
  status: "APPROVED",
  ...extra,
});

describe("matchesSearch", () => {
  it("matches every word in any field, case does not matter", () => {
    assert.equal(matchesSearch(["Logo design", "Asha Rao", "Vikram"], "logo asha"), true);
    assert.equal(matchesSearch(["Logo design", "Asha Rao", "Vikram"], "LOGO vik"), true);
    assert.equal(matchesSearch(["Logo design", "Asha Rao", "Vikram"], "logo meena"), false);
  });

  it("keeps everything for an empty query and copes with missing fields", () => {
    assert.equal(matchesSearch(["a"], "   "), true);
    assert.equal(matchesSearch([null, undefined, 3], "3"), true);
  });
});

describe("filterProjectRows", () => {
  const rows = [
    { id: 1, title: "Website revamp", clientName: "Asha Rao", freelancerName: "Unassigned" },
    { id: 2, title: "Mobile app", clientName: "Kiran", freelancerName: "Vikram Singh" },
  ];

  it("filters by title, client and expert", () => {
    assert.deepEqual(filterProjectRows(rows, "website").map((row) => row.id), [1]);
    assert.deepEqual(filterProjectRows(rows, "kiran").map((row) => row.id), [2]);
    assert.deepEqual(filterProjectRows(rows, "vikram").map((row) => row.id), [2]);
    assert.deepEqual(filterProjectRows(rows, "").map((row) => row.id), [1, 2]);
    assert.deepEqual(filterProjectRows(null, "x"), []);
  });
});

describe("matchesSyncFilter", () => {
  it("keeps only recent dates for the 7 and 30 day filters", () => {
    const threeDaysAgo = new Date(NOW - 3 * 24 * HOUR).toISOString();
    const tenDaysAgo = new Date(NOW - 10 * 24 * HOUR).toISOString();
    assert.equal(matchesSyncFilter(threeDaysAgo, "LAST_7_DAYS", NOW), true);
    assert.equal(matchesSyncFilter(tenDaysAgo, "LAST_7_DAYS", NOW), false);
    assert.equal(matchesSyncFilter(tenDaysAgo, "LAST_30_DAYS", NOW), true);
    assert.equal(matchesSyncFilter(tenDaysAgo, "ALL", NOW), true);
    assert.equal(matchesSyncFilter(null, "LAST_7_DAYS", NOW), false);
    assert.equal(matchesSyncFilter(null, "ALL", NOW), true);
  });
});

describe("meetings in the next 24 hours", () => {
  it("counts meetings that start within 24 hours or are running now", () => {
    const meetings = [
      at(2), // later today
      at(23), // tomorrow morning, inside 24 hours
      at(25), // outside 24 hours
      at(-0.5, 1), // running now
      at(-3, 1), // ended earlier today
      at(5, 1, { status: "CANCELLED" }),
      at(6, 1, { status: "REJECTED" }),
      at(7, 1, { status: "PENDING" }),
      { startsAt: "not a date" },
    ];
    assert.equal(countMeetingsWithinNextHours(meetings, { now: NOW }), 4);
    assert.equal(countMeetingsWithinNextHours(meetings, { now: NOW, hours: 1 }), 1);
    assert.equal(countMeetingsWithinNextHours(null, { now: NOW }), 0);
  });

  it("treats a meeting without an end as a single moment", () => {
    assert.equal(isMeetingWithinNextHours({ startsAt: new Date(NOW - HOUR).toISOString() }, { now: NOW }), false);
    assert.equal(isMeetingWithinNextHours({ startsAt: new Date(NOW + HOUR).toISOString() }, { now: NOW }), true);
  });
});

describe("isMeetingNotEnded", () => {
  it("drops ended, cancelled and rejected meetings", () => {
    assert.equal(isMeetingNotEnded(at(-0.5, 1), NOW), true);
    assert.equal(isMeetingNotEnded(at(48), NOW), true);
    assert.equal(isMeetingNotEnded(at(-3, 1), NOW), false);
    assert.equal(isMeetingNotEnded(at(2, 1, { status: "cancelled" }), NOW), false);
  });
});

describe("meetings by day", () => {
  it("keys and filters by the local day", () => {
    const morning = new Date(2026, 11, 30, 9, 0, 0);
    const nextDay = new Date(2026, 11, 31, 9, 0, 0);
    assert.equal(toLocalDayKey(morning), "2026-12-30");
    assert.equal(toLocalDayKey("bad"), "");
    const meetings = [
      { id: "a", startsAt: morning.toISOString() },
      { id: "b", startsAt: nextDay.toISOString() },
      { id: "c", startsAt: nextDay.toISOString(), status: "CANCELLED" },
    ];
    assert.deepEqual(filterMeetingsByDay(meetings, new Date(2026, 11, 31, 18)).map((m) => m.id), ["b", "c"]);
    assert.deepEqual(filterMeetingsByDay(meetings, null).map((m) => m.id), ["a", "b", "c"]);
    assert.deepEqual([...collectMeetingDayKeys(meetings)].sort(), ["2026-12-30", "2026-12-31"]);
  });
});

describe("hour pickers", () => {
  it("builds a local window from a day and whole hours", () => {
    const window = buildHourWindow("2026-12-31", 10, 12);
    assert.equal(window.startsAt, new Date(2026, 11, 31, 10).toISOString());
    assert.equal(window.endsAt, new Date(2026, 11, 31, 12).toISOString());
    assert.equal(buildHourWindow("2026-12-31", 12, 12), null);
    assert.equal(buildHourWindow("31/12/2026", 10, 11), null);
    assert.equal(buildHourWindow("2026-12-31", "x", 11), null);
  });

  it("reads a slot back into the pickers", () => {
    const slot = {
      startsAt: new Date(2026, 11, 31, 15).toISOString(),
      endsAt: new Date(2026, 11, 31, 16, 30).toISOString(),
    };
    assert.deepEqual(toHourWindowParts(slot), { dayKey: "2026-12-31", startHour: 15, endHour: 17 });
    assert.deepEqual(toHourWindowParts({ startsAt: new Date(2026, 11, 31, 9).toISOString() }), {
      dayKey: "2026-12-31",
      startHour: 9,
      endHour: 10,
    });
    assert.equal(toHourWindowParts({ startsAt: "bad" }), null);
  });
});

describe("meeting links", () => {
  it("accepts http and https only", () => {
    assert.equal(isHttpUrl("https://meet.google.com/abc-defg-hij"), true);
    assert.equal(isHttpUrl("http://example.com"), true);
    assert.equal(isHttpUrl("internal://meeting/1"), false);
    assert.equal(isHttpUrl("javascript:alert(1)"), false);
    assert.equal(isHttpUrl(""), false);
  });

  it("hides links the server made up", () => {
    assert.equal(isUsableMeetingLink("https://meet.google.com/abc-defg-hij"), true);
    assert.equal(isUsableMeetingLink("https://zoom.us/j/91234567890"), true);
    assert.equal(isUsableMeetingLink("https://meet.jit.si/Catalance-Meeting-123"), true);
    assert.equal(isUsableMeetingLink("https://meet.google.com/new"), false);
    assert.equal(isUsableMeetingLink("https://zoom.us/j/1767081600000"), false);
    assert.equal(isUsableMeetingLink("internal://meeting/1767081600000"), false);
    assert.equal(isUsableMeetingLink(null), false);
  });
});

describe("readMeetingConflicts", () => {
  const slot = { startsAt: new Date(NOW).toISOString(), endsAt: new Date(NOW + HOUR).toISOString() };

  it("reads top-level, details and data shapes", () => {
    const top = readMeetingConflicts({ error: "Busy", conflicts: [{ id: 1 }], suggestedSlots: [slot] });
    assert.equal(top.message, "Busy");
    assert.equal(top.conflicts.length, 1);
    assert.equal(top.suggestedSlots.length, 1);

    const details = readMeetingConflicts({ message: "Busy", details: { conflicts: [{ id: 2 }], suggestedSlots: [slot, { startsAt: "bad" }] } });
    assert.equal(details.message, "Busy");
    assert.equal(details.conflicts[0].id, 2);
    assert.equal(details.suggestedSlots.length, 1);

    const data = readMeetingConflicts({ data: { conflicts: [], suggestedSlots: [slot] } });
    assert.equal(data.suggestedSlots.length, 1);
  });

  it("copes with an empty answer", () => {
    assert.deepEqual(readMeetingConflicts(null), { message: "", conflicts: [], suggestedSlots: [] });
  });
});

describe("chat list rows", () => {
  const rows = [
    normalizeConversation({
      projectId: "p1",
      title: "Website",
      status: "IN_PROGRESS",
      client: { id: "c1", fullName: "Asha" },
      freelancer: { id: "f1", fullName: "Vikram" },
      lastMessage: { content: "Hi", senderRole: "CLIENT", createdAt: "2026-12-30T08:00:00.000Z" },
      unreadCount: 2,
    }),
    normalizeConversation({ projectId: "p2", title: "Logo", status: "COMPLETED", freelancer: { id: "f1", fullName: "Vikram" } }),
    normalizeConversation({ projectId: "p3", title: "App", status: "PAUSED", client: { id: "c2", fullName: "Kiran" } }),
  ];

  it("normalizes missing parts", () => {
    assert.equal(rows[1].client, null);
    assert.equal(rows[1].lastMessage, null);
    assert.equal(rows[1].unreadCount, 0);
    assert.equal(rows[0].unreadCount, 2);
    assert.equal(normalizeConversation({}).title, "Project");
  });

  it("filters by active, expert and search", () => {
    assert.deepEqual(filterConversations(rows, { activeOnly: true }).map((row) => row.projectId), ["p1"]);
    assert.deepEqual(filterConversations(rows, { freelancerId: "f1" }).map((row) => row.projectId), ["p1", "p2"]);
    assert.deepEqual(filterConversations(rows, { freelancerId: "f9" }), []);
    assert.deepEqual(filterConversations(rows, { query: "kiran" }).map((row) => row.projectId), ["p3"]);
    assert.equal(isActiveProjectStatus("paused"), false);
    assert.equal(isActiveProjectStatus("OPEN"), true);
  });

  it("builds a row from a /pm/projects project", () => {
    const row = conversationFromProject({
      id: "p9",
      title: "Shop",
      status: "OPEN",
      ownerId: "c9",
      owner: { fullName: "Meena" },
      proposals: [{ status: "ACCEPTED", freelancerId: "f9", freelancer: { fullName: "Ravi" } }],
      updatedAt: "2026-12-29T10:00:00.000Z",
    });
    assert.equal(row.projectId, "p9");
    assert.deepEqual(row.client, { id: "c9", fullName: "Meena", avatar: null });
    assert.deepEqual(row.freelancer, { id: "f9", fullName: "Ravi", avatar: null });
    assert.equal(row.lastMessage, null);
    assert.equal(conversationFromProject({ id: "p0", proposals: [] }).freelancer, null);
  });
});
