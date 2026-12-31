// Website content on the homepage and the brief (round 4, E1): hero texts and reviews from admin with
// nothing fake as a fallback, only active services on the cards, clean chat titles, per-service placeholder.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_HERO_SUBTITLE,
  DEFAULT_HERO_TITLE,
  DEFAULT_REQUIREMENT_PLACEHOLDER,
  averageRatingLabel,
  cleanChatTitle,
  filterActiveHomeCards,
  initialsOf,
  normalizePublicSiteContent,
  requirementPlaceholderFor,
} from "../site-content.js";

describe("homepage content", () => {
  it("falls back to the agreed hero texts, no badge and no reviews", () => {
    const content = normalizePublicSiteContent(null);
    assert.equal(content.heroTitle, DEFAULT_HERO_TITLE);
    assert.equal(content.heroSubtitle, DEFAULT_HERO_SUBTITLE);
    assert.deepEqual(content.projectsDelivered, { show: false, count: null });
    assert.deepEqual(content.testimonials, []);
  });

  it("uses what admin saved and drops broken reviews", () => {
    const content = normalizePublicSiteContent({
      heroTitle: "Work done",
      heroSubtitle: "",
      projectsDelivered: { show: true, count: 42 },
      testimonials: [
        { id: "a", name: "Priya", role: "Owner", text: "On time.", photoUrl: "https://cdn.example.com/p.jpg", rating: 5 },
        { id: "b", name: "Rahul", text: "Good.", photoUrl: "javascript:alert(1)", rating: 9 },
        { id: "c", name: "", text: "No name" },
      ],
    });
    assert.equal(content.heroTitle, "Work done");
    assert.equal(content.heroSubtitle, "", "an empty sub line is allowed (admin cleared it)");
    assert.deepEqual(content.projectsDelivered, { show: true, count: 42 });
    assert.deepEqual(content.testimonials.map((entry) => entry.id), ["a", "b"]);
    assert.equal(content.testimonials[1].image, "");
    assert.equal(content.testimonials[1].rating, null);
    assert.equal(content.testimonials[0].quote, "On time.");
  });

  it("never shows the badge without a real count", () => {
    assert.deepEqual(normalizePublicSiteContent({ projectsDelivered: { show: true, count: 0 } }).projectsDelivered, { show: false, count: null });
    assert.deepEqual(normalizePublicSiteContent({ projectsDelivered: { show: false, count: 9 } }).projectsDelivered, { show: false, count: null });
  });

  it("average rating and initials", () => {
    assert.equal(averageRatingLabel([{ rating: 5 }, { rating: 4 }, { rating: null }]), "4.5");
    assert.equal(averageRatingLabel([{ rating: null }]), "");
    assert.equal(initialsOf("Priya Shah"), "PS");
    assert.equal(initialsOf(""), "?");
  });
});

describe("homepage service cards", () => {
  const cards = [
    { id: "website-development", title: "Website Development" },
    { id: "ai-video-generation", title: "AI Video Generation" },
    { id: "3d-animation", title: "3D Animation" },
    { id: "seo-gmb", title: "SEO / GMB" },
  ];

  it("shows only cards with an active service", () => {
    const active = [
      { id: "website_development", slug: "website_development", name: "Website Development", active: true },
      { id: "seo", slug: "seo", name: "SEO / GMB" },
    ];
    assert.deepEqual(filterActiveHomeCards(cards, active).map((card) => card.id), ["website-development", "seo-gmb"]);
  });

  it("matches the long 3D service name", () => {
    const active = [{ id: "cgi_video_services", slug: "cgi_video_services", name: "3D Animation/CGI Videos/VFX" }];
    assert.deepEqual(filterActiveHomeCards(cards, active).map((card) => card.id), ["3d-animation"]);
  });

  it("shows every card when the call failed or the list is empty", () => {
    assert.equal(filterActiveHomeCards(cards, null).length, 4);
    assert.equal(filterActiveHomeCards(cards, []).length, 4);
  });
});

describe("chat titles and the requirement box", () => {
  it("strips raw ** from titles", () => {
    assert.equal(cleanChatTitle("**Bakery** Website Proposal"), "Bakery Website Proposal");
    assert.equal(cleanChatTitle("## **Gym** growth plan"), "Gym growth plan");
    assert.equal(cleanChatTitle("**", "AI Proposal"), "AI Proposal");
    assert.equal(cleanChatTitle(null, "AI Proposal"), "AI Proposal");
  });

  it("uses the service placeholder, else the default", () => {
    assert.equal(requirementPlaceholderFor({ requirementPlaceholder: "  Which pages do you need? " }), "Which pages do you need?");
    assert.equal(requirementPlaceholderFor({ requirementPlaceholder: "" }), DEFAULT_REQUIREMENT_PLACEHOLDER);
    assert.equal(requirementPlaceholderFor(null), DEFAULT_REQUIREMENT_PLACEHOLDER);
  });
});
