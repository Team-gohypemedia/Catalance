// Proposal events: a tiny in-process hook system so other modules can react when a proposal is
// created or changes status (an expert accepts an invite, a client hires, ...).
//
// Generic on purpose: no knowledge of WhatsApp or any other listener. With no hook registered,
// emitProposalEvent resolves at once and nothing else happens, so callers behave exactly as before.
//
// Event shape:
//   { type: "proposal.created" | "proposal.status_changed", proposalId, projectId, freelancerId, ownerId,
//     fromStatus, toStatus, actorId, actorRole: "CLIENT" | "FREELANCER" | "ADMIN" | "SYSTEM", at: Date }
//
// Status meaning (see proposal.controller.js updateProposalStatus):
//   - expert accepted an invite: toStatus "QUOTED" + actorRole "FREELANCER" (quote-priced v3 projects),
//     or toStatus "ACCEPTED" + actorRole "FREELANCER" (older non-v3 projects, where that also awards it)
//   - client hired an expert:    toStatus "ACCEPTED" + actorRole "CLIENT"

export const PROPOSAL_EVENT_HOOK_TIMEOUT_MS = 4000;

const hooks = new Map(); // name -> fn (Map keeps registration order)

/** Registers (or replaces, same name) a hook. Returns a function that removes it. */
export const registerProposalEventHook = (name, fn) => {
  const key = String(name || "").trim();
  if (!key || typeof fn !== "function") return () => {};
  hooks.set(key, fn);
  return () => {
    if (hooks.get(key) === fn) hooks.delete(key);
  };
};

export const unregisterProposalEventHook = (name) => hooks.delete(String(name || "").trim());

export const hasProposalEventHooks = () => hooks.size > 0;

const withTimeout = (promise, ms, name) => {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[ProposalEvents] Hook "${name}" took longer than ${ms} ms; not waiting for it.`);
      resolve();
    }, ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/**
 * Runs every hook in parallel with the event. Each hook is awaited for at most `timeoutMs`
 * (default 4 s); a slow hook keeps running in the background but is no longer waited for.
 * Errors are logged and swallowed: this never rejects.
 */
export const emitProposalEvent = async (event, { timeoutMs = PROPOSAL_EVENT_HOOK_TIMEOUT_MS } = {}) => {
  if (hooks.size === 0 || !event || typeof event !== "object") return;
  const frozen = Object.freeze({ ...event, at: event.at instanceof Date ? event.at : new Date() });
  await Promise.all(
    [...hooks.entries()].map(([name, fn]) => {
      let run;
      try {
        run = Promise.resolve(fn(frozen));
      } catch (error) {
        run = Promise.reject(error);
      }
      const guarded = run.catch((error) => {
        console.error(`[ProposalEvents] Hook "${name}" failed:`, error?.message || error);
      });
      return withTimeout(guarded, timeoutMs, name);
    })
  );
};

/** For tests only. */
export const __resetProposalEventHooks = () => hooks.clear();
