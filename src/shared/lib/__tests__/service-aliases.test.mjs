// Round 4 (C2): the admin's Project Managers list uses the same service aliases as the backend.
import test from "node:test";
import assert from "node:assert/strict";
import { canonicalServiceKey, serviceAllowed } from "../service-aliases.js";

test("'seo' and 'seo-gmb' are one service; no ticks = every service", () => {
  assert.equal(canonicalServiceKey("seo"), canonicalServiceKey("SEO-GMB"));
  assert.equal(serviceAllowed(["seo-gmb"], ["seo"]), true);
  assert.equal(serviceAllowed(["seo-gmb"], ["website"]), false);
  assert.equal(serviceAllowed([], ["website"]), true);
});
