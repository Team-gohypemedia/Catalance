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

test("every default is set, short and unique", () => {
  const titles = new Set();
  for (const page of prerenderPages()) {
    assert.ok(page.title && page.description, page.path);
    assert.ok(page.title.length <= TITLE_LIMIT, `${page.path}: ${page.title.length}`);
    assert.ok(page.description.length <= DESCRIPTION_LIMIT, `${page.path}: ${page.description.length}`);
    assert.doesNotMatch(`${page.title} ${page.description}`, /hire .*freelancer|freelance marketplace|\{name\}/i, page.path);
    if (!page.path.startsWith("/blog/")) {
      assert.ok(!titles.has(page.title), page.title);
      titles.add(page.title);
    }
  }
  assert.equal(new Set(SEO_PAGES.map((page) => page.key)).size, SEO_PAGES.length);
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
