// "Profile complete before approval" (round 4, C1): ONE check used by both approve paths
// (Admin → Freelancer onboarding "Approve" and Admin → Approvals "Approve account").
// Default rule: a bio, at least 3 work samples and at least 1 skill. The numbers are an admin setting
// (Admin → Expert rules → "Profile needed before approval": Save, History, Restore; key
// "expert_profile_rules" in whatsapp_bot_settings). Applies to NEW approvals only: nobody already
// approved is touched.
//
//   checkExpertProfile(profileInput, rules?)         → { complete, missing: [{ key, label, have, need }], counts }
//   loadExpertProfileInput(db, userId)               → the input checkExpertProfile reads (null when no user)
//   checkExpertProfileById(db, userId, { rules? })   → check result (+ found: false when no user)
//   profileRulesSetting                              → the versioned setting (read/get/save/history/restore)
//   describeMissing(result)                          → "Missing: a bio, 2 more work samples"

import { createVersionedSetting } from "./versioned-setting.js";
import { buildFreelancerProfileDetailsObject } from "../users/freelancer-profile-details.mapper.js";

export const PROFILE_RULES_KEY = "expert_profile_rules";
export const DEFAULT_PROFILE_RULES = Object.freeze({ enabled: true, requireBio: true, minBioChars: 1, minWorkSamples: 3, minSkills: 1 });

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const asObject = (value) => (isPlainObject(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value.trim() : "");
const intIn = (value, min, max) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

export const normalizeProfileRules = (input) => {
  const raw = asObject(input);
  const errors = [];
  const pick = (key, min, max) => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === "") return DEFAULT_PROFILE_RULES[key];
    const n = intIn(raw[key], min, max);
    if (n === null) errors.push({ path: key, message: `Use a whole number from ${min} to ${max}` });
    return n ?? DEFAULT_PROFILE_RULES[key];
  };
  const value = {
    enabled: raw.enabled === undefined ? true : raw.enabled !== false,
    requireBio: raw.requireBio === undefined ? true : raw.requireBio !== false,
    minBioChars: pick("minBioChars", 1, 2000),
    minWorkSamples: pick("minWorkSamples", 0, 20),
    minSkills: pick("minSkills", 0, 50),
  };
  return errors.length ? { ok: false, errors } : { ok: true, value };
};

export const profileRulesSetting = createVersionedSetting({
  key: PROFILE_RULES_KEY,
  defaults: DEFAULT_PROFILE_RULES,
  normalize: normalizeProfileRules,
});

const sampleKey = (entry) => {
  if (!isPlainObject(entry)) return text(entry).toLowerCase() || null;
  const link = text(entry.link || entry.projectLink || entry.url || entry.fileUrl || entry.file || "");
  const title = text(entry.title || entry.name || "");
  return (link || title).toLowerCase() || null;
};

/** Work samples: portfolio rows (FreelancerProject) plus case studies / projects saved in the service details. */
export const countWorkSamples = ({ profileDetails = {}, freelancerProjects = [] } = {}) => {
  const keys = new Set();
  let unnamed = 0;
  const add = (entry) => {
    const key = sampleKey(entry);
    if (key) keys.add(key);
    else if (isPlainObject(entry) && Object.keys(entry).length) unnamed += 1;
  };
  asArray(freelancerProjects).forEach(add);
  for (const detail of Object.values(asObject(asObject(profileDetails).serviceDetails))) {
    if (!isPlainObject(detail)) continue;
    asArray(detail.caseStudies).forEach(add);
    if (isPlainObject(detail.caseStudy)) add(detail.caseStudy);
    asArray(detail.projects).forEach(add);
    asArray(detail.portfolio).forEach(add);
  }
  asArray(asObject(profileDetails).portfolioProjects).forEach(add);
  asArray(asObject(profileDetails).portfolio).forEach(add);
  return keys.size + unnamed;
};

/** Skills: profile skills, each service's skills / tools, skill rows and the portfolio's technologies. */
export const countSkills = ({ profileDetails = {}, freelancerProjects = [], skillRows = 0 } = {}) => {
  const skills = new Set();
  const add = (value) => {
    const name = isPlainObject(value) ? text(value.name || value.label || value.value) : text(value);
    if (name) skills.add(name.toLowerCase());
  };
  const details = asObject(profileDetails);
  asArray(details.skills).forEach(add);
  for (const detail of Object.values(asObject(details.serviceDetails))) {
    if (!isPlainObject(detail)) continue;
    asArray(detail.skillsAndTechnologies).forEach(add);
    asArray(detail.skills).forEach(add);
    asArray(detail.tools).forEach(add);
    asArray(detail.technologies).forEach(add);
  }
  asArray(freelancerProjects).forEach((row) => {
    asArray(row?.activeTechnologies).forEach(add);
    asArray(row?.serviceSpecializations).forEach(add);
  });
  return skills.size + (Number(skillRows) > 0 ? Number(skillRows) : 0);
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The check itself (pure). `input` = { profileDetails, freelancerProfile, freelancerProjects, skillRows }. */
export const checkExpertProfile = (input = {}, rules = DEFAULT_PROFILE_RULES) => {
  const r = { ...DEFAULT_PROFILE_RULES, ...asObject(rules) };
  const profileDetails = asObject(input.profileDetails);
  const profile = asObject(input.freelancerProfile);
  const bio = text(profileDetails.professionalBio) || text(profile.professionalBio);
  const counts = {
    bioChars: bio.length,
    workSamples: countWorkSamples({ profileDetails, freelancerProjects: input.freelancerProjects }),
    skills: countSkills({ profileDetails, freelancerProjects: input.freelancerProjects, skillRows: input.skillRows }),
  };
  const missing = [];
  if (r.enabled !== false) {
    if (r.requireBio !== false && counts.bioChars < Math.max(1, Number(r.minBioChars) || 1)) {
      missing.push({ key: "bio", label: Number(r.minBioChars) > 1 ? `A bio of at least ${r.minBioChars} characters` : "A bio", have: counts.bioChars, need: Math.max(1, Number(r.minBioChars) || 1) });
    }
    if (counts.workSamples < (Number(r.minWorkSamples) || 0)) {
      missing.push({ key: "work_samples", label: `At least ${plural(Number(r.minWorkSamples), "work sample", "work samples")}`, have: counts.workSamples, need: Number(r.minWorkSamples) });
    }
    if (counts.skills < (Number(r.minSkills) || 0)) {
      missing.push({ key: "skills", label: `At least ${plural(Number(r.minSkills), "skill", "skills")}`, have: counts.skills, need: Number(r.minSkills) });
    }
  }
  return { complete: missing.length === 0, missing, counts, rules: r };
};

/** "Missing: a bio (0 now), at least 3 work samples (1 now)". */
export const describeMissing = (result) => {
  const missing = asArray(result?.missing);
  if (!missing.length) return "";
  return `The profile is not complete. Missing: ${missing.map((m) => `${m.label.charAt(0).toLowerCase()}${m.label.slice(1)} (${m.have} now)`).join(", ")}.`;
};

/** What checkExpertProfile reads, from the database (null when the user does not exist). */
export const loadExpertProfileInput = async (db, userId) => {
  if (!userId || typeof db?.user?.findUnique !== "function") return null;
  const user = await db.user.findUnique({
    where: { id: String(userId) },
    select: {
      id: true,
      freelancerProfile: { select: { professionalBio: true, profileRole: true, services: true, serviceDetails: true } },
      freelancerProjects: { select: { id: true, title: true, link: true, fileUrl: true, activeTechnologies: true, serviceSpecializations: true } },
      _count: { select: { freelancerSkills: true } },
    },
  });
  if (!user) return null;
  const freelancerProfile = asObject(user.freelancerProfile);
  return {
    freelancerProfile,
    profileDetails: buildFreelancerProfileDetailsObject(freelancerProfile),
    freelancerProjects: asArray(user.freelancerProjects),
    skillRows: Number(user._count?.freelancerSkills) || 0,
  };
};

export const checkExpertProfileById = async (db, userId, { rules = null } = {}) => {
  const input = await loadExpertProfileInput(db, userId);
  const activeRules = rules || (await profileRulesSetting.get(db));
  if (!input) return { found: false, complete: false, missing: [], counts: {}, rules: activeRules };
  return { found: true, ...checkExpertProfile(input, activeRules) };
};
