// Small view helpers for the PM project page: its tabs and the ?tab= link, and who sees a chat
// message. Pure: no React and no network, so node:test covers it
// (src/shared/lib/__tests__/pm-project-view.test.mjs).

/** The page's tabs in order, with a one-line purpose each. */
export const PROJECT_TABS = Object.freeze([
  { value: "overview", label: "Overview", purpose: "The project at a glance: what needs you, who works on it and what the client asked for." },
  { value: "work-plan", label: "Work plan", purpose: "The parts of the work and their tasks. Approve each part when its work is done." },
  { value: "payments", label: "Payments", purpose: "What the client pays and when, payment links and refunds." },
  { value: "messages", label: "Messages", purpose: "The project chat with the client and the expert. You choose who sees each message." },
  { value: "meetings", label: "Meetings", purpose: "Calls with the client and the expert on this project." },
  { value: "close", label: "Close project", purpose: "When all the work is handed over, tick each item and close the project." },
  { value: "updates", label: "Updates", purpose: "Notifications about this project." },
]);

const TAB_VALUES = new Set(PROJECT_TABS.map((tab) => tab.value));
// Older links and plain words that mean a tab.
const TAB_ALIASES = Object.freeze({
  milestones: "work-plan",
  plan: "work-plan",
  workplan: "work-plan",
  sop: "work-plan",
  payment: "payments",
  chat: "messages",
  message: "messages",
  meeting: "meetings",
  closure: "close",
  "close-project": "close",
  notifications: "updates",
});

const readParam = (params, key) => {
  if (!params) return "";
  if (typeof params.get === "function") return String(params.get(key) || "");
  return String(params[key] || "");
};

/**
 * The tab a page address asks for (URLSearchParams or a plain object). ?refund=1 (the refunds
 * window link) opens Payments; anything unknown is Overview.
 */
export const tabFromQuery = (params) => {
  const raw = readParam(params, "tab").trim().toLowerCase();
  const tab = TAB_ALIASES[raw] || raw;
  if (TAB_VALUES.has(tab)) return tab;
  if (readParam(params, "refund") === "1") return "payments";
  return "overview";
};

/** The purpose line of a tab ("" for an unknown one). */
export const tabPurpose = (value) => PROJECT_TABS.find((tab) => tab.value === value)?.purpose || "";

const SCOPE_TAG = /^\[SCOPE:(\w+)\]\s*/i;

/**
 * A stored PM message ("[SCOPE:CLIENT] Hello") as { scope: BOTH | CLIENT | FREELANCER, text }.
 * "[System]" at the start reads as "[Project Manager]", as in the client and expert chats.
 */
export const readMessageScope = (content) => {
  const raw = String(content ?? "");
  const match = raw.match(SCOPE_TAG);
  const tag = match ? match[1].toUpperCase() : "";
  const scope = tag === "CLIENT" || tag === "FREELANCER" ? tag : "BOTH";
  const text = raw.replace(SCOPE_TAG, "").replace(/^\[System\]/i, "[Project Manager]").trim();
  return { scope, text };
};

/** The audience choices of the composer. */
export const MESSAGE_AUDIENCES = Object.freeze([
  { value: "BOTH", label: "Everyone" },
  { value: "CLIENT", label: "Client only" },
  { value: "FREELANCER", label: "Expert only" },
]);

/**
 * Who will see a message, as one sentence for the composer.
 * → { text, blocked } where blocked is true for "Expert only" on a project with no expert.
 */
export const describeMessageAudience = (scope, { clientName = "", expertName = "" } = {}) => {
  const client = String(clientName || "").trim();
  const expert = String(expertName || "").trim();
  const clientRef = client ? `${client} (client)` : "the client";
  const capitalized = clientRef.charAt(0).toUpperCase() + clientRef.slice(1);
  const key = String(scope || "").trim().toUpperCase();
  if (key === "CLIENT") {
    return { text: `Only ${clientRef} will see this.${expert ? ` ${expert} will not.` : ""}`, blocked: false };
  }
  if (key === "FREELANCER") {
    if (!expert) return { text: "This project has no expert yet, so an expert-only message can't be sent.", blocked: true };
    return { text: `Only ${expert} (expert) will see this. ${client || "The client"} will not.`, blocked: false };
  }
  return {
    text: expert
      ? `${capitalized} and ${expert} (expert) will see this.`
      : `${capitalized} will see this. There is no expert on this project yet.`,
    blocked: false,
  };
};

/**
 * The closing checklist. key: what GET /pm/projects/:id/details returns in handoverChecklist;
 * apiKey: the field pm-api.js finalizeHandover sends (and the server lists in `missing`).
 */
export const CLOSURE_ITEMS = Object.freeze([
  {
    key: "sourceCodeTransferred",
    apiKey: "handoverConfirmed",
    label: "Handover done",
    help: "The expert handed over the work: the code, files or logins the client needs.",
  },
  {
    key: "documentationFinalized",
    apiKey: "deliverablesConfirmed",
    label: "Deliverables approved",
    help: "The client looked at what was delivered and said yes.",
  },
  {
    key: "finalFilesDelivered",
    apiKey: "finalFilesDelivered",
    label: "Final files delivered",
    help: "The client has the final files.",
  },
  {
    key: "credentialsShared",
    apiKey: "receiptConfirmed",
    label: "Client confirmed receipt",
    help: "The client told you they received everything.",
  },
  {
    key: "noPendingIssues",
    apiKey: "noIssuesConfirmed",
    label: "No open issues",
    help: "No problem or dispute is still open on this project.",
  },
]);

/** The labels of the checklist items the server says are still missing (by apiKey). */
export const missingClosureLabels = (missing) => {
  const keys = new Set(Array.isArray(missing) ? missing : []);
  return CLOSURE_ITEMS.filter((item) => keys.has(item.apiKey)).map((item) => item.label);
};

/** A work-plan task's status (VERIFIED, COMPLETED, PENDING) in plain words. */
export const taskStatusLabel = (status) => {
  const key = String(status || "").trim().toUpperCase();
  if (key === "VERIFIED") return "Checked";
  if (key === "COMPLETED") return "Waiting for your check";
  return "Not done yet";
};

/** Who leads a task: CLIENT, FREELANCER or PROJECT_MANAGER in plain words. */
export const taskRoleLabel = (role) => {
  const key = String(role || "").trim().toUpperCase();
  if (key === "CLIENT") return "Client";
  if (key === "FREELANCER") return "Expert";
  if (key === "PROJECT_MANAGER") return "Project manager";
  return "Someone";
};

/** A small tag for a message that only one side sees: "Client only", "Expert only", or "". */
export const messageScopeTag = (scope) => {
  const key = String(scope || "").trim().toUpperCase();
  if (key === "CLIENT") return "Client only";
  if (key === "FREELANCER") return "Expert only";
  return "";
};
