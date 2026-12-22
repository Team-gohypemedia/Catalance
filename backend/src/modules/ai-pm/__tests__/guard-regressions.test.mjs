import { test } from "node:test";
import assert from "node:assert/strict";
import { checkOutgoing } from "../guard.js";

test("normal SOP task text passes the guard", () => {
  for (const text of [
    "1. Collect credentials, hosting access, and brand guidelines.",
    "Get hosting credentials from the client through the Catalance chat",
    "Add a forgot password page",
    "Set up the payment gateway",
  ]) assert.equal(checkOutgoing(text, { role: "FREELANCER" }).ok, true, text);
});

test("actually sharing credentials is still blocked", () => {
  for (const text of ["Please share the credentials here", "credentials: admin/abc123", "Your login credentials are admin"]) {
    assert.equal(checkOutgoing(text, { role: "FREELANCER" }).ok, false, text);
  }
});
