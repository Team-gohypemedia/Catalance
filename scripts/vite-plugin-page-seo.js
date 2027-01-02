// round 8 (W2): after the build, write dist/<route>/index.html with that page's title and description, so
// the first HTML is right with nginx "try_files $uri $uri/ /index.html". Never fails the build.
// Optional: PAGE_SEO_URL=https://<site>/api/page-seo uses the admin's saved values.
import fs from "node:fs/promises";
import path from "node:path";
import { htmlForPage, normalizeOverrides, prerenderPages } from "../src/shared/lib/page-seo.js";

const exists = (file) => fs.access(file).then(() => true, () => false);

const readOverrides = async (url) => {
  if (!url) return {};
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`status ${response.status}`);
    return normalizeOverrides((await response.json())?.data);
  } catch (error) {
    console.warn(`[page-seo] saved titles not read, using the defaults: ${error?.message || error}`);
    return {};
  }
};

export const writePageSeoFiles = async (outDir, { url = "" } = {}) => {
  const index = await fs.readFile(path.join(outDir, "index.html"), "utf8");
  const pages = prerenderPages(await readOverrides(url));
  const own = new Set(pages.map((item) => item.path));
  let written = 0;

  for (const item of pages) {
    if (item.path === "/") continue;
    const parts = item.path.split("/").filter(Boolean);
    const dir = path.join(outDir, ...parts);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "index.html"), htmlForPage(index, item), "utf8");
    written += 1;
    // A folder without index.html gives 403 with "$uri/", so parent folders get the app's own page.
    for (let depth = 1; depth < parts.length; depth += 1) {
      if (own.has(`/${parts.slice(0, depth).join("/")}`)) continue;
      const file = path.join(outDir, ...parts.slice(0, depth), "index.html");
      if (!(await exists(file))) await fs.writeFile(file, index, "utf8");
    }
  }

  const home = pages.find((item) => item.path === "/");
  await fs.writeFile(path.join(outDir, "index.html"), htmlForPage(index, home), "utf8");
  return written;
};

export default function pageSeoPlugin() {
  let outDir = "dist";
  let failed = false;
  return {
    name: "catalance-page-seo",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    buildEnd(error) {
      failed = Boolean(error);
    },
    async closeBundle() {
      if (failed) return;
      try {
        const written = await writePageSeoFiles(outDir, { url: process.env.PAGE_SEO_URL });
        console.log(`[page-seo] wrote ${written} page files`);
      } catch (error) {
        console.warn(`[page-seo] page files not written: ${error?.message || error}`);
      }
    },
  };
}
