import test from "node:test";
import assert from "node:assert/strict";

import {
  DESCRIPTION_LIMIT, SEO_PAGES, TITLE_LIMIT, htmlForPage, matchSeoPage, normalizeOverrides,
  prerenderPages, resolvePageSeo,
} from "../page-seo.js";
import { SEO_DATA, getCategorySeoMeta } from "../seo-config.js";

test("routes match their own page", () => {
  const keyOf = (path) => matchSeoPage(path)?.page.key;
  assert.equal(keyOf("/"), "home");
  assert.equal(keyOf("/About/"), "about");
  assert.equal(keyOf("/blog/write"), "blogTool_write");
  assert.equal(keyOf("/blog/how-to-plan"), "blogPost");
  assert.equal(keyOf("/marketplace/service/abc"), "serviceDetail");
  assert.equal(keyOf("/marketplace/web_development"), "marketplaceCategory");
  assert.equal(keyOf("/marketplace/all"), "marketplace");
  assert.equal(keyOf("/project-manager/login"), "pmLogin");
  assert.equal(keyOf("/nope"), "notFound");
  assert.equal(matchSeoPage("/client/project/1"), null);
  assert.equal(matchSeoPage("/admin"), null);
});

// round 8 (lead): the defaults are the titles the site showed before round 8 (the user asked that code does
// not change the website text); the admin changes them in Page titles.
test("every default is set and short, and is the old title", () => {
  for (const page of prerenderPages()) {
    assert.ok(page.title && page.description, page.path);
    assert.ok(page.title.length <= TITLE_LIMIT, `${page.path}: ${page.title.length}`);
    assert.ok(page.description.length <= DESCRIPTION_LIMIT, `${page.path}: ${page.description.length}`);
    assert.doesNotMatch(`${page.title} ${page.description}`, /\{name\}/, page.path);
  }
  assert.equal(new Set(SEO_PAGES.map((page) => page.key)).size, SEO_PAGES.length);
  assert.equal(resolvePageSeo("/").title, "Hire Verified Freelancers in India | Catalance");
  assert.equal(resolvePageSeo("/terms").title, "Catalance Terms of Service");
  assert.equal(resolvePageSeo("/marketplace/seo").title, "Hire SEO Freelancers in India | Catalance");
  assert.equal(resolvePageSeo("/marketplace/unknown_thing").title, resolvePageSeo("/marketplace").title);
  assert.equal(resolvePageSeo("/signin/phone").title, "Sign in | Catalance");
  assert.equal(resolvePageSeo("/try").title, "Try the Catalance AI hiring assistant");
});

test("admin values replace the defaults and fill the template", () => {
  const overrides = normalizeOverrides({ pages: { about: { title: " Us " }, marketplaceCategory: { title: "{name} done" }, junk: { title: "x" } } });
  assert.deepEqual(Object.keys(overrides).sort(), ["about", "marketplaceCategory"]);
  assert.equal(resolvePageSeo("/about", overrides).title, "Us");
  assert.equal(resolvePageSeo("/about", overrides).description, SEO_DATA.about.description);
  assert.equal(resolvePageSeo("/marketplace/seo", overrides).title, "SEO done");
  assert.equal(getCategorySeoMeta("web-development").url, "/marketplace/web_development");
  assert.equal(getCategorySeoMeta("unknown"), null);
});

test("the build step rewrites the head and escapes it", () => {
  const html = '<title>Old</title><meta name="description" content="old" /><meta property="og:title" content="old" /><link rel="canonical" href="https://catalance.in/" />';
  const out = htmlForPage(html, { title: 'A & "B" $1', description: "New", canonical: "https://catalance.in/about" });
  assert.match(out, /<title>A &amp; &quot;B&quot; \$1<\/title>/);
  assert.match(out, /name="description" content="New"/);
  assert.match(out, /property="og:title" content="A &amp;/);
  assert.match(out, /href="https:\/\/catalance\.in\/about"/);
});
