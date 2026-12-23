// Part C: inspiration finder. Fake LLM, fake fetch, fake DNS: no network, no .env, no database.
import test from "node:test";
import assert from "node:assert/strict";

import {
  BUILTIN_FALLBACK,
  DEFAULT_LINES,
  LINE_MAX,
  cleanLine,
  cleanUrl,
  createInspirationFinder,
  isAdultOrGamblingHost,
  isSafeLine,
  siteKey,
} from "../inspiration.js";

// ------------------------------------------------------------------ fakes
const silent = { warn() {}, info() {}, error() {}, log() {} };
const fakeLookup = async (host) => (/private|intranet/.test(host) ? [{ address: "10.0.0.7", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pageHtml = (title, extra = "") =>
  `<!doctype html><html><head><title>${title}</title><meta name="description" content="A lovely place"></head><body><h1>${title}</h1>` +
  `<p>${"Fresh coffee, cosy corners and a friendly team in the heart of the city. ".repeat(8)}</p>${extra}</body></html>`;
const ok = (title, extra) => () => new Response(pageHtml(title, extra), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
const status = (code, contentType = "text/html") => () => new Response("x", { status: code, headers: { "content-type": contentType } });
const redirect = (to, code = 302) => () => new Response(null, { status: code, headers: { location: to } });
const hang = () => (_url, opts) =>
  new Promise((_resolve, reject) => {
    opts?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });

const makeFetch = (routes = {}) => {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push(url);
    const route = routes[url];
    if (!route) return new Response("Not here", { status: 404, headers: { "content-type": "text/html" } });
    return route(url, opts);
  };
  fn.calls = calls;
  return fn;
};

const fakeLlm = (reply) => {
  const calls = [];
  return {
    calls,
    complete: async (args) => {
      calls.push(args);
      return typeof reply === "function" ? reply(args, calls.length) : reply;
    },
  };
};
const jsonReply = (links, annotations) => ({ content: JSON.stringify({ links }), ...(annotations ? { annotations } : {}) });
const cite = (url, title = "") => ({ type: "url_citation", url_citation: { url, title, content: "", start_index: 0, end_index: 1 } });

const fakeSettings = (inspiration = {}) => ({
  get: async (key) => (key === "inspiration" ? { enabled: true, searchModel: "", fallback: {}, blockedDomains: [], ...inspiration } : {}),
});

const FAST = { checkMs: 150, searchMs: 400, totalMs: 1500, checkerMs: 200 };
const makeFinder = ({ llm = null, routes = {}, settings = fakeSettings(), fetchImpl = null, timeouts = FAST, ...rest } = {}) => {
  const fetcher = fetchImpl || makeFetch(routes);
  const finder = createInspirationFinder({ llm, settings, fetchImpl: fetcher, logger: silent, lookup: fakeLookup, timeouts, ...rest });
  return { finder, fetchImpl: fetcher };
};

const CAFE = {
  service: "website",
  business: "restaurant",
  businessText: "cafe",
  brief: { services: ["website"], business: "restaurant", businessText: "cafe", city: "Delhi", topics: { look: { q: "Which look?", a: "modern" } } },
  language: "en",
};
const GOOD3 = [
  { url: "https://www.cafe-one.com/", title: "Cafe One", line: "Warm photos and an easy menu" },
  { url: "https://cafe-two.in/", title: "Cafe Two", line: "Bold colours and quick WhatsApp ordering" },
  { url: "https://www.cafe-three.co.in/home", title: "Cafe Three", line: "Simple layout with the map up front" },
];
const routesFor = (items) => Object.fromEntries(items.map((c) => [c.url, ok(c.title || "A cafe")]));
const NOT_OURS_RE = /our work|we made|humne banaya|catalance|mock-?up|₹/i;

// ------------------------------------------------------------------ tests
test("SEO leads skip inspiration: no search, no link opened", async () => {
  const llm = fakeLlm(jsonReply(GOOD3));
  const { finder, fetchImpl } = makeFinder({ llm, routes: routesFor(GOOD3) });
  assert.deepEqual(await finder.find({ ...CAFE, service: "seo" }), { links: [], source: "skip" });
  assert.deepEqual(await finder.find({ brief: { services: ["seo"] }, language: "hi" }), { links: [], source: "skip" });
  finder.prefetch({ ...CAFE, service: "seo" });
  await sleep(20);
  assert.equal(llm.calls.length, 0);
  assert.equal(fetchImpl.calls.length, 0);
});

test("good candidates are opened and kept with title and line; the search uses the web plugin and settings model", async () => {
  const llm = fakeLlm(jsonReply(GOOD3));
  const { finder } = makeFinder({ llm, routes: routesFor(GOOD3) });
  const result = await finder.find(CAFE);
  assert.equal(result.source, "web");
  assert.deepEqual(result.links, GOOD3);

  const call = llm.calls[0];
  assert.deepEqual(call.plugins, [{ id: "web", max_results: 8 }]);
  assert.equal(call.model, null);
  assert.ok(call.timeoutMs > 0 && call.timeoutMs <= FAST.searchMs);
  assert.match(call.messages[0].content, /JSON/);
  assert.match(call.messages[0].content, /about 6/);
  assert.match(call.messages[0].content, /never say or imply we made them/);
  assert.match(call.messages[1].content, /cafe/);
  assert.match(call.messages[1].content, /modern/);
  assert.match(call.messages[1].content, /Delhi/);

  const llm2 = fakeLlm(jsonReply(GOOD3));
  const { finder: finder2 } = makeFinder({ llm: llm2, routes: routesFor(GOOD3), settings: fakeSettings({ searchModel: "perplexity/sonar" }) });
  await finder2.find(CAFE);
  assert.equal(llm2.calls[0].model, "perplexity/sonar");
});

test("404, timeout, http-only, private/IP, localhost, blocked, parked, login wall, non-HTML, 5xx and adult links are rejected", async () => {
  const good = "https://www.good-cafe.com/";
  const bad = {
    notFound: "https://www.gone-cafe.com/",
    timeout: "https://www.slow-cafe.com/",
    httpOnly: "http://www.plain-cafe.com/",
    privateLiteral: "https://192.168.1.10/",
    publicLiteral: "https://93.184.216.34/",
    loopbackV6: "https://[::1]/",
    localhost: "https://localhost/",
    privateDns: "https://intranet-private.cafe-corp.com/",
    blocked: "https://www.blocked-cafe.com/menu",
    parked: "https://www.parked-cafe.com/",
    parkedRedirect: "https://www.sold-cafe.com/",
    login: "https://www.members-cafe.com/",
    pdf: "https://www.pdf-cafe.com/",
    serverError: "https://www.broken-cafe.com/",
    adult: "https://www.royal-casino-cafe.com/",
    placeholder: "https://www.soon-cafe.com/",
    bounce: "https://www.bounce-cafe.com/",
  };
  const routes = {
    [good]: ok("Good Cafe"),
    [bad.notFound]: status(404),
    [bad.timeout]: hang(),
    [bad.httpOnly]: ok("Plain Cafe"),
    [bad.privateLiteral]: ok("Router"),
    [bad.publicLiteral]: ok("Bare IP"),
    [bad.privateDns]: ok("Intranet"),
    [bad.blocked]: ok("Blocked Cafe"),
    [bad.parked]: ok("parked-cafe.com", "<p>This domain is for sale! Buy this domain today.</p>"),
    [bad.parkedRedirect]: redirect("https://www.sedo.com/search/details/?domain=sold-cafe.com"),
    [bad.login]: redirect("https://www.members-cafe.com/login?next=/"),
    [bad.pdf]: status(200, "application/pdf"),
    [bad.serverError]: status(500),
    [bad.adult]: ok("Royal Casino"),
    [bad.bounce]: () => new Response('<html><head><title>bounce-cafe.com</title><meta http-equiv="refresh" content="0;url=https://lander.example.net/"></head><body></body></html>', { status: 200, headers: { "content-type": "text/html" } }),
    [bad.placeholder]: () => new Response("<html><head><title>Coming soon</title></head><body>Coming soon</body></html>", { status: 200, headers: { "content-type": "text/html" } }),
  };
  const llm = fakeLlm(jsonReply([...Object.values(bad).map((url) => ({ url, title: "Cafe", line: "Nice cafe" })), { url: good, title: "Good Cafe", line: "Nice cafe" }]));
  const { finder, fetchImpl } = makeFinder({ llm, routes, settings: fakeSettings({ blockedDomains: ["https://www.Blocked-Cafe.com/"] }) });

  const result = await finder.find(CAFE);
  assert.equal(result.source, "web");
  assert.deepEqual(result.links.map((l) => l.url), [good]);
  // Unsafe ones are refused before any request is made.
  for (const name of ["httpOnly", "privateLiteral", "publicLiteral", "loopbackV6", "localhost", "privateDns", "blocked", "adult"]) {
    assert.ok(!fetchImpl.calls.includes(bad[name]), `${name} must never be fetched`);
  }
  assert.ok(!fetchImpl.calls.some((u) => u.includes("sedo.com")), "parking redirect target is not opened");
  assert.ok(!fetchImpl.calls.some((u) => u.includes("/login")), "login page is not opened");
  for (const [name, url] of Object.entries(bad)) assert.equal(await finder.checkUrl(url), false, name);
  assert.equal(await finder.checkUrl(good), true);
  assert.equal(await finder.checkUrl("not a url"), false);
  assert.equal(await finder.checkUrl("https://metadata.google.internal/"), false);
});

test("redirects are followed (and re-checked on every hop)", async () => {
  const start = "https://cafe-moved.com/";
  const routes = {
    [start]: redirect("/new-home", 301),
    "https://cafe-moved.com/new-home": ok("Moved Cafe"),
    "https://cafe-sneaky.com/": redirect("https://192.168.0.1/admin"),
    "https://cafe-loop.com/": redirect("https://cafe-loop.com/"),
  };
  const { finder, fetchImpl } = makeFinder({ routes });
  assert.equal(await finder.checkUrl(start), true);
  assert.equal(await finder.checkUrl("https://cafe-sneaky.com/"), false);
  assert.ok(!fetchImpl.calls.includes("https://192.168.0.1/admin"));
  assert.equal(await finder.checkUrl("https://cafe-loop.com/"), false);
});

test("only 3 are kept, from 3 different sites (subdomains count as the same site)", async () => {
  const items = [
    { url: "https://www.alpha.com/", title: "Alpha" },
    { url: "https://alpha.com/menu", title: "Alpha menu" },
    { url: "https://shop.alpha.com/", title: "Alpha shop" },
    { url: "https://www.beta.in/", title: "Beta" },
    { url: "https://gamma.co.in/", title: "Gamma" },
    { url: "https://www.delta.com/", title: "Delta" },
  ].map((c) => ({ ...c, line: "Clean and modern" }));
  const { finder } = makeFinder({ llm: fakeLlm(jsonReply(items)), routes: routesFor(items) });
  const result = await finder.find(CAFE);
  assert.deepEqual(result.links.map((l) => l.url), ["https://www.alpha.com/", "https://www.beta.in/", "https://gamma.co.in/"]);
  assert.equal(new Set(result.links.map((l) => siteKey(l.url))).size, 3);
});

test("social leads: Instagram accounts count as different sites; a walled Instagram link is kept only when the search cited it", async () => {
  const ig = (handle) => `https://www.instagram.com/${handle}/`;
  const loginWall = (handle) => redirect(`https://www.instagram.com/accounts/login/?next=%2F${handle}%2F`);
  const items = [
    { url: ig("walled_cited"), title: "Walled Cited", line: "Bright reels" },
    { url: ig("walled_uncited"), title: "Walled Uncited", line: "Nice grid" },
    { url: ig("missing_page"), title: "Missing", line: "Nice grid" },
    { url: "https://www.instagram.com/explore/tags/cafe/", title: "Explore", line: "Nice grid" },
    { url: `${ig("open_page")}?igsh=abc123`, title: "Open Page", line: "Same look in every post" },
    { url: `${ig("open_page")}?hl=en`, title: "Open Page again", line: "Same look in every post" },
  ];
  const routes = {
    [ig("walled_cited")]: loginWall("walled_cited"),
    [ig("walled_uncited")]: loginWall("walled_uncited"),
    [ig("missing_page")]: ok("Instagram", "<p>Sorry, this page isn't available.</p>"),
    [ig("open_page")]: ok("Open Page (@open_page) • Instagram photos and videos"),
    [`${ig("open_page")}?hl=en`]: ok("Open Page (@open_page) • Instagram photos and videos"),
  };
  const llm = fakeLlm(jsonReply(items, [cite(ig("walled_cited"), "Walled Cited")]));
  const { finder, fetchImpl } = makeFinder({ llm, routes });
  const result = await finder.find({ ...CAFE, service: "social" });
  assert.equal(result.source, "web");
  assert.deepEqual(result.links.map((l) => l.url), [ig("walled_cited"), ig("open_page")]); // tracking param removed, same account once
  assert.ok(!fetchImpl.calls.some((u) => u.includes("/explore/")));
  assert.equal(await finder.checkUrl(ig("walled_uncited")), false);
  assert.equal(await finder.checkUrl(ig("walled_uncited"), { trusted: true }), true);
  assert.equal(await finder.checkUrl(ig("missing_page"), { trusted: true }), false);

  // Three different accounts on instagram.com are three sites.
  const three = ["one_cafe", "two_cafe", "three_cafe"].map((h) => ({ url: ig(h), title: h, line: "Warm photos" }));
  const { finder: f2 } = makeFinder({ llm: fakeLlm(jsonReply(three)), routes: Object.fromEntries(three.map((c) => [c.url, ok(`${c.title} • Instagram`)])) });
  assert.equal((await f2.find({ ...CAFE, service: "social" })).links.length, 3);
});

test("website leads never get social pages, directories, competitors or listicles from the search", async () => {
  const items = [
    { url: "https://www.instagram.com/some_cafe/", title: "IG" },
    { url: "https://www.zomato.com/delhi/some-cafe", title: "Zomato listing" },
    { url: "https://www.fiverr.com/gigs/website", title: "Fiverr" },
    { url: "https://www.google.com/search?q=cafe", title: "Google" },
    { url: "https://www.cafe-blog.com/blog/top-10-cafe-websites", title: "Top 10" },
    { url: "https://catalance.in/work", title: "Catalance" },
    ...GOOD3,
  ];
  const routes = Object.fromEntries(items.map((c) => [c.url, ok(c.title)]));
  const { finder } = makeFinder({ llm: fakeLlm(jsonReply(items)), routes });
  const result = await finder.find(CAFE);
  assert.deepEqual(result.links.map((l) => l.url), GOOD3.map((c) => c.url));
});

test("url_citation annotations are harvested (even when the JSON is garbage)", async () => {
  const annotations = [
    cite("https://www.cited-one.com/", "Cited One"),
    cite("https://www.cited-one.com/", "Cited One again"),
    cite("https://en.wikipedia.org/wiki/Cafe", "Wikipedia"),
    cite("https://cited-two.in/", "Cited Two"),
    cite("https://www.cited-three.com/about", "Cited Three"),
  ];
  const llm = fakeLlm({ content: "Here are some lovely cafes I found!", annotations });
  const routes = {
    "https://www.cited-one.com/": ok("Cited One"),
    "https://cited-two.in/": ok("Cited Two"),
    "https://www.cited-three.com/about": ok("Cited Three"),
    "https://en.wikipedia.org/wiki/Cafe": ok("Wikipedia"),
  };
  const { finder } = makeFinder({ llm, routes });
  const result = await finder.find({ ...CAFE, language: "hinglish" });
  assert.equal(result.source, "web");
  assert.deepEqual(result.links.map((l) => l.url), ["https://www.cited-one.com/", "https://cited-two.in/", "https://www.cited-three.com/about"]);
  assert.deepEqual(result.links.map((l) => l.title), ["Cited One", "Cited Two", "Cited Three"]);
  assert.deepEqual(result.links.map((l) => l.line), DEFAULT_LINES.website.hinglish);

  // JSON + annotations: both used, JSON first, no duplicates.
  const llm2 = fakeLlm(jsonReply([GOOD3[0]], [cite(GOOD3[0].url, "dup"), cite("https://cited-two.in/", "Cited Two")]));
  const { finder: f2 } = makeFinder({ llm: llm2, routes: { ...routes, ...routesFor(GOOD3) } });
  const r2 = await f2.find(CAFE);
  assert.deepEqual(r2.links.map((l) => l.url), [GOOD3[0].url, "https://cited-two.in/"]);
  assert.equal(r2.links[0].line, GOOD3[0].line);
});

test("garbage JSON (no annotations) gives the admin fallback, by service:business then service", async () => {
  const fallback = [
    { url: "https://fb-one.com/", title: "FB One", line: "Admin pick one" },
    { url: "https://fb-two.com/", title: "FB Two", line: "Admin pick two" },
    { url: "https://fb-three.com/", title: "FB Three", line: "Admin pick three" },
  ];
  const llm = fakeLlm({ content: '{"links": [ {"url": "https://broken' });
  const { finder } = makeFinder({ llm, routes: routesFor(fallback), settings: fakeSettings({ fallback: { "website:restaurant": fallback } }) });
  const result = await finder.find(CAFE);
  assert.deepEqual(result, { links: fallback, source: "fallback" });

  const { finder: f2 } = makeFinder({ llm: fakeLlm({ content: "nope" }), routes: routesFor(fallback), settings: fakeSettings({ fallback: { website: fallback } }) });
  assert.equal((await f2.find({ ...CAFE, business: "clinic", businessText: "dental clinic" })).source, "fallback");
});

test("the fallback is checked too; web results are topped up from it; enabled:false uses only the fallback", async () => {
  const fallback = [
    { url: "https://dead-fallback.com/", title: "Dead", line: "x" },
    { url: "http://insecure-fallback.com/", title: "Insecure", line: "x" },
    { url: "https://fb-one.com/", title: "FB One", line: "Admin pick one" },
    { url: "https://fb-two.com/", title: "FB Two", line: "Admin pick two" },
    { url: "https://fb-three.com/", title: "FB Three", line: "Admin pick three" },
  ];
  const routes = { ...routesFor(fallback.slice(2)), "http://insecure-fallback.com/": ok("Insecure") };
  delete routes["https://dead-fallback.com/"];
  const settings = fakeSettings({ fallback: { "website:restaurant": fallback } });

  const { finder, fetchImpl } = makeFinder({ llm: fakeLlm({ content: "garbage" }), routes, settings });
  const result = await finder.find(CAFE);
  assert.equal(result.source, "fallback");
  assert.deepEqual(result.links.map((l) => l.url), ["https://fb-one.com/", "https://fb-two.com/", "https://fb-three.com/"]);
  assert.ok(fetchImpl.calls.includes("https://dead-fallback.com/"), "fallback links are opened");
  assert.ok(!fetchImpl.calls.includes("http://insecure-fallback.com/"));

  // 1 good web link + 2 from the fallback (different sites) → still "web".
  const { finder: f2 } = makeFinder({ llm: fakeLlm(jsonReply([GOOD3[0]])), routes: { ...routes, ...routesFor(GOOD3) }, settings });
  const r2 = await f2.find(CAFE);
  assert.equal(r2.source, "web");
  assert.deepEqual(r2.links.map((l) => l.url), [GOOD3[0].url, "https://fb-one.com/", "https://fb-two.com/"]);

  // Switched off: no search at all.
  const llm3 = fakeLlm(jsonReply(GOOD3));
  const { finder: f3 } = makeFinder({ llm: llm3, routes: { ...routes, ...routesFor(GOOD3) }, settings: fakeSettings({ enabled: false, fallback: { website: fallback } }) });
  const r3 = await f3.find(CAFE);
  assert.equal(llm3.calls.length, 0);
  assert.equal(r3.source, "fallback");

  // Nothing works anywhere → none.
  const { finder: f4 } = makeFinder({ llm: fakeLlm({ content: "garbage" }) });
  assert.deepEqual(await f4.find(CAFE), { links: [], source: "none" });
});

test("built-in fallback: https, well formed, 3+ sites per service, safe lines in every language; used and checked when nothing else works", async () => {
  for (const [service, list] of Object.entries(BUILTIN_FALLBACK)) {
    assert.ok(new Set(list.map((e) => siteKey(e.url))).size >= 3, `${service} has 3+ distinct sites`);
    for (const entry of list) {
      assert.equal(cleanUrl(entry.url), entry.url, entry.url);
      assert.ok(entry.url.startsWith("https://"), entry.url);
      for (const lang of ["en", "hi", "hinglish"]) assert.ok(isSafeLine(entry.lines[lang], lang), `${entry.url} ${lang}`);
    }
  }
  for (const [set, byLang] of Object.entries(DEFAULT_LINES)) {
    for (const lang of ["en", "hi", "hinglish"]) for (const line of byLang[lang]) assert.ok(isSafeLine(line, lang), `${set} ${lang}: ${line}`);
  }

  const builtin = BUILTIN_FALLBACK.logo;
  const routes = Object.fromEntries(builtin.slice(1).map((e) => [e.url, ok(e.title)])); // the first one is "down"
  const { finder } = makeFinder({ llm: fakeLlm({ content: "garbage" }), routes });
  const result = await finder.find({ ...CAFE, service: "logo", language: "hi" });
  assert.equal(result.source, "fallback");
  assert.deepEqual(result.links.map((l) => l.url), builtin.slice(1, 4).map((e) => e.url));
  assert.deepEqual(result.links.map((l) => l.line), builtin.slice(1, 4).map((e) => e.lines.hi));
});

test("results are cached for 24 h per (service, business, brief keywords, language); concurrent calls share one search", async () => {
  let t = 1_000_000;
  const llm = fakeLlm(async () => {
    await sleep(30);
    return jsonReply(GOOD3);
  });
  const { finder } = makeFinder({ llm, routes: routesFor(GOOD3), now: () => t });

  const [a, b] = await Promise.all([finder.find(CAFE), finder.find(CAFE)]);
  assert.equal(llm.calls.length, 1);
  assert.deepEqual(a, b);
  a.links[0].url = "https://changed.example.com/";
  const c = await finder.find(CAFE);
  assert.equal(llm.calls.length, 1, "cached");
  assert.equal(c.links[0].url, GOOD3[0].url, "callers get copies");

  await finder.find({ ...CAFE, brief: { ...CAFE.brief, topics: { look: { a: "classic vintage" } } } });
  assert.equal(llm.calls.length, 2, "different brief keywords → new search");
  await finder.find({ ...CAFE, language: "hi" });
  assert.equal(llm.calls.length, 3, "different language → new search");

  t += 86_400_000 + 1;
  await finder.find(CAFE);
  assert.equal(llm.calls.length, 4, "expired after 24 h");
});

test("prefetch starts the search in the background; find reuses it (even after more answers arrived)", async () => {
  const llm = fakeLlm(async () => {
    await sleep(40);
    return jsonReply(GOOD3);
  });
  const { finder } = makeFinder({ llm, routes: routesFor(GOOD3) });
  const early = { ...CAFE, brief: { ...CAFE.brief, topics: { goal: { a: "orders" } } } };
  assert.equal(finder.prefetch(early), undefined);
  finder.prefetch(early); // de-duplicated
  await sleep(5);
  assert.equal(llm.calls.length, 1);
  const later = { ...CAFE, brief: { ...CAFE.brief, topics: { goal: { a: "orders" }, look: { a: "modern" } } } };
  const result = await finder.find(later);
  assert.equal(llm.calls.length, 1);
  assert.equal(result.source, "web");
  assert.equal(result.links.length, 3);
  await finder.find(later);
  await finder.find(early);
  assert.equal(llm.calls.length, 1);
});

test("lines are cleaned, clamped to 90 chars and never claim the work as ours", async () => {
  const long = "Beautiful warm photos of every dish, a clean menu, quick WhatsApp ordering, Google Maps right on top and lovely reviews";
  const items = [
    { ...GOOD3[0], line: long },
    { ...GOOD3[1], line: "This is our work for a cafe in Delhi" },
    { ...GOOD3[2], line: "We made this site with a big menu" },
  ];
  const { finder } = makeFinder({ llm: fakeLlm(jsonReply(items)), routes: routesFor(GOOD3) });
  const result = await finder.find(CAFE);
  assert.equal(result.links.length, 3);
  for (const link of result.links) {
    assert.ok(link.line.length <= LINE_MAX, link.line);
    assert.doesNotMatch(link.line, NOT_OURS_RE);
  }
  assert.ok(long.startsWith(result.links[0].line) && result.links[0].line.length > 60, "clamped at a word boundary");
  assert.equal(result.links[1].line, DEFAULT_LINES.website.en[1]);
  assert.equal(result.links[2].line, DEFAULT_LINES.website.en[2]);

  const items2 = [
    { ...GOOD3[0], line: "Humne banaya ye design, bahut modern hai" },
    { ...GOOD3[1], line: "Menu sirf ₹199 se shuru" },
    { ...GOOD3[2], line: "Designed by Catalance, free mock-up bhi milega" },
  ];
  const { finder: f2 } = makeFinder({ llm: fakeLlm(jsonReply(items2)), routes: routesFor(GOOD3) });
  const r2 = await f2.find({ ...CAFE, language: "hinglish" });
  assert.deepEqual(r2.links.map((l) => l.line), DEFAULT_LINES.website.hinglish);

  assert.equal(cleanLine("**1. Lovely   menu**\n", "en"), "Lovely menu");
  assert.equal(cleanLine("hamara kaam dekho", "hinglish"), null);
  assert.equal(cleanLine("हमने यह वेबसाइट बनाई", "hi"), null);
  assert.equal(cleanLine("Our client loved it", "en"), null);
  assert.equal(cleanLine("Call 9876543210 now", "en"), null);
  assert.equal(cleanLine("Visit https://x.com", "en"), null);
});

test("titles never carry 'our work' and fall back to the site name", async () => {
  const items = [{ url: "https://www.agency-x.com/", title: "Our Work | Agency X", line: "Bold layout" }, GOOD3[1], GOOD3[2]];
  const { finder } = makeFinder({ llm: fakeLlm(jsonReply(items)), routes: { ...routesFor(GOOD3), "https://www.agency-x.com/": ok("Our Work | Agency X") } });
  const result = await finder.find(CAFE);
  assert.equal(result.links[0].title, "agency-x.com");
});

test("language passthrough: the prompt asks for the lead's language and lines in the wrong script are replaced", async () => {
  const hiItems = [
    { ...GOOD3[0], line: "गर्म रंग और आसान मेन्यू" },
    { ...GOOD3[1], line: "Bold colours and quick ordering" },
    { ...GOOD3[2], line: "साफ़ लेआउट, नक्शा सबसे ऊपर" },
  ];
  const llm = fakeLlm(jsonReply(hiItems));
  const { finder } = makeFinder({ llm, routes: routesFor(GOOD3) });
  const hi = await finder.find({ ...CAFE, language: "hi" });
  assert.match(llm.calls[0].messages[0].content, /Devanagari/);
  assert.match(llm.calls[0].messages[1].content, /"lineLanguage":"hi"/);
  assert.deepEqual(hi.links.map((l) => l.line), ["गर्म रंग और आसान मेन्यू", DEFAULT_LINES.website.hi[1], "साफ़ लेआउट, नक्शा सबसे ऊपर"]);

  const llm2 = fakeLlm(jsonReply([{ ...GOOD3[0], line: "गर्म रंग और आसान मेन्यू" }, { ...GOOD3[1], line: "Menu dekhna easy hai" }, GOOD3[2]]));
  const { finder: f2 } = makeFinder({ llm: llm2, routes: routesFor(GOOD3) });
  const hinglish = await f2.find({ ...CAFE, language: "hinglish" });
  assert.match(llm2.calls[0].messages[0].content, /Hinglish/);
  assert.equal(hinglish.links[0].line, DEFAULT_LINES.website.hinglish[0]);
  assert.equal(hinglish.links[1].line, "Menu dekhna easy hai");

  const llm3 = fakeLlm(jsonReply(GOOD3));
  const { finder: f3 } = makeFinder({ llm: llm3, routes: routesFor(GOOD3) });
  await f3.find({ ...CAFE, language: "fr" }); // unknown → English
  assert.match(llm3.calls[0].messages[0].content, /simple English/);
});

test("an optional reply checker can veto a line (it is replaced by a fixed one)", async () => {
  const seen = [];
  const checker = {
    checkText: async (text, ctx) => {
      seen.push(ctx);
      return /Bold/.test(text) ? { ok: false, problems: ["judge"], by: "judge" } : { ok: true, problems: [], by: "rules" };
    },
  };
  const { finder } = makeFinder({ llm: fakeLlm(jsonReply(GOOD3)), routes: routesFor(GOOD3), checker });
  const result = await finder.find(CAFE);
  assert.equal(result.links[1].line, DEFAULT_LINES.website.en[1]);
  assert.equal(result.links[0].line, GOOD3[0].line);
  assert.equal(seen[0].kind, "inspiration");
  assert.equal(seen[0].language, "en");
});

test("never throws and stays inside the global deadline", async () => {
  const fallback = [
    { url: "https://fb-one.com/", title: "FB One", line: "One" },
    { url: "https://fb-two.com/", title: "FB Two", line: "Two" },
    { url: "https://fb-three.com/", title: "FB Three", line: "Three" },
  ];
  // LLM throws → fallback.
  const throwing = { complete: async () => { throw new Error("boom"); } };
  const { finder: f1 } = makeFinder({ llm: throwing, routes: routesFor(fallback), settings: fakeSettings({ fallback: { website: fallback } }) });
  assert.equal((await f1.find(CAFE)).source, "fallback");

  // Settings store and fetch both broken, odd input → none, no throw.
  const brokenSettings = { get: async () => { throw new Error("db down"); } };
  const brokenFetch = () => { throw new Error("no network"); };
  const { finder: f2 } = makeFinder({ llm: fakeLlm(jsonReply(GOOD3)), settings: brokenSettings, fetchImpl: brokenFetch });
  assert.deepEqual(await f2.find(CAFE), { links: [], source: "none" });
  assert.deepEqual(await f2.find(null), { links: [], source: "none" });
  assert.deepEqual(await f2.find(), { links: [], source: "none" });
  assert.equal(await f2.checkUrl(GOOD3[0].url), false);
  assert.equal(f2.prefetch(null), undefined);

  // No LLM at all → fallback.
  const { finder: f3 } = makeFinder({ llm: null, routes: routesFor(fallback), settings: fakeSettings({ fallback: { website: fallback } }) });
  assert.equal((await f3.find(CAFE)).source, "fallback");

  // LLM that never answers (ignores its timeout) → the search is cut off; fallback in time.
  const never = { complete: () => new Promise(() => {}) };
  const { finder: f4 } = makeFinder({ llm: never, routes: routesFor(fallback), settings: fakeSettings({ fallback: { website: fallback } }), timeouts: { checkMs: 100, searchMs: 300, totalMs: 1200 } });
  let started = Date.now();
  const r4 = await f4.find(CAFE);
  assert.equal(r4.source, "fallback");
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);

  // Settings that hang past the global deadline → the hard deadline answers.
  const hangingSettings = { get: () => new Promise(() => {}) };
  const { finder: f5 } = makeFinder({ llm: never, settings: hangingSettings, timeouts: { checkMs: 100, searchMs: 300, totalMs: 300, settingsMs: 5000 } });
  started = Date.now();
  assert.deepEqual(await f5.find(CAFE), { links: [], source: "none" });
  assert.ok(Date.now() - started < 800, `took ${Date.now() - started} ms`);
});

test("helpers: adult/gambling hosts and site keys", () => {
  for (const host of ["www.royal-casino.com", "bet365.com", "sattamatka.net", "hot.xxx", "free-porn-site.com", "my-bet.in"]) assert.ok(isAdultOrGamblingHost(host), host);
  for (const host of ["www.sussex-cafe.co.uk", "alphabet.com", "betterhomes.in", "www.brewpoint.in"]) assert.ok(!isAdultOrGamblingHost(host), host);
  assert.equal(siteKey("https://www.instagram.com/brew_point/"), "instagram.com/brew_point");
  assert.equal(siteKey("https://www.facebook.com/ads/library/?q=cafe"), "facebook.com/ads/library");
  assert.equal(siteKey("https://shop.brewpoint.co.in/x"), "brewpoint.co.in");
  assert.equal(siteKey("https://brew.myshopify.com/"), "brew.myshopify.com");
});
