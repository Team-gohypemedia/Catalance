// Who an AI call is for (round 5, P7). Code that knows the project, user or "this is a test" wraps its work
// in runWithAiContext; the AI usage recorder and the shared LLM client read it. Values given on the call
// itself win over this.

import { AsyncLocalStorage } from "async_hooks";

const storage = new AsyncLocalStorage();

const clean = (context) => Object.fromEntries(Object.entries(context || {}).filter(([, value]) => value !== null && value !== undefined && value !== ""));

export const getAiContext = () => storage.getStore() || {};

export const runWithAiContext = (context, fn) => storage.run({ ...getAiContext(), ...clean(context) }, fn);

/** Add values to the context that is running now (no effect outside runWithAiContext). */
export const setAiContext = (context) => {
  const store = storage.getStore();
  if (store) Object.assign(store, clean(context));
};

/** Wraps every function of a service so that its AI calls carry pick(firstArgument). */
export const scopeAiContext = (methods, pick) =>
  Object.fromEntries(
    Object.entries(methods).map(([name, fn]) => [
      name,
      typeof fn === "function" ? (...args) => runWithAiContext(pick(...args), () => fn(...args)) : fn,
    ]),
  );
