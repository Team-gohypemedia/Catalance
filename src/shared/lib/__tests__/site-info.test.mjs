// Round 8 (W1): website details from Admin → Website content. Contact links, page switches (Marketplace
// off → /services, Campus off → home), menus without switched-off pages, legal page text to blocks, and
// the Marketplace hiding services switched off in Admin → Services. No real numbers or emails in here:
// the defaults are compared with the backend's own constants.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  CAMPUS_OFF_REDIRECT,
  DEFAULT_CAMPUS_PATH,
  DEFAULT_SITE_INFO,
  LEGAL_PAGE_PATHS,
  MARKETPLACE_OFF_REDIRECT,
  filterSiteNavItems,
  formatLegalDate,
  formatPhoneDisplay,
  inactiveServiceTokens,
  isCampusPath,
  isHiddenMarketplaceService,
  isMarketplacePath,
  mailtoHref,
  normalizePublicLegalPage,
  normalizePublicSiteInfo,
  parseLegalBody,
  siteSwitchRedirect,
  telHref,
  whatsappHref,
} from "../site-info.js";
import { DEFAULT_BUSINESS, DEFAULT_SWITCHES, toPublicSiteInfo } from "../../../../backend/src/modules/site-content/site-info.js";

const FAKE = `91${"98765"}${"43210"}`; // a placeholder, not a real number

describe("site info defaults", () => {
  it("match what the backend sends when nothing is saved", () => {
    assert.deepEqual({ ...DEFAULT_SITE_INFO }, toPublicSiteInfo(null, null));
    assert.equal(DEFAULT_SITE_INFO.whatsappNumber, DEFAULT_BUSINESS.whatsappNumber);
    assert.equal(DEFAULT_SITE_INFO.marketplacePublic, DEFAULT_SWITCHES.marketplacePublic);
  });

  it("fall back field by field; switches only from real true/false", () => {
    assert.deepEqual(normalizePublicSiteInfo(null), { ...DEFAULT_SITE_INFO });
    const info = normalizePublicSiteInfo({ businessName: " Example  LLP ", email: "bad", whatsappNumber: FAKE, callNumber: "", marketplacePublic: "yes", campusPublic: false, gstin: "" });
    assert.equal(info.businessName, "Example LLP");
    assert.equal(info.email, DEFAULT_SITE_INFO.email);
    assert.equal(info.whatsappNumber, FAKE);
    assert.equal(info.callNumber, FAKE, "calls use the WhatsApp number when none is set");
    assert.equal(info.marketplacePublic, DEFAULT_SITE_INFO.marketplacePublic, "not a real true/false: the default");
    assert.equal(info.campusPublic, false);
    assert.equal(info.gstin, "", "an empty GSTIN stays empty (hidden)");
  });
});

describe("contact links", () => {
  it("build wa.me, tel and mailto links and a readable number", () => {
    assert.equal(whatsappHref(FAKE), `https://wa.me/${FAKE}`);
    assert.equal(whatsappHref(`+${FAKE}`, "Hi team"), `https://wa.me/${FAKE}?text=Hi%20team`);
    assert.equal(whatsappHref(""), "");
    assert.equal(telHref(FAKE), `tel:+${FAKE}`);
    assert.equal(formatPhoneDisplay(FAKE), "+91 9876543210", "as the site showed numbers before round 8");
    assert.equal(formatPhoneDisplay("442079460000"), "+442079460000");
    assert.equal(mailtoHref("team@example.com"), "mailto:team@example.com");
    assert.equal(mailtoHref("nope"), "");
  });
});

describe("page switches", () => {
  it("knows the Marketplace and Campus paths (not the PM portal's)", () => {
    assert.equal(isMarketplacePath("/marketplace"), true);
    assert.equal(isMarketplacePath("/marketplace/"), true);
    assert.equal(isMarketplacePath("/marketplace/service/12?x=1"), true);
    assert.equal(isMarketplacePath("/marketplace?view=freelancers#specialists-section"), true);
    assert.equal(isMarketplacePath("/project-manager/marketplace"), false);
    assert.equal(isMarketplacePath("/marketplaces"), false);
    assert.equal(isCampusPath(DEFAULT_CAMPUS_PATH), true);
    assert.equal(isCampusPath("/project-manager/campus-talent"), false);
  });

  it("sends switched-off pages on: Marketplace → /services, Campus → home", () => {
    assert.equal(MARKETPLACE_OFF_REDIRECT, "/services");
    assert.equal(CAMPUS_OFF_REDIRECT, "/");
    assert.equal(siteSwitchRedirect("/marketplace/web_development", null), null, "on by default, as before round 8");
    assert.equal(siteSwitchRedirect("/marketplace/web_development", { marketplacePublic: false }), "/services");
    assert.equal(siteSwitchRedirect("/marketplace", { marketplacePublic: true }), null);
    assert.equal(siteSwitchRedirect(DEFAULT_CAMPUS_PATH, null), null, "Campus on by default");
    assert.equal(siteSwitchRedirect(DEFAULT_CAMPUS_PATH, { campusPublic: false }), "/");
    assert.equal(siteSwitchRedirect("/services", { marketplacePublic: false, campusPublic: false }), null);
  });

  it("filters menus by path, keeping the freelancer Opportunity item", () => {
    const desktop = [
      { name: "Home", link: "/" },
      { name: "Service", link: "/service" },
      { name: "Marketplace", link: "/marketplace" },
      { name: "Campus", link: DEFAULT_CAMPUS_PATH },
      { name: "Contact", link: "/contact" },
    ];
    assert.deepEqual(filterSiteNavItems(desktop, null).map((item) => item.name), ["Home", "Service", "Marketplace", "Campus", "Contact"]);
    assert.deepEqual(filterSiteNavItems(desktop, { marketplacePublic: false }).map((item) => item.name), ["Home", "Service", "Campus", "Contact"]);
    assert.deepEqual(filterSiteNavItems(desktop, { marketplacePublic: true, campusPublic: false }).map((item) => item.name), ["Home", "Service", "Marketplace", "Contact"]);
    const mobile = [
      { label: "Opportunity", key: "marketplace", to: "/opportunity" },
      { label: "Campus", key: "campus", to: "/campus-bridge" },
    ];
    assert.deepEqual(filterSiteNavItems(mobile, { campusPublic: false }, { campusPath: "/campus-bridge" }).map((item) => item.label), ["Opportunity"]);
    assert.deepEqual(filterSiteNavItems(null, null), []);
  });
});

describe("legal pages", () => {
  it("turns plain text into paragraphs and bullet lists, never HTML", () => {
    assert.deepEqual(parseLegalBody("First line\nsame paragraph\n\nSecond\n- one\n* two\n• three\nAfter the list"), [
      { type: "paragraph", text: "First line same paragraph" },
      { type: "paragraph", text: "Second" },
      { type: "list", items: ["one", "two", "three"] },
      { type: "paragraph", text: "After the list" },
    ]);
    assert.deepEqual(parseLegalBody("<b>bold</b>"), [{ type: "paragraph", text: "<b>bold</b>" }], "kept as text; React shows it escaped");
    assert.deepEqual(parseLegalBody("\r\n\r\n"), []);
    assert.deepEqual(parseLegalBody("-no space is not a bullet"), [{ type: "paragraph", text: "-no space is not a bullet" }]);
  });

  it("formats the date and checks the page", () => {
    assert.equal(formatLegalDate("2027-01-02"), "2 January 2027");
    assert.equal(formatLegalDate("soon"), "soon");
    assert.equal(normalizePublicLegalPage(null), null);
    assert.equal(normalizePublicLegalPage({ title: "Terms", sections: [] }), null);
    const page = normalizePublicLegalPage({
      title: "Terms",
      lastUpdated: "2027-01-02",
      sections: [{ heading: "One", body: "Text" }, { heading: "", body: "dropped" }],
      business: { businessName: "Example LLP", gstin: "", address: "Somewhere", email: "team@example.com" },
    });
    assert.deepEqual(page.sections, [{ heading: "One", body: "Text" }]);
    assert.deepEqual(page.business, { businessName: "Example LLP", gstin: "", address: "Somewhere", email: "team@example.com" });
    assert.deepEqual(Object.keys(LEGAL_PAGE_PATHS), ["terms", "privacy", "refund", "fees", "security"]);
  });
});

describe("Marketplace: services switched off in Admin → Services", () => {
  const catalog = [
    { id: "customer_support", name: "Customer Support", active: false },
    { id: "modeling_3d", name: "3D Modeling", active: false },
    { id: "software_development", name: "Software Development (Web / SaaS / Custom Systems)", active: false },
    { id: "seo", name: "SEO (Search Engine Optimisation)" },
    { id: "website_uiux", name: "Web Development", active: true },
  ];

  it("hides only the switched-off ones, by key, label or pill text", () => {
    const tokens = inactiveServiceTokens(catalog);
    assert.equal(isHiddenMarketplaceService({ key: "customer_support", label: "Customer Support" }, tokens), true);
    assert.equal(isHiddenMarketplaceService({ value: "3d_modeling", label: "3D Modelling" }, tokens), true);
    assert.equal(isHiddenMarketplaceService("Software Development", tokens), true);
    assert.equal(isHiddenMarketplaceService({ value: "seo", label: "SEO / GMB" }, tokens), false);
    assert.equal(isHiddenMarketplaceService({ value: "web_development", label: "Web Development" }, tokens), false);
  });

  it("hides nothing when the catalog could not be read", () => {
    assert.equal(inactiveServiceTokens(null).size, 0);
    assert.equal(isHiddenMarketplaceService({ key: "customer_support" }, inactiveServiceTokens(undefined)), false);
    assert.equal(isHiddenMarketplaceService(null, inactiveServiceTokens(catalog)), false);
  });
});
