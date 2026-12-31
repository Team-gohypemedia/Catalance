import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDateIST,
  formatDateTimeIST,
  formatDayTimeIST,
  formatRupees,
  formatTimeIST,
  istDateKey,
  partsDoneLabel,
  projectStatusInfo,
  timeAgo,
} from "../../../modules/project-manager/lib/pm-plain.js";

test("formatRupees: rupee sign with Indian grouping", () => {
  assert.equal(formatRupees(85000), "₹85,000");
  assert.equal(formatRupees(60000), "₹60,000");
  assert.equal(formatRupees(240000), "₹2,40,000");
  assert.equal(formatRupees(10000000), "₹1,00,00,000");
  assert.equal(formatRupees(999), "₹999");
  assert.equal(formatRupees("45000"), "₹45,000");
  assert.equal(formatRupees(11800.5), "₹11,800.50");
  assert.equal(formatRupees(-500), "-₹500");
});

test("formatRupees: zero and bad input are ₹0", () => {
  assert.equal(formatRupees(0), "₹0");
  assert.equal(formatRupees(null), "₹0");
  assert.equal(formatRupees(undefined), "₹0");
  assert.equal(formatRupees("abc"), "₹0");
  assert.equal(formatRupees(-0.001), "₹0");
});

test("dates are India time whatever the machine's zone", () => {
  // 17:30 UTC is 11:00 PM in India on the same day.
  const lateEvening = "2026-12-30T17:30:00.000Z";
  assert.equal(formatDateIST(lateEvening), "30 Dec 2026");
  assert.equal(formatTimeIST(lateEvening), "11:00 PM IST");
  assert.equal(formatDateTimeIST(lateEvening, "2026-12-30T08:00:00.000Z"), "30 Dec, 11:00 PM IST");
  // 19:00 UTC on the 30th is already the 31st in India.
  assert.equal(formatDateIST("2026-12-30T19:00:00.000Z"), "31 Dec 2026");
  assert.equal(istDateKey("2026-12-30T19:00:00.000Z"), "2026-12-31");
  // Midnight and noon.
  assert.equal(formatTimeIST("2026-12-30T18:30:00.000Z"), "12:00 AM IST");
  assert.equal(formatTimeIST("2026-12-30T06:35:00.000Z"), "12:05 PM IST");
  assert.equal(formatDateIST(new Date(Date.UTC(2026, 8, 1, 6))), "1 Sep 2026");
});

test("formatDateTimeIST adds the year only when it is not this year", () => {
  assert.equal(formatDateTimeIST("2027-01-02T04:00:00.000Z", "2026-12-30T08:00:00.000Z"), "2 Jan 2027, 9:30 AM IST");
});

test("formatDayTimeIST names today, tomorrow and yesterday in India time", () => {
  const now = "2026-12-30T08:00:00.000Z"; // 1:30 PM IST on 30 Dec
  assert.equal(formatDayTimeIST("2026-12-30T17:30:00.000Z", now), "Today, 11:00 PM IST");
  assert.equal(formatDayTimeIST("2026-12-31T05:30:00.000Z", now), "Tomorrow, 11:00 AM IST");
  assert.equal(formatDayTimeIST("2026-12-29T09:30:00.000Z", now), "Yesterday, 3:00 PM IST");
  assert.equal(formatDayTimeIST("2027-01-05T09:30:00.000Z", now), "5 Jan 2027, 3:00 PM IST");
  assert.equal(formatDayTimeIST("2026-12-20T09:30:00.000Z", now), "20 Dec, 3:00 PM IST");
});

test("bad dates give empty text, not 'Invalid Date'", () => {
  for (const value of [null, undefined, "", "not a date"]) {
    assert.equal(formatDateIST(value), "");
    assert.equal(formatDateTimeIST(value), "");
    assert.equal(formatDayTimeIST(value), "");
    assert.equal(timeAgo(value), "");
  }
});

test("timeAgo in plain words", () => {
  const now = Date.parse("2026-12-30T12:00:00.000Z");
  assert.equal(timeAgo(now - 20 * 1000, now), "just now");
  assert.equal(timeAgo(now - 60 * 1000, now), "1 minute ago");
  assert.equal(timeAgo(now - 5 * 60 * 1000, now), "5 minutes ago");
  assert.equal(timeAgo(now - 60 * 60 * 1000, now), "1 hour ago");
  assert.equal(timeAgo(now - 2 * 60 * 60 * 1000, now), "2 hours ago");
  assert.equal(timeAgo(now - 30 * 60 * 60 * 1000, now), "yesterday");
  assert.equal(timeAgo(now - 3 * 24 * 60 * 60 * 1000, now), "3 days ago");
  assert.equal(timeAgo("2026-11-03T06:00:00.000Z", now), "3 Nov 2026");
  assert.equal(timeAgo(now + 2 * 60 * 60 * 1000, now), "in 2 hours");
});

test("projectStatusInfo: raw enums and the PM API's display strings", () => {
  const cases = [
    ["OPEN", "Getting started", "blue"],
    ["Started", "Getting started", "blue"],
    ["IN_PROGRESS", "Work in progress", "blue"],
    ["In Progress", "Work in progress", "blue"],
    ["AWAITING_PAYMENT", "Waiting for payment", "amber"],
    ["PAUSED", "Paused", "amber"],
    ["Paused", "Paused", "amber"],
    ["DISPUTED", "Issue raised", "red"],
    ["Issue Raised", "Issue raised", "red"],
    ["ISSUE RAISED", "Issue raised", "red"],
    ["COMPLETED", "Finished", "green"],
    ["Completed", "Finished", "green"],
    ["CANCELLED", "Cancelled", "grey"],
    ["DRAFT", "Draft", "grey"],
    ["Proposal", "Draft", "grey"],
  ];
  for (const [status, label, tone] of cases) {
    const info = projectStatusInfo(status);
    assert.equal(info.label, label, status);
    assert.equal(info.tone, tone, status);
    assert.equal(typeof info.help, "string");
  }
  assert.equal(projectStatusInfo("OPEN").help, "Setting up the plan and the expert.");
  assert.equal(projectStatusInfo("PAUSED").help, "Nothing moves until you resume it.");
  assert.equal(
    projectStatusInfo("Issue Raised").help,
    "Someone reported a problem. Sort it out on the Disputes page."
  );
});

test("projectStatusInfo keeps an unknown status's own words in grey", () => {
  assert.deepEqual(projectStatusInfo("ON_REVIEW"), { key: "other", label: "On review", tone: "grey", help: "" });
  assert.equal(projectStatusInfo("").label, "Unknown");
  assert.equal(projectStatusInfo(undefined).tone, "grey");
});

test("partsDoneLabel: whole parts in words, anything else as a percent", () => {
  assert.equal(partsDoneLabel(50), "2 of 4 parts done");
  assert.equal(partsDoneLabel(0), "0 of 4 parts done");
  assert.equal(partsDoneLabel(100), "4 of 4 parts done");
  assert.equal(partsDoneLabel(125), "4 of 4 parts done");
  assert.equal(partsDoneLabel(30), "30% done");
  assert.equal(partsDoneLabel(null), "0 of 4 parts done");
  assert.equal(partsDoneLabel("x"), "Not started");
});
