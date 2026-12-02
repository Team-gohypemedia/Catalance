#!/usr/bin/env node
/**
 * Learn & Earn launch: bring a database's catalogue to the 20 Catalance service courses, without touching user data.
 *
 *   node scripts/sync-service-courses.mjs        # DRY RUN (default): prints what would change, writes nothing
 *   node scripts/sync-service-courses.mjs --yes  # apply
 *
 * Source of truth: the web demo seeds (web/src/mocks/data/{catalog,learning,assessment,services}.js, course content in
 * web/src/mocks/data/service-courses/*.js), bundled with esbuild exactly like scripts/export-demo-seed.mjs.
 * Runs scripts/check-schema.mjs first (refuses to run if the Prisma schema is not isolated to "campus").
 *
 * What it does (idempotent: a second run reports nothing to change):
 * - Categories / skills used by the 20 courses: upserted by slug; those 20 skills PUBLISHED with clientServices naming the
 *   Catalance service key. Other PUBLISHED skills that end up with no listed course are set to DRAFT (as in the demo).
 * - Tracks: missing ones created by slug (existing tracks keep their copy); coursesCount recomputed from listed courses.
 * - Courses (matched by slug): content, serviceKey, priceINR 1999, isFree/payLater false, status ENROLMENT_OPEN, skill, track,
 *   duration. Ratings and student counts are never overwritten. Mentor is set only when that user exists and none is set.
 * - Modules / lessons: upserted by id. Lessons that exist in the DB but not in the seed are reported, never deleted
 *   (deleting would cascade students' completions).
 * - Rubrics / assessments: created when missing; updated only while no attempt uses them (results keep their rubric).
 * - Batches: the two dated intakes per course (b_<slug>_1, b_<slug>_2) are created when missing; existing batches (seats,
 *   dates, status edited by admins, paid seats) are left alone. Demo-only pilot batches (_0) are skipped.
 * - Every other course that isn't ARCHIVED is ARCHIVED (rows, enrolments, orders and history stay).
 * Never touches users, enrolments, orders, attempts, verifications or any table outside the catalogue.
 */
import "dotenv/config";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { PrismaClient, Prisma } from "@prisma/client";

const APPLY = process.argv.includes("--yes");
const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, "..");
const webSrc = path.resolve(apiRoot, "../web/src");
const dataDir = path.join(webSrc, "mocks/data");
const tmpDir = path.join(apiRoot, ".tmp");

/* ───────────── 0. schema guard (same check as npm run seed / prisma:push) ───────────── */
execFileSync(process.execPath, [path.join(here, "check-schema.mjs")], { stdio: "inherit" });

/* ───────────── 1. load the demo seeds (same bundling as export-demo-seed.mjs) ───────────── */
const EXTENSIONS = ["", ".js", ".jsx", ".mjs", ".ts", ".tsx", ".json", "/index.js", "/index.jsx", "/index.ts"];
const resolveFile = (base) => EXTENSIONS.map((ext) => base + ext).find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
const plugins = [
  {
    name: "campus-resolve",
    setup(b) {
      b.onResolve({ filter: /^@\// }, (args) => {
        const file = resolveFile(path.join(webSrc, args.path.slice(2)));
        return file ? { path: file } : { path: args.path, namespace: "campus-stub" };
      });
      b.onResolve({ filter: /^\.\.?\// }, (args) => (resolveFile(path.resolve(args.resolveDir, args.path)) ? undefined : { path: args.path, namespace: "campus-stub" }));
      b.onLoad({ filter: /.*/, namespace: "campus-stub" }, () => ({ contents: "module.exports = [];", loader: "js" }));
    },
  },
];

async function loadSeed(name) {
  const file = resolveFile(path.join(dataDir, name));
  if (!file) throw new Error(`seed module ${name} not found in ${dataDir}`);
  const bundleFile = path.join(tmpDir, `sync-${name}-${Date.now()}.mjs`);
  try {
    await build({
      entryPoints: [file],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node20",
      outfile: bundleFile,
      plugins,
      loader: { ".js": "jsx", ".jsx": "jsx" },
      define: { "import.meta.env": JSON.stringify({ MODE: "seed", DEV: false, PROD: true, VITE_CAMPUS_API_URL: "" }) },
      logLevel: "silent",
    });
    const mod = await import(pathToFileURL(bundleFile).href);
    return mod.default || {};
  } finally {
    fs.rmSync(bundleFile, { force: true });
  }
}

fs.mkdirSync(tmpDir, { recursive: true });
const [catalogSeed, learningSeed, assessmentSeed, servicesSeed] = await Promise.all(["catalog", "learning", "assessment", "services"].map(loadSeed));

const seedCourses = (learningSeed.courses || []).filter((c) => c.serviceKey);
if (seedCourses.length !== 20) throw new Error(`expected 20 service courses in the seed, found ${seedCourses.length}`);
const SERVICE_SLUGS = new Set(seedCourses.map((c) => c.slug));
const seedSkillById = new Map((catalogSeed.skills || []).map((s) => [s.id, s]));
const seedCategoryById = new Map((catalogSeed.categories || []).map((c) => [c.id, c]));
const seedTrackById = new Map((learningSeed.tracks || []).map((t) => [t.id, t]));
const seedAssessmentByCourse = new Map((assessmentSeed.assessments || []).map((a) => [a.courseId, a]));
const seedRubricById = new Map((assessmentSeed.rubrics || []).map((r) => [r.id, r]));
const seedBatches = (servicesSeed.batches || []).filter((b) => !b.id.endsWith("_0"));

/* ───────────── helpers ───────────── */
const prisma = new PrismaClient();
const MODELS = Object.fromEntries(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
for (const needed of ["CourseBatch"]) if (!MODELS[needed]) throw new Error(`Prisma client has no ${needed} model: run "npx prisma generate" with the current schema first`);
for (const needed of ["serviceKey"]) if (!MODELS.Course.fields.some((f) => f.name === needed)) throw new Error(`Course.${needed} missing in the Prisma client`);

/** Keep only writable scalar columns of `model` (drops relations, unknown keys, updatedAt). */
function pick(model, doc, { omit = [] } = {}) {
  const out = {};
  for (const f of MODELS[model].fields) {
    if ((f.kind !== "scalar" && f.kind !== "enum") || f.isUpdatedAt || omit.includes(f.name)) continue;
    if (doc[f.name] === undefined) continue;
    let v = doc[f.name];
    if (f.type === "DateTime" && v !== null) v = new Date(v);
    if (f.type === "Json" && v === null) continue;
    out[f.name] = v;
  }
  return out;
}

// jsonb does not keep key order, so objects are compared with sorted keys
const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" && !(v instanceof Date) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
const norm = (v) => (v instanceof Date ? v.toISOString() : v && typeof v === "object" ? JSON.stringify(canonical(v)) : v);
/** Fields of `desired` whose value differs from `existing`. */
const changed = (existing, desired) => Object.keys(desired).filter((k) => norm(existing?.[k] ?? null) !== norm(desired[k] ?? null));

const plan = { create: 0, update: 0, same: 0, notes: [] };
const log = (kind, what, detail = "") => {
  plan[kind === "create" ? "create" : kind === "update" ? "update" : "same"] += 1;
  if (kind !== "same") console.log(`  ${kind === "create" ? "+" : "~"} ${what}${detail ? `  (${detail})` : ""}`);
};

/** Create or update one row by a unique `where`; `createOnly` fields are used only when creating. */
async function sync(model, label, where, desired, { createOnly = {}, skipUpdate = false } = {}) {
  const delegate = prisma[model.charAt(0).toLowerCase() + model.slice(1)];
  const existing = await delegate.findUnique({ where });
  if (!existing) {
    log("create", `${model} ${label}`);
    if (APPLY) return delegate.create({ data: { ...createOnly, ...desired } });
    return { ...createOnly, ...desired };
  }
  const diff = skipUpdate ? [] : changed(existing, desired);
  if (!diff.length) {
    log("same", label);
    return existing;
  }
  log("update", `${model} ${label}`, diff.join(", "));
  if (!APPLY) return { ...existing, ...desired };
  const data = Object.fromEntries(diff.map((k) => [k, desired[k]]));
  return delegate.update({ where, data });
}

console.log(`\n${APPLY ? "APPLYING" : "DRY RUN (nothing is written; re-run with --yes to apply)"}: ${seedCourses.length} Catalance service courses\n`);

/* ───────────── 2. categories, skills, tracks ───────────── */
console.log("Catalogue:");
const liveCategoryId = new Map(); // seed id → live id
const liveSkillId = new Map();
const liveTrackId = new Map();
const neededSkills = [...new Set(seedCourses.map((c) => c.skillId))].map((id) => seedSkillById.get(id));
if (neededSkills.some((s) => !s)) throw new Error("a service course points at a skill missing from catalog.js");

for (const catId of new Set(neededSkills.map((s) => s.categoryId))) {
  const cat = seedCategoryById.get(catId);
  const row = await sync("Category", cat.slug, { slug: cat.slug }, { status: "PUBLISHED" }, { createOnly: pick("Category", cat, { omit: ["status", "createdAt"] }) });
  liveCategoryId.set(cat.id, row.id ?? cat.id);
}
for (const s of neededSkills) {
  const desired = { ...pick("Skill", s, { omit: ["id", "createdAt", "categoryId", "order"] }), categoryId: liveCategoryId.get(s.categoryId), status: "PUBLISHED" };
  const row = await sync("Skill", s.slug, { slug: s.slug }, desired, { createOnly: { id: s.id, order: s.order } });
  liveSkillId.set(s.id, row.id ?? s.id);
}
for (const trackId of new Set(seedCourses.map((c) => c.trackId))) {
  const t = seedTrackById.get(trackId);
  const createOnly = pick("Track", { ...t, careers: (t.careers || []).map((x) => (Array.isArray(x) ? { title: x[0], avgPayINR: x[1] } : x)) }, { omit: ["coursesCount", "studentsCount", "createdAt"] });
  const row = await sync("Track", t.slug, { slug: t.slug }, {}, { createOnly, skipUpdate: true });
  liveTrackId.set(t.id, row.id ?? t.id);
}

/* ───────────── 3. courses, modules, lessons ───────────── */
console.log("\nCourses:");
const liveCourseId = new Map(); // seed course id → live id
const mentorExists = new Set((await prisma.user.findMany({ where: { id: { in: [...new Set(seedCourses.map((c) => c.mentorId))] } }, select: { id: true } })).map((u) => u.id));

for (const c of seedCourses) {
  const lessonsFlat = c.modules.flatMap((m) => m.lessons);
  const desired = {
    ...pick("Course", c, {
      omit: ["id", "createdAt", "rating", "ratingsCount", "studentsCount", "mentorId", "enrolmentOpensAt", "enrolmentClosesAt", "capacity", "trackId", "skillId"],
    }),
    trackId: liveTrackId.get(c.trackId),
    skillId: liveSkillId.get(c.skillId),
    serviceKey: c.serviceKey,
    priceINR: 1999,
    isFree: false,
    payLater: false,
    status: "ENROLMENT_OPEN",
    lessonsCount: lessonsFlat.length,
    durationMinutes: lessonsFlat.reduce((s, l) => s + (l.durationMinutes || 0), 0),
  };
  const existing = await prisma.course.findUnique({ where: { slug: c.slug }, select: { id: true, mentorId: true } });
  if (!existing?.mentorId && mentorExists.has(c.mentorId)) desired.mentorId = c.mentorId;
  const createOnly = { id: c.id, rating: 0, ratingsCount: 0, studentsCount: 0, enrolmentOpensAt: new Date() };
  const row = await sync("Course", c.slug, { slug: c.slug }, desired, { createOnly });
  const courseId = row.id ?? c.id;
  liveCourseId.set(c.id, courseId);

  const seedLessonIds = new Set();
  for (const [mi, m] of c.modules.entries()) {
    const moduleId = courseId === c.id ? m.id : `${courseId}_m${mi + 1}`;
    await sync("CourseModule", moduleId, { id: moduleId }, { courseId, title: m.title, order: m.order ?? mi + 1 }, { createOnly: { id: moduleId } });
    for (const [li, l] of m.lessons.entries()) {
      seedLessonIds.add(l.id);
      const lesson = { ...pick("Lesson", l, { omit: ["id", "createdAt", "courseId", "moduleId", "quiz", "assignment"] }), courseId, moduleId, order: l.order ?? li + 1 };
      lesson.quiz = l.quiz ?? Prisma.DbNull;
      lesson.assignment = l.assignment ?? Prisma.DbNull;
      // compare Json nulls as null
      const cmp = { ...lesson, quiz: l.quiz ?? null, assignment: l.assignment ?? null };
      const ex = await prisma.lesson.findUnique({ where: { id: l.id } });
      if (!ex) {
        log("create", `Lesson ${l.id}`);
        if (APPLY) await prisma.lesson.create({ data: { id: l.id, ...lesson } });
      } else {
        const diff = changed(ex, cmp);
        if (!diff.length) log("same", l.id);
        else {
          log("update", `Lesson ${l.id}`, diff.join(", "));
          if (APPLY) await prisma.lesson.update({ where: { id: l.id }, data: Object.fromEntries(diff.map((k) => [k, lesson[k]])) });
        }
      }
    }
  }
  if (existing) {
    const extra = await prisma.lesson.findMany({ where: { courseId, id: { notIn: [...seedLessonIds] } }, select: { id: true, title: true } });
    if (extra.length) plan.notes.push(`${c.slug}: ${extra.length} lesson(s) in the DB are not in the seed and were kept: ${extra.map((x) => x.id).join(", ")}`);
  }
}

/* ───────────── 4. rubrics and assessments ───────────── */
console.log("\nAssessments:");
for (const c of seedCourses) {
  const a = seedAssessmentByCourse.get(c.id);
  const r = a && seedRubricById.get(a.rubricId);
  if (!a || !r) {
    plan.notes.push(`${c.slug}: no assessment/rubric in the seed`);
    continue;
  }
  const courseId = liveCourseId.get(c.id);
  // rubric: (key, version) is unique; update criteria only while no attempt was scored with it
  const exRubric = await prisma.rubric.findUnique({ where: { key_version: { key: r.key, version: r.version } }, include: { _count: { select: { attempts: true } } } });
  let rubricId = exRubric?.id ?? r.id;
  if (!exRubric) {
    log("create", `Rubric ${r.key} v${r.version}`);
    if (APPLY) rubricId = (await prisma.rubric.create({ data: pick("Rubric", r) })).id;
  } else {
    const newer = await prisma.rubric.findFirst({ where: { key: r.key, version: { gt: r.version } }, orderBy: { version: "desc" } });
    if (newer) rubricId = newer.id; // an admin versioned it: keep their latest
    const diff = newer || exRubric._count.attempts ? [] : changed(exRubric, { name: r.name, criteria: r.criteria });
    if (!diff.length) log("same", r.key);
    else {
      log("update", `Rubric ${r.key} v${r.version}`, diff.join(", "));
      if (APPLY) await prisma.rubric.update({ where: { id: exRubric.id }, data: { name: r.name, criteria: r.criteria } });
    }
  }
  const exAssessment = await prisma.assessment.findUnique({ where: { courseId }, include: { _count: { select: { attempts: true } } } });
  const desired = { ...pick("Assessment", a, { omit: ["id", "courseId", "rubricId", "createdAt"] }), rubricId };
  if (!exAssessment) {
    log("create", `Assessment ${a.id}`);
    if (APPLY) await prisma.assessment.create({ data: { id: a.id, courseId, ...desired } });
  } else if (exAssessment._count.attempts) {
    log("same", a.id);
    plan.notes.push(`${c.slug}: assessment has attempts, left as is`);
  } else {
    const diff = changed(exAssessment, desired);
    if (!diff.length) log("same", a.id);
    else {
      log("update", `Assessment ${a.id}`, diff.join(", "));
      if (APPLY) await prisma.assessment.update({ where: { id: exAssessment.id }, data: Object.fromEntries(diff.map((k) => [k, desired[k]])) });
    }
  }
}

/* ───────────── 5. batches (create only) ───────────── */
console.log("\nBatches:");
for (const b of seedBatches) {
  const courseId = liveCourseId.get(b.courseId);
  if (!courseId) continue;
  const data = { ...pick("CourseBatch", b, { omit: ["createdAt"] }), courseId };
  await sync("CourseBatch", `${b.id} "${b.name}" ${String(b.startDate).slice(0, 10)}`, { id: b.id }, {}, { createOnly: data, skipUpdate: true });
}

/* ───────────── 6. archive other courses, unpublish orphan skills, track counts ───────────── */
console.log("\nArchive:");
const others = await prisma.course.findMany({ where: { slug: { notIn: [...SERVICE_SLUGS] }, NOT: { status: "ARCHIVED" } }, select: { id: true, slug: true, status: true } });
for (const o of others) log("update", `Course ${o.slug}`, `status ${o.status} → ARCHIVED`);
if (APPLY && others.length) await prisma.course.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { status: "ARCHIVED" } });

// after the sync every listed course is a service course, so a published skill outside the 20 has no listed course left
const keepSkillIds = new Set(liveSkillId.values());
const listed = { status: { notIn: ["DRAFT", "ARCHIVED"] } };
const orphan = (await prisma.skill.findMany({ where: { status: "PUBLISHED" }, select: { id: true, slug: true } })).filter((s) => !keepSkillIds.has(s.id));
for (const s of orphan) log("update", `Skill ${s.slug}`, "PUBLISHED → DRAFT (no listed course)");
if (APPLY && orphan.length) await prisma.skill.updateMany({ where: { id: { in: orphan.map((s) => s.id) } }, data: { status: "DRAFT" } });

if (APPLY) {
  for (const t of await prisma.track.findMany({ select: { id: true, coursesCount: true } })) {
    const count = await prisma.course.count({ where: { trackId: t.id, ...listed } });
    if (count !== t.coursesCount) await prisma.track.update({ where: { id: t.id }, data: { coursesCount: count } });
  }
} else console.log("  (track coursesCount is recomputed from listed courses when applied)");

console.log(`\n${APPLY ? "Applied" : "Would apply"}: ${plan.create} create, ${plan.update} update, ${plan.same} unchanged.`);
for (const n of plan.notes) console.log(`  note: ${n}`);
if (!APPLY) console.log('\nDry run only. Re-run with "--yes" to apply.');
await prisma.$disconnect();
