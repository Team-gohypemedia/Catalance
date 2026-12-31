import { APPROVED_EXPERT_WHERE } from "../modules/experts/approval.js";
import { prisma } from "../lib/prisma.js";

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 80;
const MAX_TOKENS = 4;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 30;

const formatServiceLabel = (value = "") =>
  String(value || "")
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b([a-z])/g, (match, char) => char.toUpperCase());

const toSearchTokens = (query = "") =>
  String(query || "")
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .split(/\s+/)
    .map((token) => token.replace(/[%_\\]/g, ""))
    .filter((token) => token.length > 0)
    .slice(0, MAX_TOKENS);

// Lower is better: exact name, then name starts with the query, then a word starts with it.
const rankByName = (fullName = "", query = "") => {
  const name = String(fullName || "").toLowerCase();
  const needle = String(query || "").trim().toLowerCase();
  if (name === needle) return 0;
  if (name.startsWith(needle)) return 1;
  if (name.split(/\s+/).some((word) => word.startsWith(needle))) return 2;
  return 3;
};

const toFreelancerCard = (user) => {
  const profile = user.freelancerProfile || {};
  const services = Array.isArray(profile.services) ? profile.services.filter(Boolean) : [];
  const location = [profile.city, profile.country].filter(Boolean).join(", ");
  const bio = String(profile.professionalBio || "").trim();
  const rating = Number(profile.rating);

  return {
    id: user.id,
    fullName: user.fullName,
    name: user.fullName,
    avatar: user.avatar || profile.profilePhoto || "",
    coverImage: profile.coverImage || "",
    role: "FREELANCER",
    roles: user.roles,
    status: user.status,
    isVerified: Boolean(user.isVerified || profile.isVerified),
    openToWork: profile.openToWork !== false,
    rating: Number.isFinite(rating) ? rating : 0,
    reviewCount: profile.reviewCount || 0,
    title: profile.serviceTitle || formatServiceLabel(services[0]) || "Freelancer",
    services,
    skills: services.map(formatServiceLabel),
    bio: bio.length > 400 ? `${bio.slice(0, 397)}...` : bio,
    location,
    projectsDelivered: user._count?.freelancerProjects || 0,
    isSearchResult: true,
  };
};

/**
 * Finds freelancers by name for the client's "Find Freelancers" picker, so a
 * client can invite someone the matcher did not rank. Uses the matcher's pool
 * rules (approved: ACTIVE + finished onboarding) and returns public card fields only.
 */
export const searchFreelancersByName = async ({ query, excludeUserId, limit = DEFAULT_LIMIT } = {}) => {
  const trimmed = String(query || "").trim();
  const tokens = toSearchTokens(trimmed);
  if (trimmed.length < MIN_QUERY_LENGTH || tokens.length === 0) return [];

  const take = Math.min(Math.max(Number(limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const nameMatches = (token) => ({
    OR: [
      { fullName: { contains: token, mode: "insensitive" } },
      { freelancerProfile: { is: { username: { contains: token, mode: "insensitive" } } } },
      { freelancerProfile: { is: { companyName: { contains: token, mode: "insensitive" } } } },
    ],
  });

  const users = await prisma.user.findMany({
    where: {
      AND: [
        { OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }] },
        // Round 4 approval gate: approved experts only (ACTIVE + onboarding complete, experts/approval.js).
        { ...APPROVED_EXPERT_WHERE },
        ...(excludeUserId ? [{ id: { not: String(excludeUserId) } }] : []),
        ...tokens.map(nameMatches),
      ],
    },
    select: {
      id: true,
      fullName: true,
      avatar: true,
      roles: true,
      status: true,
      isVerified: true,
      freelancerProfile: {
        select: {
          openToWork: true,
          isVerified: true,
          rating: true,
          reviewCount: true,
          services: true,
          serviceTitle: true,
          professionalBio: true,
          profilePhoto: true,
          coverImage: true,
          city: true,
          country: true,
        },
      },
      _count: { select: { freelancerProjects: true } },
    },
    orderBy: { fullName: "asc" },
    take: take * 2,
  });

  return users
    .map((user, index) => ({ user, index, rank: rankByName(user.fullName, trimmed) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, take)
    .map(({ user }) => toFreelancerCard(user));
};

export const __testables = { toSearchTokens, rankByName, toFreelancerCard };
