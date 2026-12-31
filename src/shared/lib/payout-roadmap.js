// The expert's payout schedule for one project, built from the server's payout parts
// (GET /payout-requests/earnings → data.projects[].parts). A part becomes payable when the client
// has approved it and paid for it. Amounts are already the expert's own share: never halve them.

const STATUS_TO_ROADMAP = Object.freeze({
  PAID: "paid",
  REQUESTED: "requested",
  PAYABLE: "eligible",
  WAITING_CLIENT_PAYMENT: "upcoming",
  WAITING_APPROVAL: "upcoming",
  OTHER_EXPERT: "no_payout",
});

const toAmount = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
};

/** The earnings entry for one project, or null. */
export const findProjectEarnings = (earningsData, projectId) => {
  const projects = Array.isArray(earningsData?.projects) ? earningsData.projects : [];
  if (!projectId) return null;
  return projects.find((entry) => String(entry?.projectId) === String(projectId)) || null;
};

// Round 6 (R1): an internal project (made by the team, no client payment) pays no payout.
export const INTERNAL_NO_PAYOUT_NOTE = "Internal project: no payout";

/** True when the server says this project pays no payout (an internal project). */
export const isInternalNoPayout = (projectEarnings) => Boolean(projectEarnings?.isInternal);

/**
 * Roadmap items for the project page, or null when there are no parts (the page keeps its old view).
 * Each item: { id, label, phaseOrder, percentage, amount, requestAmount, status, note, approvedAt }.
 */
export const buildPayoutRoadmapFromEarnings = (projectEarnings) => {
  if (isInternalNoPayout(projectEarnings)) {
    const note = String(projectEarnings.noPayoutReason || INTERNAL_NO_PAYOUT_NOTE);
    return [{ id: "internal", label: "Internal project", phaseOrder: 1, percentage: null, amount: 0, requestAmount: 0, status: "no_payout", note, approvedAt: null }];
  }
  const parts = Array.isArray(projectEarnings?.parts) ? projectEarnings.parts : [];
  if (!parts.length) return null;
  return parts.map((part, index) => {
    const sequence = Number(part?.sequence) || index + 1;
    const percentage = Number(part?.percentage);
    const status = STATUS_TO_ROADMAP[String(part?.status || "").toUpperCase()] || "upcoming";
    const amount = toAmount(part?.amount);
    return {
      id: `part-${sequence}`,
      label: Number.isFinite(percentage) && percentage > 0
        ? `${part?.label || `Part ${sequence}`} (${percentage}%)`
        : part?.label || `Part ${sequence}`,
      phaseOrder: Number(part?.approvalPhase) || sequence,
      percentage: Number.isFinite(percentage) ? percentage : null,
      amount,
      // What can be requested now (part of a part may already be requested).
      requestAmount: status === "eligible" ? toAmount(part?.payableAmount) || amount : 0,
      status: amount === 0 && status !== "paid" ? "no_payout" : status,
      note: String(part?.summary || ""),
      approvedAt: part?.approvedAt || null,
    };
  });
};

/** Short lines for the Payments page, e.g. "Part 2 approved on 3 Jan: ₹4,000 payable". */
export const describeProjectPayoutParts = (projectEarnings) => {
  if (isInternalNoPayout(projectEarnings)) {
    return [{ sequence: 0, status: "INTERNAL", summary: String(projectEarnings.noPayoutReason || INTERNAL_NO_PAYOUT_NOTE), payableAmount: 0 }];
  }
  const parts = Array.isArray(projectEarnings?.parts) ? projectEarnings.parts : [];
  return parts
    .map((part) => ({
      sequence: Number(part?.sequence) || 0,
      status: String(part?.status || "").toUpperCase(),
      summary: String(part?.summary || ""),
      payableAmount: toAmount(part?.payableAmount),
    }))
    .filter((line) => line.summary);
};
