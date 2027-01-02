// Three rules every PM page reads the same way (round 7, checklist of 2 Jan 2027). Pure, no imports, so
// the backend (modules/projects/project-health.js: the PM home, the project and AI pages, the chat list)
// and the PM portal (the Work plan, the Projects list) use this one file and no page keeps its own copy.
//
// 1. Who blocks the project: pickBlocker(items, { phaseOrder }).
//    The current part is the first part, in plan order, that still has open work.
//    - The client, when the current part waits for the client: its approval (the AI asked for it, or a
//      finished task waits for the client's check), its payment, or a step the client leads or must send
//      (a client input).
//    - Else the expert, when an expert task of the current part is open (late or not).
//    - Else the project manager: an open decision, a part to confirm, a task the project manager leads, or
//      no expert hired for the expert's tasks.
//    Open work with no part (AI decisions, a change request outside the plan) always counts. Parts after
//    the current one wait for it, so their tasks never decide who blocks. The project manager's approval
//    of the work plan is never a blocker (round 7, decision 3): it is not an open item.
// 2. Waiting for a decision: isWaitingForDecision(health). The project has at least one open AI decision.
//    Every page counts projects ("Projects waiting for a decision"); a page that also shows how many
//    decisions are open calls that number "Decisions".
// 3. No reply: noReplyParty(health). The party the project waits on has gone quiet (the health's silent
//    flag: the client 7 days, the expert 2 days). Home's "No reply from the expert" and the chat list's
//    "No reply" filter.

export const BLOCKER_PARTIES = Object.freeze(["CLIENT", "EXPERT", "PM"]);

const idOrNull = (value) => (value === null || value === undefined || String(value).trim() === "" ? null : String(value).trim());
const wholeCount = (value) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/**
 * Who blocks the project, by the rule above.
 *
 * @param items       every open item: [{ party: "CLIENT" | "EXPERT" | "PM", kind, phaseId }]. kind: "task" (to
 *                    do), "no_expert" (an expert task with no expert hired), "check" (done, not checked),
 *                    "approval" (a part waiting for the client's approval), "payment" (a part waiting for
 *                    the client's payment), "decision", "confirm". phaseId: the part, or null for none.
 * @param phaseOrder  the part ids in plan order (a part not in it counts as after every known part)
 * @returns { party, currentPhaseId, items } with the items of that party that count, or null when nothing
 *          is open.
 */
export const pickBlocker = (items = [], { phaseOrder = [] } = {}) => {
  const open = (Array.isArray(items) ? items : []).filter((item) => item && BLOCKER_PARTIES.includes(item.party));
  if (!open.length) return null;
  const order = (Array.isArray(phaseOrder) ? phaseOrder : []).map((id) => idOrNull(id));
  const rankOf = (phaseId) => {
    const index = order.indexOf(phaseId);
    return index >= 0 ? index : order.length;
  };

  let currentPhaseId = null;
  let best = Infinity;
  for (const item of open) {
    const phaseId = idOrNull(item.phaseId);
    if (phaseId === null) continue;
    const rank = rankOf(phaseId);
    if (rank < best) {
      best = rank;
      currentPhaseId = phaseId;
    }
  }

  const scope = open.filter((item) => {
    const phaseId = idOrNull(item.phaseId);
    return phaseId === null || phaseId === currentPhaseId;
  });
  const clientItems = scope.filter((item) => item.party === "CLIENT");
  if (clientItems.length) return { party: "CLIENT", currentPhaseId, items: clientItems };
  const expertItems = scope.filter((item) => item.party === "EXPERT");
  if (expertItems.length) return { party: "EXPERT", currentPhaseId, items: expertItems };
  const pmItems = scope.filter((item) => item.party === "PM");
  if (pmItems.length) return { party: "PM", currentPhaseId, items: pmItems };
  return null;
};

const PAGE_ROLE_PARTY = Object.freeze({ CLIENT: "CLIENT", FREELANCER: "EXPERT", EXPERT: "EXPERT", PROJECT_MANAGER: "PM", PM: "PM" });

/**
 * The open items of the project page's own task rows, for pickBlocker when the server sends no health:
 * rows [{ phaseId, leadRole: CLIENT | FREELANCER | PROJECT_MANAGER, status: VERIFIED | COMPLETED | PENDING,
 * isHeld }]. A task to do is its lead's; a done task not checked is the client's check.
 */
export const openItemsFromTaskRows = (rows = [], { hasExpert = true } = {}) => {
  const items = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.isHeld) continue;
    const status = String(row.status || "").trim().toUpperCase();
    const phaseId = idOrNull(row.phaseId);
    if (status === "VERIFIED") continue;
    if (status === "COMPLETED") {
      items.push({ party: "CLIENT", kind: "check", phaseId });
      continue;
    }
    const party = PAGE_ROLE_PARTY[String(row.leadRole || "").trim().toUpperCase()] || "EXPERT";
    const noExpert = party === "EXPERT" && !hasExpert;
    items.push({ party: noExpert ? "PM" : party, kind: noExpert ? "no_expert" : "task", phaseId });
  }
  return items;
};

/**
 * Where each part of the Work plan stands against the one blocker: "done" (before the current part, or
 * nothing open once the project waits on nobody), "current" (the part that names who blocks) or "later"
 * (it waits for the current part). → { [phaseId]: "done" | "current" | "later" }
 */
export const partStates = (phaseOrder = [], currentPhaseId = null) => {
  const order = (Array.isArray(phaseOrder) ? phaseOrder : []).map((id) => idOrNull(id)).filter(Boolean);
  const current = idOrNull(currentPhaseId);
  const at = current === null ? -1 : order.indexOf(current);
  return Object.fromEntries(order.map((id, index) => [id, at < 0 ? "done" : index < at ? "done" : index === at ? "current" : "later"]));
};

/**
 * The Work plan's "Blocked by", part by part, from the same answer Home and the Overview show.
 * health: the project's shared health ({ waitingOn, currentPartId }) from the server; when there is none
 * (not loaded, an error), the page's own task rows decide with the same rule (openItemsFromTaskRows).
 * → { party, currentPhaseId, parts: { [phaseId]: { state: "done" | "current" | "later", party } } }
 *   party is set on the current part only: the one person every page names.
 */
export const partBlockers = ({ phaseOrder = [], health = null, rows = [], hasExpert = true } = {}) => {
  let party = null;
  let currentPhaseId = null;
  if (health && typeof health === "object") {
    const waitingOn = String(health.waitingOn || "").trim().toUpperCase();
    party = BLOCKER_PARTIES.includes(waitingOn) ? waitingOn : null;
    currentPhaseId = party ? idOrNull(health.currentPartId) : null;
  } else {
    const blocker = pickBlocker(openItemsFromTaskRows(rows, { hasExpert }), { phaseOrder });
    party = blocker?.party || null;
    currentPhaseId = blocker?.currentPhaseId ?? null;
  }
  const states = partStates(phaseOrder, currentPhaseId);
  const parts = Object.fromEntries(
    Object.entries(states).map(([id, state]) => [id, { state, party: state === "current" ? party : null }])
  );
  return { party, currentPhaseId: states[currentPhaseId] ? currentPhaseId : null, parts };
};

/** True when the project has at least one open AI decision (health.decisionsWaiting, else openIssues.decisions). */
export const isWaitingForDecision = (health) =>
  Math.max(wholeCount(health?.decisionsWaiting), wholeCount(health?.openIssues?.decisions)) > 0;

/** "CLIENT" or "EXPERT" when that party has gone quiet on a project that waits on them (the silent flag), else null. */
export const noReplyParty = (health) => {
  const silent = health?.silent;
  if (!silent || silent.flagged !== true) return null;
  const party = String(silent.party || "").trim().toUpperCase();
  return party === "CLIENT" || party === "EXPERT" ? party : null;
};
