// round 8 (W2): the admin's page titles in the browser. Loaded once from GET /api/page-seo; until then
// (or when it fails) the defaults in page-seo.js are used.
import { useEffect, useSyncExternalStore } from "react";
import { API_BASE_URL, buildCatalanceRequestHeaders } from "./api-client.js";
import { normalizeOverrides } from "./page-seo.js";

let overrides = {};
let loading = null;
const listeners = new Set();

export const setPageSeoOverrides = (value) => {
  overrides = normalizeOverrides(value);
  listeners.forEach((listener) => listener());
};

const load = () => {
  loading ??= fetch(`${API_BASE_URL}/page-seo`, { headers: buildCatalanceRequestHeaders() })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      if (body?.data) setPageSeoOverrides(body.data);
    })
    .catch(() => {
      loading = null;
    });
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePageSeoOverrides = () => {
  useEffect(load, []);
  return useSyncExternalStore(subscribe, () => overrides);
};

// A page with its own title (a blog post, a service) claims the head so the route default does not replace it.
let claimedPath = null;
export const claimHead = (pathname) => {
  claimedPath = pathname;
  return () => {
    if (claimedPath === pathname) claimedPath = null;
  };
};
export const isHeadClaimed = (pathname) => claimedPath === pathname;
