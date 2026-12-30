// WS-B2: the client fields of one SOP step as the server takes them (sop-library.js: needsClientInput,
// clientLabel, clientAsk, inputDueDays). Trimmed; an empty text is sent as null; a bad number is left out
// (the server then uses 2 days).
export const DEFAULT_INPUT_DUE_DAYS = 2;

export const clientFieldsPayload = (step) => {
  const out = {};
  if (typeof step?.needsClientInput === "boolean") out.needsClientInput = step.needsClientInput;
  const label = String(step?.clientLabel ?? "").trim();
  const ask = String(step?.clientAsk ?? "").trim();
  out.clientLabel = label || null;
  out.clientAsk = ask || null;
  const days = Number(step?.inputDueDays);
  if (Number.isInteger(days) && days >= 1 && days <= 10) out.inputDueDays = days;
  return out;
};
