import test from "node:test";
import assert from "node:assert/strict";
import {
  HOME_STATUS_OPTIONS,
  SEARCH_DEBOUNCE_MS,
  clearHomeFilters,
  hasHomeFilters,
  hasOtherHomeFilters,
  homeApiParams,
  managedByOptions,
  readHomeFilters,
  toFilterOptions,
  withHomeParams,
} from "../../../modules/project-manager/lib/pm-home-filters.js";

test("filters read from the URL query; an unknown status is ignored", () => {
  const filters = readHomeFilters(new URLSearchParams("status=stuck&clientId=c1&expertId=e1&managerId=pm2&q=%20kite%20&project=p9"));
  assert.deepEqual(filters, { status: "STUCK", clientId: "c1", expertId: "e1", managerId: "pm2", managedBy: "", q: "kite", project: "p9" });
  assert.equal(readHomeFilters(new URLSearchParams("status=BROKEN")).status, "");
  assert.deepEqual(readHomeFilters(null), { status: "", clientId: "", expertId: "", managerId: "", managedBy: "", q: "", project: "" });
});

// round 7 (S1): "Managed by" (AI, or each project manager) is a server filter like client and expert.
test("round 7: the Managed by filter: read from the URL, sent to the server, cleared with the rest", () => {
  const filters = readHomeFilters(new URLSearchParams("managedBy=AI&status=LATE"));
  assert.equal(filters.managedBy, "AI");
  assert.equal(hasOtherHomeFilters({ managedBy: "AI" }), true);
  assert.deepEqual(homeApiParams(filters), { managedBy: "AI" }, "Late is filtered on the page; managedBy by the server");
  assert.equal(clearHomeFilters(new URLSearchParams("managedBy=pm1&project=p9")).toString(), "project=p9");
  assert.deepEqual(
    managedByOptions([{ id: "AI", name: "AI" }, { id: "pm2", name: "Vikram" }, { id: "pm1", name: "Asha" }]),
    [
      { value: "", label: "Anyone" },
      { value: "AI", label: "AI" },
      { value: "pm1", label: "Asha" },
      { value: "pm2", label: "Vikram" },
    ]
  );
  assert.deepEqual(managedByOptions(undefined), [{ value: "", label: "Anyone" }, { value: "AI", label: "AI" }], "an older server still offers AI");
});

test("changing a filter keeps the others; an empty value removes the key", () => {
  const start = new URLSearchParams("status=LATE&q=kite&project=p9&tab=x");
  assert.equal(withHomeParams(start, { clientId: "c1" }).toString(), "status=LATE&q=kite&project=p9&tab=x&clientId=c1");
  assert.equal(withHomeParams(start, { status: "" }).toString(), "q=kite&project=p9&tab=x");
  assert.equal(withHomeParams(start, { q: "  " }).toString(), "status=LATE&project=p9&tab=x");
  assert.equal(withHomeParams(start, { clientId: "ALL" }).has("clientId"), false);
  // The original is not changed.
  assert.equal(start.get("status"), "LATE");
});

test("Clear filters drops every filter but keeps the open side panel", () => {
  const start = new URLSearchParams("status=LATE&clientId=c1&expertId=e1&managerId=pm1&q=kite&project=p9");
  assert.equal(clearHomeFilters(start).toString(), "project=p9");
});

test("which filters are on", () => {
  assert.equal(hasHomeFilters({ status: "STUCK" }), true);
  assert.equal(hasOtherHomeFilters({ status: "STUCK" }), false);
  assert.equal(hasOtherHomeFilters({ q: "kite" }), true);
  assert.equal(hasOtherHomeFilters({ managerId: "pm1" }), true);
  assert.equal(hasHomeFilters({}), false);
});

test("only WAITING_FOR_ME and the list filters go to GET /pm/home", () => {
  assert.deepEqual(homeApiParams({ status: "STUCK", clientId: "c1", q: "kite", project: "p9" }), { clientId: "c1", q: "kite" });
  assert.deepEqual(homeApiParams({ status: "WAITING_FOR_ME", expertId: "e1", managerId: "pm2" }), {
    status: "WAITING_FOR_ME",
    expertId: "e1",
    managerId: "pm2",
  });
  assert.deepEqual(homeApiParams(null), {});
});

test("select options come from the API's { id, name } lists, sorted, with 'any' first", () => {
  assert.deepEqual(
    toFilterOptions([{ id: "c2", name: "Ravi" }, { id: "c1", name: "Meera" }, { id: "c1", name: "Meera" }, { id: "", name: "x" }, { id: "c3" }], "Any client"),
    [
      { value: "", label: "Any client" },
      { value: "c1", label: "Meera" },
      { value: "c3", label: "No name" },
      { value: "c2", label: "Ravi" },
    ]
  );
  assert.deepEqual(toFilterOptions(null, "Any expert"), [{ value: "", label: "Any expert" }]);
  assert.deepEqual(HOME_STATUS_OPTIONS.map((option) => option.value), ["", "STUCK", "LATE", "ON_TRACK", "WAITING_FOR_ME"]);
  assert.equal(SEARCH_DEBOUNCE_MS, 300);
});
