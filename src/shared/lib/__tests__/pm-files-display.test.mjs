import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  describeAudience,
  describeConflictSentence,
  formatClock,
  formatDayKey,
  formatHourRange,
  formatIstDate,
  formatIstDateTime,
  formatIstRange,
  formatIstTime,
  formatRupeeAmount,
  groupHourRanges,
  groupSlotsByDay,
  hoursBetween,
  istParts,
  meetingSectionOf,
  meetingStatusInfo,
  nextAvailabilityHours,
  splitBudgetByPlan,
  toIstDayKey,
  toSlotDayKey,
} from "../../../modules/project-manager/lib/pm-files-display.js";

// 30 Dec 2026, 11:00 PM in India is 17:30 UTC.
const LATE_EVENING_IST = "2026-12-30T17:30:00.000Z";
const HOUR = 60 * 60 * 1000;

describe("India time formatting", () => {
  it("formats dates and times in Asia/Kolkata, whatever the machine's zone", () => {
    assert.equal(formatIstDate(LATE_EVENING_IST), "30 Dec 2026");
    assert.equal(formatIstTime(LATE_EVENING_IST), "11:00 PM");
    assert.equal(formatIstDateTime(LATE_EVENING_IST), "30 Dec, 11:00 PM IST");
    assert.equal(formatIstDateTime("2026-12-30T18:30:00.000Z"), "31 Dec, 12:00 AM IST");
    assert.equal(toIstDayKey("2026-12-30T18:30:00.000Z"), "2026-12-31");
    assert.equal(istParts(LATE_EVENING_IST).weekday, 3);
  });

  it("gives nothing for a bad date", () => {
    assert.equal(formatIstDate("nope"), "");
    assert.equal(formatIstTime(null), "");
    assert.equal(formatIstDateTime(""), "");
    assert.equal(formatIstRange(undefined, undefined), "");
    assert.equal(istParts("x"), null);
  });

  it("formats a range on one day, across midnight and over two days", () => {
    assert.equal(formatIstRange("2026-12-31T05:30:00.000Z", "2026-12-31T06:30:00.000Z"), "31 Dec, 11:00 AM to 12:00 PM IST");
    assert.equal(formatIstRange(LATE_EVENING_IST, "2026-12-30T18:30:00.000Z"), "30 Dec, 11:00 PM to 12:00 AM IST");
    assert.equal(formatIstRange(LATE_EVENING_IST, "2026-12-30T19:30:00.000Z"), "30 Dec, 11:00 PM to 31 Dec, 1:00 AM IST");
    assert.equal(formatIstRange(LATE_EVENING_IST, null), "30 Dec, 11:00 PM IST");
    assert.equal(formatIstRange(LATE_EVENING_IST, "2026-12-30T10:00:00.000Z"), "30 Dec, 11:00 PM IST");
  });

  it("writes clock hours in plain words", () => {
    assert.equal(formatClock(0), "12:00 AM");
    assert.equal(formatClock(9), "9:00 AM");
    assert.equal(formatClock(12), "12:00 PM");
    assert.equal(formatClock(13, 5), "1:05 PM");
    assert.equal(formatClock(24), "12:00 AM");
    assert.equal(formatHourRange(10, 13), "10:00 AM to 1:00 PM IST");
  });

  it("writes a calendar day with its weekday", () => {
    assert.equal(formatDayKey("2026-12-30"), "Wed 30 Dec 2026");
    assert.equal(formatDayKey("2026-12-30T12:00:00.000Z"), "Wed 30 Dec 2026");
    assert.equal(formatDayKey("2027-01-04", { year: false }), "Mon 4 Jan");
    assert.equal(formatDayKey("2027-01-04", { weekday: false }), "4 Jan 2027");
    assert.equal(formatDayKey(new Date(2026, 11, 30)), "Wed 30 Dec 2026");
    assert.equal(formatDayKey("2026-02-31"), "");
    assert.equal(formatDayKey("bad"), "");
  });
});

describe("hour slots", () => {
  it("lists the hours between from and to", () => {
    assert.deepEqual(hoursBetween(10, 13), [10, 11, 12]);
    assert.deepEqual(hoursBetween(23, 24), [23]);
    assert.deepEqual(hoursBetween(13, 10), []);
    assert.deepEqual(hoursBetween(10, 10), []);
    assert.deepEqual(hoursBetween("x", 3), []);
  });

  it("joins back-to-back slots with the same booked state into ranges", () => {
    const ranges = groupHourRanges([
      { startHour: 12, endHour: 13 },
      { startHour: 10, endHour: 11 },
      { startHour: 11, endHour: 12, isBooked: true },
      { startHour: 15, endHour: 16 },
      { startHour: 16, endHour: 17 },
      { startHour: 17, endHour: 18 },
    ]);
    assert.deepEqual(
      ranges.map(({ startHour, endHour, booked, hours }) => ({ startHour, endHour, booked, hours })),
      [
        { startHour: 10, endHour: 11, booked: false, hours: [10] },
        { startHour: 11, endHour: 12, booked: true, hours: [11] },
        { startHour: 12, endHour: 13, booked: false, hours: [12] },
        { startHour: 15, endHour: 18, booked: false, hours: [15, 16, 17] },
      ]
    );
  });

  it("copes with bad rows, the same hour twice and no input", () => {
    assert.deepEqual(groupHourRanges(null), []);
    const ranges = groupHourRanges([{ startHour: 9, endHour: 10 }, { startHour: 9, endHour: 10 }, { startHour: "x" }]);
    assert.equal(ranges.length, 1);
    assert.deepEqual(ranges[0].hours, [9]);
  });

  it("reads the day of an availability slot", () => {
    assert.equal(toSlotDayKey("2026-12-30T06:30:00.000Z"), "2026-12-30");
    assert.equal(toSlotDayKey("2026-12-30"), "2026-12-30");
    assert.equal(toSlotDayKey(new Date(2026, 11, 31, 12)), "2026-12-31");
    assert.equal(toSlotDayKey("not a date"), "");
  });

  it("keeps every hour of the day when adding or taking away hours", () => {
    const day = [
      { startHour: 9, endHour: 10 },
      { startHour: 10, endHour: 11, isBooked: true },
      { startHour: 20, endHour: 21 },
    ];
    assert.deepEqual(nextAvailabilityHours(day, { add: [12, 13, 9] }), [9, 10, 12, 13, 20]);
    assert.deepEqual(nextAvailabilityHours(day, { remove: [9, 10] }), [10, 20]);
    assert.deepEqual(nextAvailabilityHours(day, { add: [24, -1, "x"] }), [9, 10, 20]);
    assert.deepEqual(nextAvailabilityHours(null, { add: [11] }), [11]);
  });

  it("groups availability slots by day with open and booked counts", () => {
    const days = groupSlotsByDay([
      { date: "2026-12-31T06:30:00.000Z", startHour: 14, endHour: 15 },
      { date: "2026-12-30T06:30:00.000Z", startHour: 10, endHour: 11 },
      { date: "2026-12-30T06:30:00.000Z", startHour: 11, endHour: 12 },
      { date: "2026-12-30T06:30:00.000Z", startHour: 12, endHour: 13, isBooked: true },
      { date: "", startHour: 9, endHour: 10 },
    ]);
    assert.deepEqual(
      days.map(({ dayKey, openHours, bookedHours, ranges }) => ({
        dayKey,
        openHours,
        bookedHours,
        ranges: ranges.map((range) => formatHourRange(range.startHour, range.endHour)),
      })),
      [
        {
          dayKey: "2026-12-30",
          openHours: 2,
          bookedHours: 1,
          ranges: ["10:00 AM to 12:00 PM IST", "12:00 PM to 1:00 PM IST"],
        },
        { dayKey: "2026-12-31", openHours: 1, bookedHours: 0, ranges: ["2:00 PM to 3:00 PM IST"] },
      ]
    );
  });
});

describe("money", () => {
  it("shows rupees with Indian grouping", () => {
    assert.equal(formatRupeeAmount(85000), "₹85,000");
    assert.equal(formatRupeeAmount("1234567"), "₹12,34,567");
    assert.equal(formatRupeeAmount(-5), "₹0");
    assert.equal(formatRupeeAmount("abc"), "₹0");
  });

  it("splits a budget by a payment plan so the parts add up", () => {
    const plan = {
      parts: [
        { percentage: 20, label: { en: "to start" } },
        { percentage: 40, label: { en: "after the design is approved" } },
        { percentage: 40, label: "before going live" },
      ],
    };
    assert.deepEqual(splitBudgetByPlan(plan, 85000), [
      { percentage: 20, label: "to start", amount: 17000, exact: true },
      { percentage: 40, label: "after the design is approved", amount: 34000, exact: true },
      { percentage: 40, label: "before going live", amount: 34000, exact: true },
    ]);
    const odd = splitBudgetByPlan(plan, 1001);
    assert.equal(odd.reduce((sum, part) => sum + part.amount, 0), 1001);
    assert.equal(odd[0].exact, false);
    assert.deepEqual(
      splitBudgetByPlan(plan, 0).map((part) => part.amount),
      [null, null, null]
    );
    assert.deepEqual(splitBudgetByPlan(null, 500), []);
  });
});

describe("meetings", () => {
  const NOW = Date.parse("2026-12-30T06:00:00.000Z");
  const meeting = (offsetHours, extra = {}) => ({
    startsAt: new Date(NOW + offsetHours * HOUR).toISOString(),
    endsAt: new Date(NOW + (offsetHours + 1) * HOUR).toISOString(),
    status: "APPROVED",
    ...extra,
  });

  it("says who is invited in words", () => {
    assert.equal(describeAudience("BOTH"), "Client and expert");
    assert.equal(describeAudience("client"), "Client only");
    assert.equal(describeAudience("FREELANCER"), "Expert only");
    assert.equal(describeAudience(undefined), "Client and expert");
  });

  it("puts each meeting in Requests, Coming up or Past", () => {
    assert.equal(meetingSectionOf(meeting(2, { status: "PENDING" }), { isRequest: true, now: NOW }), "requests");
    assert.equal(meetingSectionOf(meeting(2, { status: "PENDING" }), { isRequest: false, now: NOW }), "upcoming");
    assert.equal(meetingSectionOf(meeting(2), { now: NOW }), "upcoming");
    assert.equal(meetingSectionOf(meeting(-0.5), { now: NOW }), "upcoming");
    assert.equal(meetingSectionOf(meeting(-3), { now: NOW }), "past");
    assert.equal(meetingSectionOf(meeting(-3, { status: "PENDING" }), { isRequest: true, now: NOW }), "past");
    assert.equal(meetingSectionOf(meeting(4, { status: "CANCELLED" }), { now: NOW }), "past");
    assert.equal(meetingSectionOf(meeting(4, { status: "REJECTED" }), { isRequest: true, now: NOW }), "past");
  });

  it("names each state with a colour tone", () => {
    assert.deepEqual(meetingStatusInfo(meeting(2, { status: "PENDING" }), { isRequest: true, now: NOW }), {
      label: "Waiting for your answer",
      tone: "amber",
    });
    assert.deepEqual(meetingStatusInfo(meeting(2), { now: NOW }), { label: "Coming up", tone: "blue" });
    assert.deepEqual(meetingStatusInfo(meeting(-0.5), { now: NOW }), { label: "Happening now", tone: "blue" });
    assert.deepEqual(meetingStatusInfo(meeting(-3), { now: NOW }), { label: "Done", tone: "green" });
    assert.deepEqual(meetingStatusInfo(meeting(2, { status: "CANCELLED" }), { now: NOW }), { label: "Cancelled", tone: "grey" });
    assert.deepEqual(meetingStatusInfo(meeting(2, { status: "REJECTED" }), { now: NOW }), { label: "Declined", tone: "grey" });
  });

  it("explains a clash in one sentence", () => {
    assert.equal(
      describeConflictSentence([{ title: "Kite Logistics call", startsAt: "2026-12-31T05:30:00.000Z" }]),
      "You already have 'Kite Logistics call' at 11:00 AM IST. Pick another time or schedule anyway."
    );
    assert.equal(
      describeConflictSentence([{ type: "DISPUTE", startHour: 15 }, { title: "Other" }], { action: "move" }),
      "You already have a dispute call at 3:00 PM IST and 1 more meeting at this time. Pick another time or move it anyway."
    );
    assert.equal(
      describeConflictSentence([{ title: "Sync" }]),
      "You already have 'Sync' at this time. Pick another time or schedule anyway."
    );
    assert.equal(
      describeConflictSentence([]),
      "This time clashes with another meeting. Pick another time or schedule anyway."
    );
  });
});
