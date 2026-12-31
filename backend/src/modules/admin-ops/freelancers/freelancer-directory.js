// Admin → Freelancers (round 6, R3): the list is filtered, sorted, paged and counted on the server.
//
// Why it was slow (20-30 s): the page asked GET /admin/users?role=FREELANCER&limit=1000 for every freelancer with
// every profile JSON (serviceDetails with the onboarding drafts and media, resume, work history, accepted
// proposals with their projects), then worked out the completion numbers, filters, sort and analytics in the
// browser, and loaded it all again on every search.
//
// Now GET /api/admin/freelancers/directory answers one page with only the shown fields, plus the counts:
//   1. one query: the light columns of every freelancer (no JSON, no photos);
//   2. one query, only for freelancers whose user or profile changed since the last load: the fields the
//      completion numbers need. The numbers are kept per user (in memory), keyed by both updatedAt stamps;
//   3. one groupBy: accepted proposals on projects that are not deleted, per freelancer (active projects);
//   4. one query: the photos of the rows on the page.
// The number of queries never depends on the number of freelancers. Same columns, filters, actions and numbers
// as before (the completion rules below are the page's own, moved here unchanged).

// ---- the page's completion rules (src/components/features/admin/AdminUsers.jsx before round 6) ------------

const profileDetailsOf = (user) => {
  const fp = user?.freelancerProfile || {};
  if (typeof user?.profileDetails === "string") {
    try {
      return JSON.parse(user.profileDetails) || {};
    } catch {
      return {};
    }
  }
  if (user?.profileDetails && typeof user.profileDetails === "object") return user.profileDetails;
  if (fp?.serviceDetails?.__profileDetails) return fp.serviceDetails.__profileDetails;
  return {};
};

export const computeOverallCompletion = (user) => {
  if (!user) {
    return { percentage: 0, missingItems: ["Profile photo", "Professional bio", "Services & Skills", "Resume / CV"], isComplete: false };
  }
  const fp = user.freelancerProfile || {};
  const pd = profileDetailsOf(user);
  const draft = pd.onboardingDraft || {};
  const missingItems = [];
  let filledCount = 0;
  const totalWeight = 8;

  const photo = user.avatar || fp.profilePhoto || draft.basicProfilePhoto;
  if (photo) filledCount++;
  else missingItems.push("Profile photo");

  const bio = user.bio || fp.professionalBio || fp.bio || pd.bio || draft.basicProfileBio;
  if (bio && String(bio).trim().length > 10) filledCount++;
  else missingItems.push("Professional bio");

  const services = user.services || pd.services || fp.services || draft.selectedServices || [];
  if (Array.isArray(services) && services.length > 0) filledCount++;
  else missingItems.push("Services & Skills");

  const role = fp.profileRole || fp.serviceTitle || user.roleTitle;
  const experience = fp.experienceYears || user.experienceYears;
  if (role || experience) filledCount++;
  else missingItems.push("Experience & Title");

  const caseStudies = [
    ...(Array.isArray(fp?.portfolio) ? fp.portfolio : []),
    ...(Array.isArray(pd?.portfolioProjects) ? pd.portfolioProjects : []),
    ...(Array.isArray(fp?.portfolioProjects) ? fp.portfolioProjects : []),
  ];
  if (caseStudies.length > 0) filledCount++;
  else missingItems.push("Portfolio / Case Studies");

  const resume = fp.resume || pd.resumeUrl || pd.resume || draft.basicProfileResume;
  if (resume) filledCount++;
  else missingItems.push("Resume / CV");

  const accept = draft.acceptInProgressProjectsValue ?? fp?.acceptInProgressProjects ?? pd?.acceptInProgressProjects;
  if (accept !== undefined && accept !== null) filledCount++;
  else missingItems.push("Work availability");

  const country = user.country || fp.country || pd.country;
  const phone = user.phone || user.phoneNumber || user.contactNumber;
  if (country || phone) filledCount++;
  else missingItems.push("Location & Contact info");

  const percentage = Math.round((filledCount / totalWeight) * 100);
  return { percentage: Math.min(percentage, 100), missingItems, isComplete: percentage >= 100, filledCount, totalWeight };
};

export const computeOnboardingStats = (user) => {
  if (!user) return { percentage: 0, stepTitle: "Welcome & Intro", stepId: "welcome", isComplete: false };
  const fp = user.freelancerProfile || {};
  const pd = profileDetailsOf(user);
  const draft = pd.onboardingDraft || {};
  const progressObj = pd.onboardingProgress || fp?.serviceDetails?.__profileDetails?.onboardingProgress || fp?.serviceDetails?.onboardingProgress || {};

  const isComplete = Boolean(user.onboardingComplete || progressObj?.isCompleted);
  if (isComplete) return { percentage: 100, stepTitle: "Completed", stepId: "completed", isComplete: true };

  const workPref = draft.selectedWorkPreference || pd.workPreference || fp.workPreference || user.workPreference;
  const photo = user.avatar || fp.profilePhoto || draft.basicProfilePhoto;
  const fullName = user.fullName;
  const username = user.username || fp.username || draft.basicProfileUsername;
  const bio = user.bio || fp.bio || pd.bio || draft.basicProfileBio;
  const country = user.country || pd.country || draft.basicProfileCountry;
  const stateVal = user.location || pd.state || draft.basicProfileState;
  const languages = pd.languages || draft.basicProfileLanguages || [];
  const resume = pd.resumeUrl || pd.resume || draft.basicProfileResume;
  const services = user.services || pd.services || fp.services || draft.selectedServices || [];

  const serviceDraftsByKey = draft.serviceDraftsByKey || pd?.serviceDetails || fp?.serviceDetails || {};
  const serviceEntries = Object.entries(serviceDraftsByKey)
    .filter(([k]) => k !== "__profileDetails" && k !== "onboardingProgress")
    .map(([k, v]) => ({ key: k, ...(typeof v === "object" ? v : {}) }));

  const allCaseStudies = [
    ...serviceEntries.flatMap((s) => s?.caseStudies || (s?.caseStudy ? [s.caseStudy] : [])),
    ...(Array.isArray(fp?.portfolio) ? fp.portfolio : []),
    ...(Array.isArray(pd?.portfolioProjects) ? pd.portfolioProjects : []),
    ...(Array.isArray(fp?.portfolioProjects) ? fp.portfolioProjects : []),
    ...(Array.isArray(user?.portfolioProjects) ? user.portfolioProjects : []),
  ].filter((c) => c && typeof c === "object" && (c.title || c.name || c.description || c.projectLink || c.link));

  const acceptInProgress = draft.acceptInProgressProjectsValue ?? fp?.acceptInProgressProjects ?? pd?.acceptInProgressProjects ?? user?.acceptInProgressProjects;
  const deliveryPolicy = draft.deliveryPolicyAccepted ?? pd?.deliveryPolicyAccepted;
  const commPolicy = draft.communicationPolicyAccepted ?? pd?.communicationPolicyAccepted;

  let total = 0;
  let filled = 0;
  total += 1;
  filled += 1;
  total += 1;
  if (workPref) filled += 1;

  const basicFields = [photo, fullName, username, bio, country, stateVal, Array.isArray(languages) && languages.length > 0, resume];
  total += 8;
  filled += basicFields.filter(Boolean).length;

  total += 1;
  if (Array.isArray(services) && services.length > 0) filled += 1;

  if (serviceEntries.length > 0) {
    serviceEntries.forEach((srv) => {
      total += 7;
      if (srv.title || srv.serviceTitle || srv.key) filled += 1;
      if ((srv.subcategories?.length || srv.skills?.length || 0) > 0) filled += 1;
      if ((srv.serviceTools?.length || srv.tools?.length || 0) > 0) filled += 1;
      if (srv.description || srv.serviceDescription) filled += 1;
      if (srv.experience || srv.serviceExperience) filled += 1;
      if (srv.startingPrice || srv.price) filled += 1;
      if (srv.serviceMedia?.length || srv.visuals?.length || srv.images?.length || srv.media?.length) filled += 1;
    });
  } else {
    total += 7;
    if (fp?.serviceTitle || user?.serviceTitle) filled += 1;
    if (Array.isArray(fp?.skills) && fp.skills.length > 0) filled += 1;
    if (fp?.serviceDescription) filled += 1;
    if (fp?.experienceLevel || user?.experienceYears) filled += 1;
    if (fp?.startingPrice || user?.startingPrice) filled += 1;
  }

  if (allCaseStudies.length > 0) {
    allCaseStudies.forEach((cs) => {
      total += 9;
      if (cs.title || cs.caseStudyTitle || cs.name) filled += 1;
      if (cs.description || cs.overview) filled += 1;
      if (cs.niche || cs.category) filled += 1;
      if (cs.projectLink || cs.link || cs.url) filled += 1;
      if (cs.role || cs.yourRole) filled += 1;
      if (cs.timeline || cs.projectTimeline || cs.duration) filled += 1;
      if (cs.budget || cs.price || cs.projectBudget) filled += 1;
      if (cs.projectFile || cs.file || cs.documentUrl) filled += 1;
      if (cs.bannerImage || cs.image || cs.coverImage || cs.media?.length) filled += 1;
    });
  } else {
    total += 9;
  }

  total += 1;
  if (typeof acceptInProgress === "boolean" || Boolean(acceptInProgress)) filled += 1;
  total += 2;
  if (deliveryPolicy) filled += 1;
  if (commPolicy) filled += 1;

  const grandPercentage = Math.round((filled / Math.max(total, 1)) * 100);
  const percentage = Math.max(grandPercentage, Number(progressObj.progressPercentage) || 0);

  const STEP_TITLES = [
    { id: "welcome", title: "Welcome & Intro", hasFields: true },
    { id: "workPreference", title: "Work Preference", hasFields: Boolean(workPref) },
    { id: "basicProfile", title: "Basic Profile", hasFields: basicFields.some(Boolean) },
    { id: "services", title: "Services Selection", hasFields: Array.isArray(services) && services.length > 0 },
    { id: "quickInfo", title: "Service Setup & Quick Info", hasFields: serviceEntries.some((s) => s.title || s.description) },
    { id: "caseStudy", title: "Case Study & Portfolio", hasFields: allCaseStudies.length > 0 },
    { id: "acceptInProgressProjects", title: "Work Availability", hasFields: typeof acceptInProgress === "boolean" || Boolean(acceptInProgress) },
    { id: "deliveryPolicy", title: "Policies & Terms", hasFields: Boolean(deliveryPolicy || commPolicy) },
  ];
  const lastActiveStepIndex = STEP_TITLES.findLastIndex((s) => s.hasFields);
  const serverStepIndex = STEP_TITLES.findIndex((s) => s.id === progressObj.currentStep);
  const activeIndex = Math.max(0, serverStepIndex, lastActiveStepIndex);
  const activeStep = STEP_TITLES[activeIndex] || STEP_TITLES[0];
  return { percentage: Math.min(percentage, 100), stepTitle: activeStep.title, stepId: activeStep.id, isComplete: percentage >= 100 };
};

export const computeAvailability = (user) => {
  const fp = user?.freelancerProfile || {};
  const pd = profileDetailsOf(user);
  const draft = pd.onboardingDraft || {};
  const openToWork = fp?.openToWork ?? user?.openToWork ?? true;
  const acceptInProgress = draft.acceptInProgressProjectsValue ?? fp?.acceptInProgressProjects ?? pd?.acceptInProgressProjects ?? user?.acceptInProgressProjects;
  if (openToWork === false) return "BUSY";
  if (acceptInProgress === true || acceptInProgress === "yes" || acceptInProgress === "true") return "ACCEPTING_PROJECTS";
  return "OPEN_TO_WORK";
};

export const displayStatusOf = (user) => {
  if (user?.status === "SUSPENDED") return "SUSPENDED";
  if (user?.status === "PENDING_APPROVAL" || (user?.role === "FREELANCER" && !user?.isVerified)) return "PENDING";
  return "ACTIVE";
};

const servicesOf = (user) => {
  const fp = user?.freelancerProfile || {};
  return Array.isArray(fp.services) ? fp.services : Array.isArray(user?.services) ? user.services : [];
};

/** The cached numbers of one freelancer (only these leave the heavy profile read). */
export const computeFreelancerFacts = (user) => ({
  overall: computeOverallCompletion(user),
  onboarding: computeOnboardingStats(user),
  availability: computeAvailability(user),
});

// ---- the list ---------------------------------------------------------------------------------------------

export const COMPLETION_TIERS = Object.freeze([
  { key: "100", min: 100, max: 100 },
  { key: "75-99", min: 75, max: 99 },
  { key: "50-74", min: 50, max: 74 },
  { key: "25-49", min: 25, max: 49 },
  { key: "0-24", min: 0, max: 24 },
]);
export const ONBOARDING_STEP_IDS = Object.freeze(["completed", "welcome", "workPreference", "basicProfile", "services", "quickInfo", "caseStudy", "acceptInProgressProjects", "deliveryPolicy"]);

const MAX_PAGE = 5000;
const pick = (value, allowed, fallback) => (allowed.includes(String(value)) ? String(value) : fallback);

export const parseDirectoryQuery = (query = {}) => {
  const rawLimit = String(query.limit ?? "").trim().toUpperCase();
  const limit = rawLimit === "ALL" ? "ALL" : Math.min(MAX_PAGE, Math.max(1, Number.parseInt(rawLimit, 10) || 12));
  return {
    tab: pick(query.tab, ["ALL_FREELANCERS", "ONBOARDING"], "ALL_FREELANCERS"),
    page: Math.max(1, Number.parseInt(query.page, 10) || 1),
    limit,
    search: String(query.search ?? "").trim().slice(0, 200),
    status: pick(query.status, ["ALL", "ACTIVE", "PENDING", "SUSPENDED"], "ALL"),
    profileStatus: pick(query.profileStatus, ["ALL", "COMPLETE", "INCOMPLETE"], "ALL"),
    working: pick(query.working, ["ALL", "WORKING", "NO_PROJECTS"], "ALL"),
    completion: pick(query.completion, ["ALL", ...COMPLETION_TIERS.map((tier) => tier.key)], "ALL"),
    step: pick(query.step, ["ALL", ...ONBOARDING_STEP_IDS], "ALL"),
    availability: pick(query.availability, ["ALL", "OPEN_TO_WORK", "ACCEPTING_PROJECTS", "BUSY"], "ALL"),
    service: String(query.service ?? "ALL").trim().slice(0, 200) || "ALL",
    sort: pick(query.sort, ["COMPLETION_DESC", "COMPLETION_ASC", "CREATED_DESC", "CREATED_ASC", "NAME_ASC"], "COMPLETION_DESC"),
  };
};

const matchesSearch = (row, q) => {
  const fp = row.freelancerProfile || {};
  const services = servicesOf(row).join(" ").toLowerCase();
  return (
    String(row.fullName || "").toLowerCase().includes(q) ||
    String(row.email || "").toLowerCase().includes(q) ||
    String(row.phone || row.phoneNumber || "").toLowerCase().includes(q) ||
    String(fp.username || "").toLowerCase().includes(q) ||
    services.includes(q)
  );
};

/** Counts over every freelancer (the cards, the funnel, the filter menus). */
export const buildDirectoryAnalytics = (rows) => {
  const stats = { total: rows.length, completed100: 0, incomplete: 0, workingOnProjects: 0, openToWork: 0 };
  const tiers = Object.fromEntries(COMPLETION_TIERS.map((tier) => [tier.key, 0]));
  const steps = Object.fromEntries(ONBOARDING_STEP_IDS.map((id) => [id, 0]));
  const availability = { OPEN_TO_WORK: 0, ACCEPTING_PROJECTS: 0, BUSY: 0 };
  const servicesMap = new Map();
  let percentageSum = 0;
  for (const row of rows) {
    const { overall, onboarding, availability: avail } = row.directory;
    if (overall.isComplete) stats.completed100++;
    else stats.incomplete++;
    if ((row.activeProjectsCount || 0) > 0) stats.workingOnProjects++;
    if (avail !== "BUSY") stats.openToWork++;

    const pct = onboarding.percentage;
    percentageSum += pct;
    if (pct === 100) tiers["100"]++;
    else if (pct >= 75) tiers["75-99"]++;
    else if (pct >= 50) tiers["50-74"]++;
    else if (pct >= 25) tiers["25-49"]++;
    else tiers["0-24"]++;
    const stepId = onboarding.isComplete ? "completed" : onboarding.stepId;
    steps[stepId] = (steps[stepId] || 0) + 1;
    availability[avail] = (availability[avail] || 0) + 1;
    for (const service of servicesOf(row)) {
      if (!service) continue;
      const key = String(service).trim();
      servicesMap.set(key, (servicesMap.get(key) || 0) + 1);
    }
  }
  const services = [...servicesMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  return {
    stats,
    analytics: { total: rows.length, avgCompletion: Math.round(percentageSum / Math.max(rows.length, 1)), tiers, steps, availability, services },
  };
};

/** Filter, sort and page the rows (each with .directory and .activeProjectsCount), as the page did. */
export const selectDirectoryPage = (rows, rawQuery = {}) => {
  const query = parseDirectoryQuery(rawQuery); // idempotent: a parsed query parses to itself
  const onAll = query.tab === "ALL_FREELANCERS";
  let result = rows;
  if (query.status !== "ALL") result = result.filter((row) => displayStatusOf(row) === query.status);
  if (query.search) {
    const q = query.search.toLowerCase();
    result = result.filter((row) => matchesSearch(row, q));
  }
  if (onAll && query.profileStatus !== "ALL") {
    result = result.filter((row) => (query.profileStatus === "COMPLETE" ? row.directory.overall.isComplete : !row.directory.overall.isComplete));
  }
  if (onAll && query.working !== "ALL") {
    result = result.filter((row) => (query.working === "WORKING" ? (row.activeProjectsCount || 0) > 0 : (row.activeProjectsCount || 0) === 0));
  }
  if (query.completion !== "ALL") {
    const tier = COMPLETION_TIERS.find((entry) => entry.key === query.completion);
    if (tier) result = result.filter((row) => row.directory.onboarding.percentage >= tier.min && row.directory.onboarding.percentage <= tier.max);
  }
  if (query.step !== "ALL") {
    result = result.filter((row) => (row.directory.onboarding.isComplete ? "completed" : row.directory.onboarding.stepId) === query.step);
  }
  if (query.availability !== "ALL") result = result.filter((row) => row.directory.availability === query.availability);
  if (query.service !== "ALL") {
    const wanted = query.service.toLowerCase();
    result = result.filter((row) => servicesOf(row).some((service) => String(service).trim().toLowerCase() === wanted));
  }

  const pctOf = (row) => (onAll ? row.directory.overall.percentage : row.directory.onboarding.percentage);
  const time = (row) => new Date(row.createdAt).getTime() || 0;
  const sorted = [...result].sort((a, b) => {
    if (query.sort === "COMPLETION_DESC") return pctOf(b) - pctOf(a);
    if (query.sort === "COMPLETION_ASC") return pctOf(a) - pctOf(b);
    if (query.sort === "CREATED_DESC") return time(b) - time(a);
    if (query.sort === "CREATED_ASC") return time(a) - time(b);
    if (query.sort === "NAME_ASC") return String(a.fullName || "").localeCompare(String(b.fullName || ""));
    return 0;
  });

  const total = sorted.length;
  const limit = query.limit === "ALL" ? Math.max(total, 1) : query.limit;
  const totalPages = Math.max(Math.ceil(total / limit), 1);
  const page = Math.min(query.page, totalPages);
  const start = (page - 1) * limit;
  return { rows: sorted.slice(start, start + limit), pagination: { page, limit, total, totalPages } };
};

// ---- reading the database ------------------------------------------------------------------------------------

const FREELANCER_WHERE = Object.freeze({ role: "FREELANCER", deletedAt: null });

// Light: what the list shows and searches on, and the stamps of the cache. No JSON, no photos.
const LIGHT_SELECT = Object.freeze({
  id: true,
  fullName: true,
  email: true,
  phone: true,
  phoneNumber: true,
  role: true,
  roles: true,
  status: true,
  isVerified: true,
  onboardingComplete: true,
  isTest: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  freelancerProfile: {
    select: { username: true, profileRole: true, services: true, openToWork: true, openToWorkOverride: true, isVerified: true, updatedAt: true },
  },
  managerProfile: { select: { updatedAt: true } },
});

// Heavy: exactly the fields the completion numbers read (the same fields the old endpoint sent to the page).
const FACTS_SELECT = Object.freeze({
  id: true,
  avatar: true,
  fullName: true,
  phone: true,
  phoneNumber: true,
  onboardingComplete: true,
  freelancerProfile: {
    select: {
      openToWork: true,
      profileRole: true,
      professionalBio: true,
      services: true,
      serviceDetails: true,
      profilePhoto: true,
      username: true,
      experienceYears: true,
      resume: true,
      acceptInProgressProjects: true,
    },
  },
  managerProfile: { select: { profileDetails: true } },
});

const stampOf = (row) =>
  [row.updatedAt, row.freelancerProfile?.updatedAt, row.managerProfile?.updatedAt]
    .map((value) => (value ? new Date(value).getTime() : 0))
    .join("|");

const FACTS_BATCH = 500;

export const createFreelancerDirectory = ({ getPrisma, logger = console } = {}) => {
  const factsCache = new Map(); // userId → { stamp, facts }

  const loadFacts = async (db, rows) => {
    const stale = rows.filter((row) => factsCache.get(row.id)?.stamp !== stampOf(row));
    for (let i = 0; i < stale.length; i += FACTS_BATCH) {
      const batch = stale.slice(i, i + FACTS_BATCH);
      const full = await db.user.findMany({ where: { id: { in: batch.map((row) => row.id) } }, select: FACTS_SELECT });
      const byId = new Map(full.map((user) => [user.id, user]));
      for (const row of batch) {
        const user = byId.get(row.id);
        if (!user) continue;
        const profileDetails =
          user.managerProfile?.profileDetails && typeof user.managerProfile.profileDetails === "object" ? user.managerProfile.profileDetails : undefined;
        factsCache.set(row.id, { stamp: stampOf(row), facts: computeFreelancerFacts({ ...user, profileDetails }) });
      }
    }
    // forget freelancers who left the list
    if (factsCache.size > rows.length) {
      const ids = new Set(rows.map((row) => row.id));
      for (const id of factsCache.keys()) if (!ids.has(id)) factsCache.delete(id);
    }
    return stale.length;
  };

  const activeProjectCounts = async (db) => {
    try {
      const groups = await db.proposal.groupBy({
        by: ["freelancerId"],
        where: { status: "ACCEPTED", project: { deletedAt: null } },
        _count: { _all: true },
      });
      return new Map(groups.map((group) => [group.freelancerId, Number(group._count?._all) || 0]));
    } catch (error) {
      logger?.warn?.("[admin freelancers] active project counts not read:", error?.message || error);
      return new Map();
    }
  };

  const list = async (rawQuery = {}) => {
    const db = await getPrisma();
    const query = parseDirectoryQuery(rawQuery);
    const light = await db.user.findMany({ where: FREELANCER_WHERE, select: LIGHT_SELECT, orderBy: { createdAt: "desc" } });
    const [recomputed, counts] = await Promise.all([loadFacts(db, light), activeProjectCounts(db)]);

    const rows = light.map((row) => ({
      ...row,
      activeProjectsCount: counts.get(row.id) || 0,
      directory: factsCache.get(row.id)?.facts || computeFreelancerFacts(row),
    }));
    const { stats, analytics } = buildDirectoryAnalytics(rows);
    const { rows: pageRows, pagination } = selectDirectoryPage(rows, query);

    const photos = pageRows.length
      ? await db.user.findMany({
          where: { id: { in: pageRows.map((row) => row.id) } },
          select: { id: true, avatar: true, freelancerProfile: { select: { profilePhoto: true } } },
        })
      : [];
    const photoById = new Map(photos.map((entry) => [entry.id, entry]));

    const users = pageRows.map((row) => {
      const photo = photoById.get(row.id);
      const fp = row.freelancerProfile || null;
      return {
        id: row.id,
        fullName: row.fullName,
        email: row.email,
        phone: row.phone,
        phoneNumber: row.phoneNumber,
        role: row.role,
        roles: row.roles,
        status: row.status,
        isVerified: row.isVerified,
        avatar: photo?.avatar || null,
        onboardingComplete: row.onboardingComplete,
        isTest: row.isTest,
        deletedAt: row.deletedAt,
        createdAt: row.createdAt,
        freelancerProfile: fp
          ? {
              username: fp.username,
              profileRole: fp.profileRole,
              services: fp.services,
              openToWork: fp.openToWork,
              openToWorkOverride: fp.openToWorkOverride,
              isVerified: fp.isVerified,
              profilePhoto: photo?.freelancerProfile?.profilePhoto || null,
            }
          : null,
        activeProjectsCount: row.activeProjectsCount,
        directory: row.directory,
      };
    });

    return { users, pagination, stats, analytics, recomputed };
  };

  return { list, clear: () => factsCache.clear(), _cache: factsCache };
};

let shared = null;
export const getFreelancerDirectory = () => {
  if (!shared) shared = createFreelancerDirectory({ getPrisma: async () => (await import("../../../lib/prisma.js")).prisma });
  return shared;
};
export const setFreelancerDirectoryForTesting = (directory) => {
  shared = directory;
};
