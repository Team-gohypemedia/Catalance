// Round 5 (P4): the time we sold for a project (the plan of the AI project manager fits it).
//
// The sold time is the price row's usual time ("2 to 3 weeks", Admin → Sales Bot → Prices) of the option the
// client paid for. The WhatsApp proposal keeps it with the proposal when it is saved, in the JSON the proposal
// already has (no migration):
//
//   Project.proposalJson.contextSnapshot.soldTime = { text: "2 to 3 weeks", rowId: "web_business",
//                                                     unit: "one_time" | "month", from: "price_table" }
//
// (platform.js buildProposalContext → proposalContext.soldTime → project.controller.js buildProjectProposalJson
// keeps proposalContext as contextSnapshot, also when the project is edited later). Only key names without
// money words are used, because the AI project manager strips money keys from the proposal before it reads it.
//
//   soldTimeFromRow(row)  → the snapshot for a price row or a quote ({ time, id | rowId, unit }), or null
//   cleanSoldTime(value)  → a snapshot as above, cleaned (null when it has no time text)
//   soldTimeOf(project)   → the project's snapshot ({ text, rowId, unit, from }) or null
//
// Pure: no database, no imports.

const MAX_TEXT = 80;

const clip = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max).trim() : text;
};
const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** { text, rowId?, unit, from } from a snapshot-like value; null when there is no time text. */
export const cleanSoldTime = (value) => {
  if (!isMap(value)) return null;
  const text = clip(value.text ?? value.time, MAX_TEXT);
  if (!text) return null;
  const rowId = clip(value.rowId ?? value.id, 60);
  return {
    text,
    ...(rowId ? { rowId } : {}),
    unit: String(value.unit || "").toLowerCase() === "month" ? "month" : "one_time",
    from: clip(value.from, 40) || "price_table",
  };
};

/** The snapshot for a price row ({ id, time, unit }) or a quote ({ rowId, time, unit }). */
export const soldTimeFromRow = (row) => (isMap(row) ? cleanSoldTime({ text: row.time, rowId: row.rowId ?? row.id, unit: row.unit, from: "price_table" }) : null);

const parseJson = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/** The sold time kept with a project's proposal, or null (website proposals and older projects have none). */
export const soldTimeOf = (project) => {
  const proposal = parseJson(project?.proposalJson);
  if (!isMap(proposal)) return null;
  return cleanSoldTime(proposal.contextSnapshot?.soldTime) || cleanSoldTime(proposal.soldTime);
};
