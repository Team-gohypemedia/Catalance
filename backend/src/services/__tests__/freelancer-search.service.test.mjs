import test from "node:test";
import assert from "node:assert/strict";

import { __testables, searchFreelancersByName } from "../freelancer-search.service.js";

const { toSearchTokens, rankByName, toFreelancerCard } = __testables;

test("search tokens: split on spaces, drop LIKE wildcards, cap at 4", () => {
  assert.deepEqual(toSearchTokens("  Ravindra   Jha "), ["Ravindra", "Jha"]);
  assert.deepEqual(toSearchTokens("50%_off"), ["50off"]);
  assert.deepEqual(toSearchTokens("a b c d e f"), ["a", "b", "c", "d"]);
});

test("a query shorter than 2 letters never hits the database", async () => {
  assert.deepEqual(await searchFreelancersByName({ query: "a" }), []);
  assert.deepEqual(await searchFreelancersByName({ query: "   " }), []);
});

test("names that start with the query rank first", () => {
  assert.ok(rankByName("Ravi", "ravi") < rankByName("Ravindra Jha", "ravi"));
  assert.ok(rankByName("Ravindra Jha", "ravi") < rankByName("Amit Ravi", "ravi"));
  assert.ok(rankByName("Amit Ravi", "ravi") < rankByName("Gravity Labs", "ravi"));
});

test("a search card carries public profile fields only", () => {
  const card = toFreelancerCard({
    id: "u1",
    fullName: "Ravindra Nath Jha",
    email: "private@example.com",
    phoneNumber: "+910000000000",
    avatar: null,
    roles: ["FREELANCER"],
    status: "ACTIVE",
    isVerified: false,
    freelancerProfile: {
      openToWork: false,
      isVerified: true,
      rating: "4.5",
      reviewCount: 3,
      services: ["web_development", "seo"],
      serviceTitle: null,
      professionalBio: "Builds websites.",
      profilePhoto: "https://cdn.example.com/p.png",
      city: "Delhi",
      country: "India",
    },
    _count: { freelancerProjects: 2 },
  });

  assert.equal(card.email, undefined);
  assert.equal(card.phoneNumber, undefined);
  assert.equal(card.avatar, "https://cdn.example.com/p.png");
  assert.equal(card.title, "Web Development");
  assert.deepEqual(card.skills, ["Web Development", "Seo"]);
  assert.equal(card.rating, 4.5);
  assert.equal(card.openToWork, false);
  assert.equal(card.isVerified, true);
  assert.equal(card.projectsDelivered, 2);
  assert.equal(card.location, "Delhi, India");
  assert.equal(card.isSearchResult, true);
});
