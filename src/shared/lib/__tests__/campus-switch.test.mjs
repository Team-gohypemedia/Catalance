// Round 9 (2 Jan): "hide Campus so nobody can open it while we fix it". Admin → Website content → "Campus page
// public" off: the links go (filterSiteNavItems), /campus-connect and the Campus app send visitors home, and a
// Catalance admin still opens Campus. The Campus app's own check is campus/web/src/lib/site-switch.js.
import test from "node:test";
import assert from "node:assert/strict";

import { campusOpenFor, filterSiteNavItems, isSiteAdmin, siteSwitchRedirect } from "../site-info.js";
import { MAIN_TOKEN_KEY, campusMayOpen, isCatalanceAdmin } from "../../../../campus/web/src/lib/site-switch.js";

const OFF = { campusPublic: false, marketplacePublic: true };
const ON = { campusPublic: true, marketplacePublic: true };

test("while Campus is off its links leave the menus and /campus-connect goes home", () => {
  const items = [{ name: "Home", link: "/" }, { name: "Campus", link: "/campus-connect" }, { label: "Campus", to: "/campus-connect" }];
  assert.deepEqual(filterSiteNavItems(items, OFF).map((item) => item.link || item.to), ["/"]);
  assert.equal(filterSiteNavItems(items, ON).length, 3);
  assert.equal(siteSwitchRedirect("/campus-connect", OFF), "/");
  assert.equal(siteSwitchRedirect("/campus-connect", ON), null);
});

test("only an admin opens Campus while it is off", () => {
  assert.equal(isSiteAdmin({ role: "ADMIN" }), true);
  assert.equal(isSiteAdmin({ role: "CLIENT", roles: ["CLIENT", "ADMIN"] }), true);
  assert.equal(isSiteAdmin({ role: "FREELANCER", roles: ["FREELANCER"] }), false);
  assert.equal(isSiteAdmin({ role: "PROJECT_MANAGER" }), false);
  assert.equal(isSiteAdmin(null), false);
  assert.equal(campusOpenFor(OFF, { role: "ADMIN" }), true);
  assert.equal(campusOpenFor(OFF, { role: "FREELANCER" }), false);
  assert.equal(campusOpenFor(OFF, null), false);
  assert.equal(campusOpenFor(ON, null), true);
});

// ---------------------------------------------------------------- the Campus app's own gate

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const fakeFetch = (routes, calls = []) => async (url, options = {}) => {
  calls.push({ url, auth: options.headers?.Authorization || null });
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  const route = routes[path];
  if (route instanceof Error) throw route;
  return route || reply(404, {});
};
const store = (token) => ({ getItem: (key) => (key === MAIN_TOKEN_KEY ? token : null) });

test("the Campus app opens while the switch is on, and never asks who the visitor is", async () => {
  const calls = [];
  const may = await campusMayOpen({ fetch: fakeFetch({ "/api/site-content/site-info": reply(200, { data: ON }) }, calls), storage: store(null) });
  assert.equal(may, true);
  assert.equal(calls.length, 1);
});

test("while the switch is off a visitor is turned away and an admin is let in", async () => {
  const off = { "/api/site-content/site-info": reply(200, { data: OFF }) };
  assert.equal(await campusMayOpen({ fetch: fakeFetch(off), storage: store(null) }), false, "not signed in");
  assert.equal(await campusMayOpen({ fetch: fakeFetch({ ...off, "/api/auth/profile": reply(200, { data: { role: "FREELANCER", roles: ["FREELANCER"] } }) }), storage: store("t1") }), false, "a freelancer");
  assert.equal(await campusMayOpen({ fetch: fakeFetch({ ...off, "/api/auth/profile": reply(401, {}) }), storage: store("old") }), false, "an expired session");
  const calls = [];
  assert.equal(await campusMayOpen({ baseUrl: "https://catalance.in", fetch: fakeFetch({ ...off, "/api/auth/profile": reply(200, { data: { role: "ADMIN" } }) }, calls), storage: store("t2") }), true, "an admin");
  assert.equal(calls[1].url, "https://catalance.in/api/auth/profile");
  assert.equal(calls[1].auth, "Bearer t2");
});

test("if the switch cannot be read, Campus opens as before", async () => {
  assert.equal(await campusMayOpen({ fetch: fakeFetch({ "/api/site-content/site-info": new Error("offline") }), storage: store(null) }), true);
  assert.equal(await campusMayOpen({ fetch: fakeFetch({ "/api/site-content/site-info": reply(500, {}) }), storage: store(null) }), true);
  assert.equal(await campusMayOpen({ fetch: fakeFetch({ "/api/site-content/site-info": reply(200, { data: {} }) }), storage: store(null) }), true);
});

test("the Campus app's admin check matches the main site's", () => {
  for (const user of [{ role: "ADMIN" }, { role: "CLIENT", roles: ["ADMIN"] }, { role: "SUBADMIN" }, { role: "FREELANCER" }, null]) {
    assert.equal(isCatalanceAdmin(user), isSiteAdmin(user), JSON.stringify(user));
  }
});
