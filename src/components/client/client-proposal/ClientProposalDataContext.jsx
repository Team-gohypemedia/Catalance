import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { cn } from "@/shared/lib/utils";
import { useAuth } from "@/shared/context/AuthContext";
import { useNotifications } from "@/shared/context/NotificationContext";
import {
  fetchMatchedFreelancerCataAi,
  fetchMatchedFreelancersForProposal,
} from "@/shared/lib/api-client";
import {
  getProposalSignature,
  getProposalStorageKeys,
  loadSavedProposalsFromStorage,
  persistSavedProposalsToStorage,
  resolveActiveProposalId,
} from "@/shared/lib/client-proposal-storage";
import { isFreelancerOpenToWork } from "@/shared/lib/freelancer-availability";
import { openRazorpayCheckout } from "@/shared/lib/razorpay-checkout";
import {
  autoSendProposalToTopMatches,
  describeAutoSendResult,
  resolveProposalProjectId,
} from "@/shared/lib/proposal-auto-send";
import {
  getMetaBrowserContext,
  trackPurchaseFromVerifyResponse,
} from "@/shared/lib/meta-tracking";
import { toast } from "sonner";
import { showProjectManagerWelcome } from "@/components/features/client/ProjectManagerWelcomeCard";
import { ClientProposalDataContext } from "./client-proposal-data-context.js";
import {
  isProposalEligibleForBudgetIncrease,
} from "./proposal-budget-utils.js";
import {
  CLOSED_PROJECT_STATUSES,
  DRAFT_PROJECT_STATUSES,
  PROPOSAL_BLOCKED_STATUSES,
  buildEditableProposalDraft,
  buildProposalContentFromDraft,
  buildProjectDraftPayload,
  buildUpdatedProposalContext,
  canUnsendProposalInvitee,
  deleteLocalDraftProposal,
  extractMatchedFreelancersFromPayload,
  extractProjectRequiredSkills,
  getDisplayName,
  getProposalDraftGroupKey,
  getProposalFreelancerRecipients,
  getProposalInvitee,
  hasFreelancerRole,
  mapApiDraftProject,
  mapApiProposal,
  mapLocalDraftProposal,
  mergeInviteeCollections,
  mergeProposalCollections,
  normalizeFreelancerCardData,
  parseProposalBudgetValue,
  parseProposalContent,
  parseProposalEditableList,
  resolveBestMatchFreelancerIds,
  resolveProposalServiceLabel,
  resolveProposalTitle,
  shouldHideRejectedProposal,
  buildMarkdownFromParsedContent,
} from "./proposal-utils.js";
import { useProposalBudgetIncrease } from "./useProposalBudgetIncrease.js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// Same minimum as GET /users/freelancers/search.
const MIN_FREELANCER_NAME_SEARCH_LENGTH = 2;

export const ClientProposalDataProvider = ({ children }) => {
  const { isAuthenticated, authFetch, user } = useAuth();
  const { unreadCount, notifications, markAsRead } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [confirmState, setConfirmState] = useState(null);
  // Quote flow: client picks one quote ("Hire Now"), then pays to start.
  const [hireCandidate, setHireCandidate] = useState(null);
  const [hiringProposalId, setHiringProposalId] = useState(null);
  const [paymentDialogProposal, setPaymentDialogProposal] = useState(null);

  const showConfirm = useCallback((titleOrMessage, messageStr, actionText, cancelText, isDestructive = true) => {
    return new Promise((resolve) => {
      let title = "Confirm Action";
      let message = titleOrMessage;
      let action = "Confirm";
      let destructive = true;

      if (messageStr) {
        title = titleOrMessage;
        message = messageStr;
        action = actionText || "Confirm";
        destructive = isDestructive;
      } else {
        // Fallback for old usages passing only a message string
        title = "Confirm Action";
        message = titleOrMessage;
        if (typeof titleOrMessage === "string" && titleOrMessage.toLowerCase().includes("delete")) {
          title = "Delete Proposal";
          action = "Delete";
        } else if (typeof titleOrMessage === "string" && titleOrMessage.toLowerCase().includes("unsend")) {
          title = "Unsend Proposal";
          action = "Unsend";
        }
      }

      setConfirmState({
        title,
        message,
        action,
        destructive,
        resolve: (value) => {
          setConfirmState(null);
          resolve(value);
        },
      });
    });
  }, []);
  const [proposals, setProposals] = useState([]);
  const [activeProposal, setActiveProposal] = useState(null);
  const [isViewing, setIsViewing] = useState(false);
  const [isLoadingProposal, setIsLoadingProposal] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("draft");
  const [isEditingProposal, setIsEditingProposal] = useState(false);
  const [isSavingProposal, setIsSavingProposal] = useState(false);
  const [editableProposalDraft, setEditableProposalDraft] = useState(() =>
    buildEditableProposalDraft(null),
  );
  const [processingPaymentProposalId, setProcessingPaymentProposalId] =
    useState(null);
  const [sendingProposalId, setSendingProposalId] = useState(null);
  const [acceptingProposalId, setAcceptingProposalId] = useState(null);
  const [rejectingProposalId, setRejectingProposalId] = useState(null);
  const [sendingFreelancerId, setSendingFreelancerId] = useState(null);
  const [unsendingProposalId, setUnsendingProposalId] = useState(null);
  const [hasHandledDeepLink, setHasHandledDeepLink] = useState(false);
  const [showFreelancerSelect, setShowFreelancerSelect] = useState(false);
  const [showFreelancerProfile, setShowFreelancerProfile] = useState(false);
  const [viewingFreelancer, setViewingFreelancer] = useState(null);
  const [freelancerDetailsProposal, setFreelancerDetailsProposal] = useState(null);
  const [freelancerSearch, setFreelancerSearch] = useState("");
  // Name search across every freelancer on Catalance; `query` is the search they belong to.
  const [freelancerNameSearch, setFreelancerNameSearch] = useState({ query: "", results: [] });
  const [isSearchingFreelancers, setIsSearchingFreelancers] = useState(false);
  const [suggestedFreelancers, setSuggestedFreelancers] = useState([]);
  const [isFreelancersLoading, setIsFreelancersLoading] = useState(false);
  const [isFreelancerAiLoading, setIsFreelancerAiLoading] = useState(false);
  const [freelancerFetchStatus, setFreelancerFetchStatus] = useState("idle");
  const [freelancerFetchError, setFreelancerFetchError] = useState("");
  const [selectedProposalForSend, setSelectedProposalForSend] = useState(null);
  const draftSyncStateRef = useRef({
    userId: null,
    synced: false,
    inFlight: false,
  });
  const freelancerPoolCacheRef = useRef({
    userId: null,
    queryKey: null,
    loaded: false,
    aiLoaded: false,
    data: [],
  });
  const freelancerPoolPromiseRef = useRef(null);
  const freelancerPoolAiPromiseRef = useRef(null);

  const deepLinkProjectId = searchParams.get("projectId");
  const deepLinkDraftId = searchParams.get("draftId");
  const deepLinkTab = (searchParams.get("tab") || "").toLowerCase();
  const deepLinkAction = (searchParams.get("action") || "").toLowerCase();

  const buildProposalMatchCacheKey = useCallback((proposal = null) => {
    if (!proposal || typeof proposal !== "object") return "";

    const proposalId = String(proposal.id || "").trim();
    const serviceKey = String(
      proposal.serviceKey ||
        proposal.serviceType ||
        proposal.service ||
        proposal.serviceName ||
        proposal.category ||
        proposal.proposalContext?.serviceType ||
        "",
    ).trim().toLowerCase();
    const budget = String(
      proposal.amount ||
        proposal.budget ||
        proposal.proposalContext?.budget ||
        proposal.project?.budget ||
        "",
    ).trim();
    const stackSignature = String(
      proposal.projectStack ||
        proposal.techStack ||
        proposal.project?.projectStack ||
        proposal.project?.techStack ||
        proposal.proposalContext?.projectStack ||
        proposal.proposalContext?.techStack ||
        proposal.proposalContext?.requiredTechStack ||
        "",
    )
      .trim()
      .toLowerCase();
    const title = String(proposal.projectTitle || proposal.title || proposal.project?.title || "").trim().toLowerCase();
    const contentHash = String(proposal.content || proposal.summary || proposal.coverLetter || proposal.description || "")
      .trim()
      .slice(0, 120)
      .toLowerCase();

    return [proposalId, serviceKey, budget, stackSignature, title, contentHash].join("::");
  }, []);



  const buildDraftProjectMatchKey = useCallback((proposal = {}) => {
    const title = String(resolveProposalTitle(proposal) || "")
      .trim()
      .toLowerCase();
    const service = String(
      proposal?.serviceKey || resolveProposalServiceLabel(proposal) || "",
    )
      .trim()
      .toLowerCase();
    const content = String(
      proposal?.proposalContent || proposal?.content || proposal?.summary || "",
    )
      .trim()
      .slice(0, 120)
      .toLowerCase();

    return [title, service, content].join("::");
  }, []);

  const syncLocalDraftsToDatabase = useCallback(
    async (savedProposals = [], remoteProjects = []) => {
      if (!user?.id || !Array.isArray(savedProposals) || savedProposals.length === 0) {
        return savedProposals;
      }

      if (draftSyncStateRef.current.inFlight) {
        return savedProposals;
      }

      const unsyncedDrafts = savedProposals.filter(
        (proposal) => !String(proposal?.syncedProjectId || proposal?.projectId || "").trim(),
      );

      if (!unsyncedDrafts.length) {
        draftSyncStateRef.current = {
          userId: user.id,
          synced: true,
          inFlight: false,
        };
        return savedProposals;
      }

      const existingDraftProjects = Array.isArray(remoteProjects)
        ? remoteProjects.filter(
            (project) => String(project?.status || "").toUpperCase() === "DRAFT",
          )
        : [];
      const existingDraftProjectMap = new Map();
      existingDraftProjects.forEach((project) => {
        existingDraftProjectMap.set(buildDraftProjectMatchKey(project), project);
      });

      const now = new Date().toISOString();
      draftSyncStateRef.current = {
        userId: user.id,
        synced: false,
        inFlight: true,
      };
      try {
        const results = await Promise.all(
          unsyncedDrafts.map(async (proposal) => {
            const matchKey = buildDraftProjectMatchKey(proposal);
            const existingDraftProject = existingDraftProjectMap.get(matchKey) || null;
            if (existingDraftProject?.id) {
              return {
                localId: proposal.id,
                projectId: existingDraftProject.id,
                projectStatus: existingDraftProject.status || "DRAFT",
              };
            }

            try {
              const response = await authFetch("/projects", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(buildProjectDraftPayload(proposal)),
                suppressToast: true,
              });
              const payload = await response.json().catch(() => null);
              const projectId = payload?.data?.project?.id || payload?.data?.id || null;
              const projectStatus =
                payload?.data?.project?.status || payload?.data?.status || "DRAFT";

              return {
                localId: proposal.id,
                projectId,
                projectStatus,
              };
            } catch (error) {
              console.error("Failed to sync proposal draft:", error);
              return {
                localId: proposal.id,
                projectId: null,
                projectStatus: null,
              };
            }
          }),
        );

        const updatedSavedProposals = savedProposals.map((proposal) => {
          const match = results.find((entry) => entry.localId === proposal.id);
          if (!match?.projectId) {
            return proposal;
          }

          return {
            ...proposal,
            ownerId: user.id,
            projectId: match.projectId,
            syncedProjectId: match.projectId,
            projectStatus: String(match.projectStatus || "DRAFT").toUpperCase(),
            syncedAt: proposal.syncedAt || now,
          };
        });

        const storageKeys = getProposalStorageKeys(user.id);
        const { activeId } = loadSavedProposalsFromStorage(user.id);
        const nextActiveId = resolveActiveProposalId(
          updatedSavedProposals,
          activeId,
          null,
        );
        persistSavedProposalsToStorage(updatedSavedProposals, nextActiveId, storageKeys);
        draftSyncStateRef.current = {
          userId: user.id,
          synced: true,
          inFlight: false,
        };

        return updatedSavedProposals;
      } finally {
        draftSyncStateRef.current.inFlight = false;
      }
    },
    [authFetch, buildDraftProjectMatchKey, user?.id],
  );

  const fetchProposals = useCallback(async ({ suppressToast = false } = {}) => {
    const { proposals: initialLocalSavedProposals } = loadSavedProposalsFromStorage(user?.id);

    try {
      const [proposalResponse, projectResponse] = await Promise.all([
        authFetch("/proposals?as=owner", {
          cache: "no-store",
          headers: {
            "Cache-Control": "no-cache",
            Pragma: "no-cache",
          },
          suppressToast,
        }),
        authFetch("/projects", {
          cache: "no-store",
          headers: {
            "Cache-Control": "no-cache",
            Pragma: "no-cache",
          },
          suppressToast: true,
        }),
      ]);

      const proposalPayload =
        proposalResponse.status === 304
          ? null
          : await proposalResponse.json().catch(() => null);
      const projectPayload =
        projectResponse.status === 304
          ? null
          : await projectResponse.json().catch(() => null);

      const remote = Array.isArray(proposalPayload?.data) ? proposalPayload.data : [];
      const remoteNormalized = remote.map(mapApiProposal);
      const remoteProjects = Array.isArray(projectPayload?.data) ? projectPayload.data : [];
      const shouldSyncDrafts =
        draftSyncStateRef.current.userId !== user?.id ||
        !draftSyncStateRef.current.synced;
      const syncedLocalSavedProposals = shouldSyncDrafts
        ? await syncLocalDraftsToDatabase(initialLocalSavedProposals, remoteProjects)
        : initialLocalSavedProposals;
      const localDrafts = syncedLocalSavedProposals.map(mapLocalDraftProposal);
      const uniqueById = remoteNormalized.reduce(
        (acc, proposal) => {
          const key = proposal.id || `${proposal.projectId}-${proposal.freelancerId}`;
          if (!key || acc.seen.has(key)) return acc;
          acc.seen.add(key);
          acc.list.push(proposal);
          return acc;
        },
        { seen: new Set(), list: [] },
      ).list;
      
      const projectIdsWithProposals = new Set(uniqueById.map(p => String(p.projectId)));

      const remoteDraftProjects = Array.isArray(projectPayload?.data)
        ? projectPayload.data
            .filter((project) => {
              if (projectIdsWithProposals.has(String(project?.id))) return false;
              const status = String(project?.status || "").toUpperCase();
              return status === "DRAFT" || status === "OPEN";
            })
            .map(mapApiDraftProject)
        : [];

      const allProposals = mergeProposalCollections(
        [...uniqueById, ...remoteDraftProjects],
        localDrafts,
      );

      // Deduplicate backend drafts by signature to prevent identical UI cards
      // from showing if a user clicked "Save Proposal" multiple times.
      const deduplicated = [];
      const seenSignatures = new Set();
      
      for (const proposal of allProposals) {
        if (String(proposal.status).toUpperCase() === "DRAFT") {
          const sig = getProposalSignature(proposal);
          if (seenSignatures.has(sig)) continue;
          seenSignatures.add(sig);
        }
        deduplicated.push(proposal);
      }

      setProposals(deduplicated);
    } catch (error) {
      console.error("Failed to load proposals from API:", error);
      const fallbackLocalDrafts = initialLocalSavedProposals.map(mapLocalDraftProposal);
      setProposals((current) => (current.length > 0 ? current : fallbackLocalDrafts));
    } finally {
      setIsLoading(false);
    }
  }, [authFetch, mapApiDraftProject, syncLocalDraftsToDatabase, user?.id]);

  const handleProposalBudgetUpdated = useCallback(
    async ({ projectId, budgetValue, updatedProposalIds = [] } = {}) => {
      const normalizedBudget = String(Math.round(Number(budgetValue) || 0));
      const updatedIds = new Set(updatedProposalIds);
      const nextUpdatedAt = new Date().toISOString();

      await fetchProposals();

      const applyBudgetUpdate = (proposal) => {
        const matchesProject =
          projectId &&
          String(proposal?.projectId || proposal?.syncedProjectId || "") ===
            String(projectId);
        const matchesProposal = proposal?.id && updatedIds.has(proposal.id);

        if (!matchesProject && !matchesProposal) {
          return proposal;
        }

        return {
          ...proposal,
          budget: normalizedBudget,
          updatedAt: nextUpdatedAt,
        };
      };

      setProposals((current) => current.map(applyBudgetUpdate));
      setSelectedProposalForSend((current) => {
        if (
          !current ||
          String(current?.projectId || current?.syncedProjectId || "") !== String(projectId)
        ) {
          return current;
        }

        return {
          ...current,
          budget: normalizedBudget,
          updatedAt: nextUpdatedAt,
        };
      });
      setActiveProposal((current) => {
        if (
          !current ||
          String(current?.projectId || current?.syncedProjectId || "") !== String(projectId)
        ) {
          return current;
        }

        return {
          ...current,
          budget: normalizedBudget,
          updatedAt: nextUpdatedAt,
        };
      });

      void fetchProposals().then(() => {
        setProposals((current) => current.map(applyBudgetUpdate));
        setSelectedProposalForSend((current) => {
          if (
            !current ||
            String(current?.projectId || current?.syncedProjectId || "") !== String(projectId)
          ) {
            return current;
          }

          return {
            ...current,
            budget: normalizedBudget,
            updatedAt: nextUpdatedAt,
          };
        });
        setActiveProposal((current) => {
          if (
            !current ||
            String(current?.projectId || current?.syncedProjectId || "") !== String(projectId)
          ) {
            return current;
          }

          return {
            ...current,
            budget: normalizedBudget,
            updatedAt: nextUpdatedAt,
          };
        });
      });
    },
    [fetchProposals],
  );

  const { budgetDialogState, budgetDialogActions } = useProposalBudgetIncrease({
    authFetch,
    userId: user?.id,
    proposals,
    notifications,
    markNotificationAsRead: markAsRead,
    onBudgetUpdated: handleProposalBudgetUpdated,
  });

  const fetchFreelancerPool = useCallback(async (proposal = null) => {
    if (!user?.id) return [];

    const queryKey = `${buildProposalMatchCacheKey(proposal)}::match-pool-v2`;

    const currentCache = freelancerPoolCacheRef.current;
    if (
      currentCache.userId === user.id &&
      currentCache.queryKey === queryKey &&
      currentCache.loaded
    ) {
      return currentCache.data;
    }

    if (
      freelancerPoolPromiseRef.current &&
      freelancerPoolPromiseRef.current.queryKey === queryKey
    ) {
      return freelancerPoolPromiseRef.current.promise;
    }

      const promise = (async () => {
      if (!proposal) {
        return [];
      }

      const matchedFreelancerPayload = await fetchMatchedFreelancersForProposal(proposal);
      const matchedFreelancers = extractMatchedFreelancersFromPayload(
        matchedFreelancerPayload,
      );
      const uniqueById = Array.isArray(matchedFreelancers)
        ? matchedFreelancers.filter(
            (freelancer, index, collection) =>
              freelancer?.id &&
              collection.findIndex((item) => item?.id === freelancer.id) === index,
          )
        : [];
      const normalized = uniqueById.filter(
        (freelancer) => freelancer?.id !== user.id && hasFreelancerRole(freelancer),
      );

      if (import.meta.env?.DEV) {
        console.debug("[Proposal Match] Client proposal pool", {
          proposalService: proposal?.serviceKey || proposal?.service || null,
          proposalBudget: proposal?.amount || proposal?.budget || null,
          candidateCount: normalized.length,
          sample: normalized[0]
            ? {
                id: normalized[0].id,
                service: normalized[0].matchedService || null,
                budget: normalized[0].budgetCompatibility || null,
                skills: normalized[0].matchedTechnologies || normalized[0].matchHighlights || [],
              }
            : null,
        });
      }

      freelancerPoolCacheRef.current = {
        userId: user.id,
        queryKey,
        loaded: true,
        aiLoaded: false,
        data: normalized,
      };

      return normalized;
    })();

    freelancerPoolPromiseRef.current = { queryKey, promise };

    try {
      return await promise;
    } finally {
      if (freelancerPoolPromiseRef.current?.queryKey === queryKey) {
        freelancerPoolPromiseRef.current = null;
      }
    }
  }, [buildProposalMatchCacheKey, user?.id]);

  const enrichFreelancerPoolWithCataAi = useCallback(
    async (proposal = null, candidates = []) => {
      if (!user?.id || !proposal) return [];

      const normalizedCandidates = Array.isArray(candidates) ? candidates : [];
      if (normalizedCandidates.length === 0) {
        return [];
      }

      const queryKey = `${buildProposalMatchCacheKey(proposal)}::match-pool-v2`;
      const currentCache = freelancerPoolCacheRef.current;
      if (
        currentCache.userId === user.id &&
        currentCache.queryKey === queryKey &&
        currentCache.loaded &&
        currentCache.aiLoaded
      ) {
        return currentCache.data;
      }

      if (
        freelancerPoolAiPromiseRef.current &&
        freelancerPoolAiPromiseRef.current.queryKey === queryKey
      ) {
        return freelancerPoolAiPromiseRef.current.promise;
      }

      const promise = (async () => {
        const cataAiPayload = await fetchMatchedFreelancerCataAi(
          proposal,
          normalizedCandidates,
        );
        const matchedFreelancers = extractMatchedFreelancersFromPayload(cataAiPayload);
        const uniqueById = Array.isArray(matchedFreelancers)
          ? matchedFreelancers.filter(
              (freelancer, index, collection) =>
                freelancer?.id &&
                collection.findIndex((item) => item?.id === freelancer.id) === index,
            )
          : [];
        const enrichedFreelancers = uniqueById.filter(
          (freelancer) => freelancer?.id !== user.id && hasFreelancerRole(freelancer),
        );
        const nextData =
          enrichedFreelancers.length > 0 ? enrichedFreelancers : normalizedCandidates;

        freelancerPoolCacheRef.current = {
          userId: user.id,
          queryKey,
          loaded: true,
          aiLoaded: true,
          data: nextData,
        };

        return nextData;
      })();

      freelancerPoolAiPromiseRef.current = { queryKey, promise };

      try {
        return await promise;
      } finally {
        if (freelancerPoolAiPromiseRef.current?.queryKey === queryKey) {
          freelancerPoolAiPromiseRef.current = null;
        }
      }
    },
    [buildProposalMatchCacheKey, user?.id],
  );

  // There is no manual freelancer picking step: the proposal goes straight to
  // the top matched experts (max 5) and their quotes come back here.
  const openFreelancerSelection = useCallback(
    async (proposal) => {
      if (!proposal || !user?.id) return;
      if (sendingProposalId) return;

      setSendingProposalId(proposal.id);

      try {
        let projectId = resolveProposalProjectId(proposal);

        if (!projectId) {
          const createRes = await authFetch("/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildProjectDraftPayload(proposal)),
            suppressToast: true,
          });
          const createPayload = await createRes.json().catch(() => null);
          if (!createRes.ok) {
            throw new Error(createPayload?.message || "Unable to save your proposal.");
          }
          projectId = createPayload?.data?.project?.id || createPayload?.data?.id || null;
          if (!projectId) {
            throw new Error("Unable to save your proposal.");
          }
          updateProposalProjectReference(
            proposal,
            projectId,
            createPayload?.data?.project?.status || "DRAFT",
          );
        }

        const result = await autoSendProposalToTopMatches({ authFetch, projectId });
        if (proposal?.isLocalDraft && Array.isArray(result?.sentFreelancerIds) && result.sentFreelancerIds.length > 0) {
          deleteLocalDraftProposal(proposal.id, user?.id);
        }
        toast.success(describeAutoSendResult(result));
        setActiveTab("pending");
        await fetchProposals({ suppressToast: true });
      } catch (error) {
        console.error("Failed to send proposal to top experts:", error);
        toast.error(error?.message || "Unable to send your proposal right now.");
      } finally {
        setSendingProposalId(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authFetch, fetchProposals, sendingProposalId, user?.id],
  );

  // "Find Freelancers": open the picker with this proposal's matched freelancers; the client
  // chooses who gets it (sendProposalToFreelancer). "Get Quotes" above sends to the top matches.
  const openFreelancerPicker = useCallback(
    (proposal) => {
      if (!proposal || !user?.id || sendingProposalId) return;
      setSelectedProposalForSend(proposal);
      setShowFreelancerSelect(true);
    },
    [sendingProposalId, user?.id],
  );

  const updateProposalProjectReference = useCallback(
    (proposal, projectId, projectStatus = "DRAFT") => {
      const now = new Date().toISOString();
      const normalizedProjectId = String(projectId || "").trim();
      const normalizedProjectStatus = String(projectStatus || "DRAFT").toUpperCase();

      if (!proposal?.id || !normalizedProjectId) {
        return;
      }

      if (proposal?.isLocalDraft) {
        const storageKeys = getProposalStorageKeys(user?.id);
        const { proposals: savedProposals } = loadSavedProposalsFromStorage(user?.id);
        const updatedSavedProposals = savedProposals.map((savedProposal) => {
          if (savedProposal.id !== proposal.id) {
            return savedProposal;
          }

          return {
            ...savedProposal,
            ownerId: user?.id || savedProposal.ownerId || null,
            projectId: normalizedProjectId,
            syncedProjectId: normalizedProjectId,
            projectStatus: normalizedProjectStatus,
            syncedAt: savedProposal.syncedAt || now,
            project: {
              ...(savedProposal.project && typeof savedProposal.project === "object"
                ? savedProposal.project
                : {}),
              id: normalizedProjectId,
              status: normalizedProjectStatus,
            },
          };
        });

        persistSavedProposalsToStorage(updatedSavedProposals, proposal.id, storageKeys);
      }

      const patch = {
        projectId: normalizedProjectId,
        syncedProjectId: normalizedProjectId,
        projectStatus: normalizedProjectStatus,
        syncedAt: now,
      };

      setProposals((current) =>
        current.map((entry) =>
          entry.id === proposal.id
            ? {
                ...entry,
                ...patch,
                project: {
                  ...(entry.project && typeof entry.project === "object"
                    ? entry.project
                    : {}),
                  id: normalizedProjectId,
                  status: normalizedProjectStatus,
                },
              }
            : entry,
        ),
      );
      setSelectedProposalForSend((current) =>
        current?.id === proposal.id
          ? {
              ...current,
              ...patch,
              project: {
                ...(current.project && typeof current.project === "object"
                  ? current.project
                  : {}),
                id: normalizedProjectId,
                status: normalizedProjectStatus,
              },
            }
          : current,
      );
      setActiveProposal((current) =>
        current?.id === proposal.id
          ? {
              ...current,
              ...patch,
              project: {
                ...(current.project && typeof current.project === "object"
                  ? current.project
                  : {}),
                id: normalizedProjectId,
                status: normalizedProjectStatus,
              },
            }
          : current,
      );
    },
    [user?.id],
  );

  useEffect(() => {
    if (deepLinkProjectId) return;
    const validTabs = new Set(["draft", "pending", "rejected"]);
    if (validTabs.has(deepLinkTab)) {
      setActiveTab(deepLinkTab);
    }
  }, [deepLinkTab, deepLinkProjectId]);

  useEffect(() => {
    setEditableProposalDraft(buildEditableProposalDraft(activeProposal, getDisplayName(user)));
    setIsEditingProposal(false);
  }, [activeProposal, user]);

  useEffect(() => {
    if (!isAuthenticated) return;

    let isMounted = true;
    const safeFetch = async () => {
      if (!isMounted) return;
      await fetchProposals();
    };

    safeFetch();
    const intervalId = window.setInterval(safeFetch, 6000);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
    };
  }, [fetchProposals, isAuthenticated]);

  useEffect(() => {
    freelancerPoolPromiseRef.current = null;
    freelancerPoolAiPromiseRef.current = null;

    if (!user?.id) {
      freelancerPoolCacheRef.current = {
        userId: null,
        queryKey: null,
        loaded: false,
        aiLoaded: false,
        data: [],
      };
      setSuggestedFreelancers([]);
      setFreelancerFetchStatus("idle");
      setFreelancerFetchError("");
      setIsFreelancerAiLoading(false);
      return;
    }

    if (freelancerPoolCacheRef.current.userId !== user.id) {
      freelancerPoolCacheRef.current = {
        userId: user.id,
        queryKey: null,
        loaded: false,
        aiLoaded: false,
        data: [],
      };
      setSuggestedFreelancers([]);
      setFreelancerFetchStatus("idle");
      setFreelancerFetchError("");
      setIsFreelancerAiLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!showFreelancerSelect) {
      setFreelancerSearch("");
      setSuggestedFreelancers([]);
      setIsFreelancersLoading(false);
      setIsFreelancerAiLoading(false);
      setFreelancerFetchStatus("idle");
      setFreelancerFetchError("");
      setSelectedProposalForSend(null);
    }
  }, [showFreelancerSelect]);

  useEffect(() => {
    if (!showFreelancerSelect) return;

    if (!selectedProposalForSend) {
      setSuggestedFreelancers([]);
      setIsFreelancersLoading(false);
      setIsFreelancerAiLoading(false);
      setFreelancerFetchStatus("error");
      setFreelancerFetchError("Proposal details are missing. Close the dialog and try again.");
      return;
    }

    const queryKey = `${buildProposalMatchCacheKey(selectedProposalForSend)}::match-pool-v2`;
    const cache = freelancerPoolCacheRef.current;
    const hasCachedPool =
      cache.userId === user?.id && cache.queryKey === queryKey && cache.loaded;
    let isActive = true;
    const runCataAiInBackground = async (freelancers) => {
      if (!Array.isArray(freelancers) || freelancers.length === 0) {
        if (isActive) {
          setIsFreelancerAiLoading(false);
        }
        return;
      }

      setIsFreelancerAiLoading(true);

      try {
        const aiEnrichedFreelancers = await enrichFreelancerPoolWithCataAi(
          selectedProposalForSend,
          freelancers,
        );
        if (!isActive) return;

        if (Array.isArray(aiEnrichedFreelancers) && aiEnrichedFreelancers.length > 0) {
          startTransition(() => {
            setSuggestedFreelancers(aiEnrichedFreelancers);
          });
        }
      } catch (error) {
        console.warn("[Proposal Match][Cata AI] Background enrichment failed:", error);
      } finally {
        if (isActive) {
          setIsFreelancerAiLoading(false);
        }
      }
    };

    if (hasCachedPool) {
      const cachedFreelancers = Array.isArray(cache.data) ? cache.data : [];
      setSuggestedFreelancers(cachedFreelancers);
      setIsFreelancersLoading(false);
      setFreelancerFetchError("");
      setFreelancerFetchStatus(cachedFreelancers.length > 0 ? "success" : "empty");

      if (!cache.aiLoaded) {
        void runCataAiInBackground(cachedFreelancers);
      } else {
        setIsFreelancerAiLoading(false);
      }

      return () => {
        isActive = false;
      };
    }

    setSuggestedFreelancers([]);
    setIsFreelancersLoading(true);
    setIsFreelancerAiLoading(false);
    setFreelancerFetchError("");
    setFreelancerFetchStatus("loading");

    (async () => {
      try {
        const matchedFreelancers = await fetchFreelancerPool(selectedProposalForSend);
        if (!isActive) return;

        const normalizedFreelancers = Array.isArray(matchedFreelancers)
          ? matchedFreelancers
          : [];

        setSuggestedFreelancers(normalizedFreelancers);
        setFreelancerFetchStatus(
          normalizedFreelancers.length > 0 ? "success" : "empty",
        );
        setIsFreelancersLoading(false);

        if (import.meta.env?.DEV) {
          console.info("[Proposal Match Popup][Fetched]", {
            proposalId:
              selectedProposalForSend?.id ||
              selectedProposalForSend?.projectId ||
              selectedProposalForSend?.syncedProjectId ||
              null,
            fetchedCount: normalizedFreelancers.length,
            freelancerIds: normalizedFreelancers
              .map((freelancer) => freelancer?.id)
              .filter(Boolean),
          });
        }

        void runCataAiInBackground(normalizedFreelancers);
      } catch (error) {
        console.error("Failed to load matched freelancers:", error);
        if (!isActive) return;

        setSuggestedFreelancers([]);
        setFreelancerFetchStatus("error");
        setFreelancerFetchError(
          error?.message || "Unable to load matched freelancers right now.",
        );
        setIsFreelancerAiLoading(false);
      } finally {
        if (isActive) {
          setIsFreelancersLoading(false);
        }
      }
    })();

    return () => {
      isActive = false;
    };
  }, [
    buildProposalMatchCacheKey,
    enrichFreelancerPoolWithCataAi,
    fetchFreelancerPool,
    selectedProposalForSend,
    showFreelancerSelect,
    user?.id,
  ]);

  const handleDelete = useCallback(
    async (proposal) => {
      const confirmed = await showConfirm("Are you sure you want to delete this proposal?");
      if (!confirmed) return;

      if (proposal?.isLocalDraft) {
        if (proposal?.isDraftProject && proposal?.projectId) {
          const response = await authFetch(`/projects/${proposal.projectId}`, {
            method: "DELETE",
          });
          const payload = await response.json().catch(() => null);
          if (!response.ok) {
            throw new Error(payload?.message || "Unable to delete draft project.");
          }
        }

        const storageKeys = getProposalStorageKeys(user?.id);
        const { proposals: savedProposals, activeId } = loadSavedProposalsFromStorage(user?.id);
        const remainingSavedProposals = savedProposals.filter((savedProposal) => {
          if (savedProposal.id === proposal.id) return false;
          const savedProjectId = String(
            savedProposal?.syncedProjectId || savedProposal?.projectId || "",
          ).trim();
          return !savedProjectId || savedProjectId !== String(proposal?.projectId || "").trim();
        });
        const nextActiveId = resolveActiveProposalId(
          remainingSavedProposals,
          activeId === proposal.id ? null : activeId,
          null,
        );
        persistSavedProposalsToStorage(remainingSavedProposals, nextActiveId, storageKeys);

        setProposals((prev) =>
          prev.filter((item) => {
            if (item.id === proposal.id) return false;
            return String(item?.projectId || "") !== String(proposal?.projectId || "");
          }),
        );
        setActiveProposal((current) =>
          current?.id === proposal.id ||
          String(current?.projectId || "") === String(proposal?.projectId || "")
            ? null
            : current,
        );
        setSelectedProposalForSend((current) =>
          current?.id === proposal.id ||
          String(current?.projectId || "") === String(proposal?.projectId || "")
            ? null
            : current,
        );
        if (
          activeProposal?.id === proposal.id ||
          String(activeProposal?.projectId || "") === String(proposal?.projectId || "")
        ) {
          setIsViewing(false);
        }
        toast.success("Draft deleted.");
        return;
      }

      try {
        if (proposal?.isGroupedPending) {
          const inviteeProposalIds = [
            ...new Set(
              getProposalFreelancerRecipients(proposal)
                .filter((invitee) => canUnsendProposalInvitee(invitee))
                .map((invitee) => invitee?.proposalId)
                .filter(Boolean),
            ),
          ];

          if (!inviteeProposalIds.length) {
            throw new Error("Unable to delete this grouped proposal.");
          }

          const deleteResults = await Promise.allSettled(
            inviteeProposalIds.map(async (proposalId) => {
              const response = await authFetch(`/proposals/${proposalId}`, {
                method: "DELETE",
              });
              const payload = await response.json().catch(() => null);
              if (!response.ok) {
                throw new Error(payload?.message || "Unable to delete proposal.");
              }
              return proposalId;
            }),
          );

          const deletedProposalIds = deleteResults
            .filter((result) => result.status === "fulfilled")
            .map((result) => result.value);

          if (!deletedProposalIds.length) {
            throw new Error("Unable to delete proposal right now.");
          }

          setProposals((prev) =>
            prev.filter((item) => !deletedProposalIds.includes(item.id)),
          );
          setActiveProposal((current) =>
            deletedProposalIds.includes(current?.id) ? null : current,
          );
          setSelectedProposalForSend((current) =>
            deletedProposalIds.includes(current?.id) ? null : current,
          );
          if (activeProposal?.id && deletedProposalIds.includes(activeProposal.id)) {
            setIsViewing(false);
          }

          const allDeleted = deletedProposalIds.length === inviteeProposalIds.length;
          toast.success(
            allDeleted
              ? "Proposal deleted."
              : `${deletedProposalIds.length} proposals deleted.`,
          );
          await fetchProposals();
          return;
        }

        const response = await authFetch(`/proposals/${proposal.id}`, {
          method: "DELETE",
        });
        if (!response.ok) throw new Error("Unable to delete proposal.");
        setProposals((prev) => prev.filter((item) => item.id !== proposal.id));
        setActiveProposal((current) => (current?.id === proposal.id ? null : current));
        setSelectedProposalForSend((current) =>
          current?.id === proposal.id ? null : current,
        );
        if (activeProposal?.id === proposal.id) setIsViewing(false);
        toast.success("Proposal deleted.");
      } catch (error) {
        toast.error(error?.message || "Unable to delete proposal right now.");
      }
    },
    [activeProposal?.id, authFetch, fetchProposals, user?.id, showConfirm],
  );

  const handleToggleMarketplaceStatus = useCallback(
    async (proposal, isPublishing) => {
      if (!proposal?.projectId) {
        toast.error("Invalid proposal or missing project reference.");
        return;
      }
      const targetStatus = isPublishing ? "OPEN" : "DRAFT";
      const actionName = isPublishing ? "Publish" : "Unpublish";

      const confirmed = await showConfirm(
        `${actionName} Marketplace Listing`,
        isPublishing
          ? "Are you sure you want to publish this project to the open marketplace? It will become visible to all freelancers."
          : "Are you sure you want to unpublish this project? It will no longer be visible on the marketplace.",
        actionName,
        "Cancel",
        false // Not destructive
      );
      if (!confirmed) return;

      try {
        const response = await authFetch(`/projects/${proposal.projectId}`, {
          method: "PATCH",
          body: JSON.stringify({ status: targetStatus }),
        });
        if (!response.ok) throw new Error(`Failed to ${actionName.toLowerCase()} project.`);
        
        toast.success(`Project ${isPublishing ? 'published' : 'unpublished'} successfully!`);
        
        setActiveProposal((current) => {
          if (!current || String(current?.projectId) !== String(proposal.projectId)) return current;
          return { ...current, status: targetStatus, projectStatus: targetStatus };
        });

        setSelectedProposalForSend((current) => {
          if (!current || String(current?.projectId) !== String(proposal.projectId)) return current;
          return { ...current, status: targetStatus, projectStatus: targetStatus };
        });
        
        fetchProposals();
      } catch (error) {
        toast.error(error.message || `Failed to ${actionName.toLowerCase()} project.`);
      }
    },
    [authFetch, fetchProposals, showConfirm]
  );

  const handleOpenFreelancerDetails = useCallback((proposal) => {
    if (!proposal) return;
    setFreelancerDetailsProposal(proposal);
  }, []);

  const handleUnsendProposalFromFreelancer = useCallback(
    async (invitee) => {
      if (!invitee?.proposalId) {
        toast.error("This proposal cannot be unsent right now.");
        return;
      }

      const confirmed = await showConfirm(
        "Reject Proposal",
        `Are you sure you want to reject the proposal for ${invitee.name || "this freelancer"}? They will be notified.`,
        "Reject",
        "Cancel",
        true,
      );

      if (!confirmed) {
        return;
      }

      setUnsendingProposalId(invitee.proposalId);

      try {
        const response = await authFetch(`/proposals/${invitee.proposalId}`, {
          method: "DELETE",
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(payload?.message || "Unable to unsend proposal.");
        }

        if (activeProposal?.id === invitee.proposalId) {
          setActiveProposal(null);
          setIsViewing(false);
        }

        setFreelancerDetailsProposal(null);
        toast.success(`Proposal rejected for ${invitee.name || "freelancer"}.`);
        await fetchProposals();
      } catch (error) {
        console.error("Failed to unsend proposal:", error);
        toast.error(error?.message || "Unable to unsend proposal right now.");
      } finally {
        setUnsendingProposalId(null);
      }
    },
    [activeProposal?.id, authFetch, fetchProposals],
  );

  const handleAcceptApplication = useCallback(
    async (proposal) => {
      if (!proposal?.id) {
        toast.error("Invalid proposal reference.");
        return;
      }
      
      setAcceptingProposalId(proposal.id);
      try {
        const response = await authFetch(`/proposals/${proposal.id}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "ACCEPTED" }),
        });
        
        const payload = await response.json().catch(() => null);
        
        if (!response.ok) {
          throw new Error(payload?.message || "Failed to accept application.");
        }
        
        if (proposal.projectId) {
          await authFetch(`/projects/${proposal.projectId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "AWAITING_PAYMENT" }),
          });
        }
        
        toast.success("Freelancer application accepted!");
        await fetchProposals();
      } catch (error) {
        toast.error(error?.message || "Unable to accept application right now.");
      } finally {
        setAcceptingProposalId(null);
      }
    },
    [authFetch, fetchProposals]
  );

  const handleRejectApplication = useCallback(
    async (proposal) => {
      if (!proposal?.id) {
        toast.error("Invalid proposal reference.");
        return;
      }
      
      setRejectingProposalId(proposal.id);
      try {
        const response = await authFetch(`/proposals/${proposal.id}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "REJECTED" }),
        });
        
        const payload = await response.json().catch(() => null);
        
        if (!response.ok) {
          throw new Error(payload?.message || "Failed to reject application.");
        }
        
        toast.success("Freelancer application rejected.");
        await fetchProposals();
      } catch (error) {
        toast.error(error?.message || "Unable to reject application right now.");
      } finally {
        setRejectingProposalId(null);
      }
    },
    [authFetch, fetchProposals]
  );

  const handleApproveAndPay = useCallback(
    async (proposal) => {
      if (!proposal?.projectId) {
        toast.error("Project reference missing for this proposal.");
        return;
      }

      setProcessingPaymentProposalId(proposal.id);

      try {
        const orderRes = await authFetch(`/projects/${proposal.projectId}/pay-upfront/order`, {
          method: "POST",
        });
        const orderPayload = await orderRes.json().catch(() => null);

        if (!orderRes.ok) {
          if (orderRes.status === 503) {
            const fallbackRes = await authFetch(`/projects/${proposal.projectId}/pay-upfront`, {
              method: "POST",
            });
            const fallbackPayload = await fallbackRes.json().catch(() => null);
            if (!fallbackRes.ok) {
              throw new Error(fallbackPayload?.message || "Payment failed.");
            }
            toast.success(
              fallbackPayload?.data?.message ||
                "Payment completed. Project is now active.",
            );
            showProjectManagerWelcome(fallbackPayload?.data?.assignedManager);
            await fetchProposals();
            return true;
          }

          throw new Error(orderPayload?.message || "Unable to start payment.");
        }

        const orderData = orderPayload?.data || {};
        const paymentProof = await openRazorpayCheckout({
          key: orderData.key,
          amountPaise: orderData.amountPaise,
          currency: orderData.currency || "INR",
          orderId: orderData.orderId,
          description: `Upfront payment for ${orderData.projectTitle || "project"}`,
          prefill: {
            email: user?.email || "",
            name: user?.fullName || "",
            contact: user?.phone || user?.phoneNumber || "",
          },
          notes: {
            projectId: orderData.projectId,
          },
        });

        const verifyRes = await authFetch(`/projects/${proposal.projectId}/pay-upfront/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...paymentProof, ...getMetaBrowserContext() }),
        });
        const verifyPayload = await verifyRes.json().catch(() => null);

        if (!verifyRes.ok) {
          throw new Error(verifyPayload?.message || "Payment verification failed.");
        }

        trackPurchaseFromVerifyResponse(verifyPayload?.data);

        toast.success(
          verifyPayload?.data?.message || "Payment completed. Project is now active.",
        );
        showProjectManagerWelcome(verifyPayload?.data?.assignedManager);
        await fetchProposals();
        return true;
      } catch (error) {
        console.error("Failed to approve and pay:", error);
        toast.error(error?.message || "Payment failed. Please try again.");
        return false;
      } finally {
        setProcessingPaymentProposalId(null);
      }
    },
    [authFetch, fetchProposals, user],
  );


  const openPaymentDialog = useCallback((proposal) => {
    if (!proposal?.projectId) {
      toast.error("Project reference missing for this proposal.");
      return;
    }
    setPaymentDialogProposal(proposal);
  }, []);

  const handlePaymentDialogOpenChange = useCallback((open) => {
    if (!open && !processingPaymentProposalId) {
      setPaymentDialogProposal(null);
    }
  }, [processingPaymentProposalId]);

  // "Pay & Start": first installment -> project becomes active and its chat
  // (client, expert and project manager) opens.
  const handlePayAndStart = useCallback(
    async (proposal) => {
      const target = proposal || paymentDialogProposal;
      if (!target?.projectId || processingPaymentProposalId) return;
      const paid = await handleApproveAndPay(target);
      if (paid) {
        setPaymentDialogProposal(null);
        navigate(`/client/messages?projectId=${encodeURIComponent(target.projectId)}`);
      }
    },
    [handleApproveAndPay, navigate, paymentDialogProposal, processingPaymentProposalId],
  );

  const handleHireQuote = useCallback((invitee, parentProposal = null) => {
    if (!invitee?.proposalId) return;
    setHireCandidate({ invitee, proposal: parentProposal });
  }, []);

  const handleHireDialogOpenChange = useCallback((open) => {
    if (!open && !hiringProposalId) {
      setHireCandidate(null);
    }
  }, [hiringProposalId]);

  const confirmHireQuote = useCallback(async () => {
    const invitee = hireCandidate?.invitee;
    if (!invitee?.proposalId || hiringProposalId) return;

    setHiringProposalId(invitee.proposalId);
    try {
      const response = await authFetch(`/proposals/${invitee.proposalId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACCEPTED" }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || "Unable to hire this expert right now.");
      }

      const parent = hireCandidate?.proposal || {};
      // A 20% already paid on WhatsApp is applied at hire time (backend whatsapp-agent/sales/payments.js),
      // so the hired project already has spent > 0: no Pay & Start then.
      const hiredProjectId = invitee.projectId || parent.projectId || payload?.data?.projectId;
      let alreadyPaid = Number(payload?.data?.project?.spent || 0) > 0;
      if (!alreadyPaid && hiredProjectId) {
        try {
          const projectRes = await authFetch(`/projects/${hiredProjectId}`, { suppressToast: true });
          const projectPayload = projectRes.ok ? await projectRes.json().catch(() => null) : null;
          alreadyPaid = Number(projectPayload?.data?.spent || 0) > 0;
        } catch {
          alreadyPaid = false;
        }
      }
      setHireCandidate(null);
      setFreelancerDetailsProposal(null);
      await fetchProposals({ suppressToast: true });
      if (alreadyPaid) {
        toast.success("Already paid on WhatsApp. Your project has started.");
        return;
      }
      setPaymentDialogProposal({
        ...parent,
        id: invitee.proposalId,
        projectId: invitee.projectId || parent.projectId || payload?.data?.projectId,
        status: "accepted",
        requiresPayment: true,
        recipientName: invitee.name,
        clientPrice: invitee.clientPrice || parent.clientPrice || null,
        budget: invitee.clientPrice || parent.budget,
      });
    } catch (error) {
      toast.error(error?.message || "Unable to hire this expert right now.");
    } finally {
      setHiringProposalId(null);
    }
  }, [authFetch, fetchProposals, hireCandidate, hiringProposalId]);

  const handleOpenProposal = useCallback(
    async (proposal) => {
      setIsViewing(true);
      setActiveProposal(proposal);

      if (proposal?.isLocalDraft || !proposal?.id) {
        setIsLoadingProposal(false);
        return;
      }

      try {
        setIsLoadingProposal(true);
        const response = await authFetch(`/proposals/${proposal.id}`);
        const payload = await response.json().catch(() => null);
        const mapped = payload?.data ? mapApiProposal(payload.data) : null;
        if (mapped) {
          setActiveProposal(mapped);
          setProposals((prev) =>
            prev.map((item) => (item.id === mapped.id ? mapped : item)),
          );
        }
      } catch (error) {
        console.error("Failed to load details", error);
      } finally {
        setIsLoadingProposal(false);
      }
    },
    [authFetch],
  );

  const handleEditableProposalDraftChange = useCallback((field, value) => {
    setEditableProposalDraft((current) => ({
      ...current,
      [field]: value,
    }));
  }, []);

  const handleDynamicFieldChange = useCallback((fieldKey, value) => {
    setEditableProposalDraft((current) => {
      const currentFields = current.fields || {};
      return {
        ...current,
        fields: {
          ...currentFields,
          [fieldKey]: value,
        },
      };
    });
  }, []);

  const handleDynamicSectionChange = useCallback((sectionTitle, value) => {
    setEditableProposalDraft((current) => {
      const currentSections = current.sections || [];
      const sectionIndex = currentSections.findIndex((s) => s.title === sectionTitle);

      let nextSections = [...currentSections];
      if (sectionIndex >= 0) {
        nextSections[sectionIndex] = {
          ...nextSections[sectionIndex],
          lines: [value],
          list: [],
        };
      } else {
        nextSections.push({
          key: sectionTitle.toLowerCase().replace(/\s+/g, "-"),
          title: sectionTitle,
          lines: [value],
          list: [],
        });
      }

      return {
        ...current,
        sections: nextSections,
      };
    });
  }, []);

  const handleSaveProposalChanges = useCallback(async () => {
    if (!activeProposal || isSavingProposal) return;

    // First generate the markdown from the dynamic fields and sections
    const nextContent = buildMarkdownFromParsedContent({
      fields: editableProposalDraft.fields || {},
      sections: editableProposalDraft.sections || [],
    });

    // We can extract basic fields for the object payload if needed for searching/filtering
    const clientNameFallback = getDisplayName(user);
    const nextTitle = String(editableProposalDraft?.fields?.projectTitle || editableProposalDraft?.title || "").trim();
    const nextBusinessName = String(editableProposalDraft?.fields?.businessName || editableProposalDraft?.businessName || "").trim();
    const nextClientName = String(editableProposalDraft?.fields?.clientName || editableProposalDraft?.clientName || "").trim() || clientNameFallback;
    const nextService = String(editableProposalDraft?.fields?.serviceType || editableProposalDraft?.service || "").trim();
    const nextBudget = String(editableProposalDraft?.fields?.budget || editableProposalDraft?.budget || "").trim();
    const nextTimeline = String(editableProposalDraft?.fields?.launchTimeline || editableProposalDraft?.timeline || "").trim();

    if (!nextTitle) {
      toast.error("Proposal title cannot be empty.");
      return;
    }

    setIsSavingProposal(true);

    try {
      const now = new Date().toISOString();
      const storageKeys = getProposalStorageKeys(user?.id);
      const { proposals: savedProposals, activeId } = loadSavedProposalsFromStorage(user?.id);
      const draftGroupKey = getProposalDraftGroupKey(activeProposal);
      const nextProposalContext = buildUpdatedProposalContext(
        activeProposal.proposalContext,
        {
          ...editableProposalDraft,
          clientName: nextClientName,
        },
        clientNameFallback,
      );
      const localDraftPayload = {
        id:
          activeProposal.isLocalDraft
            ? activeProposal.id
            : `saved-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        ownerId: user?.id || null,
        projectTitle: nextTitle,
        title: nextTitle,
        businessName: nextBusinessName,
        clientName: nextClientName,
        service: nextService || resolveProposalServiceLabel(activeProposal),
        serviceKey:
          nextService || activeProposal.serviceKey || resolveProposalServiceLabel(activeProposal),
        summary: nextContent,
        content: nextContent,
        proposalContent: nextContent,
        budget: nextBudget,
        timeline: nextTimeline,
        recipientName: activeProposal.recipientName || "Not assigned",
        recipientId: activeProposal.recipientId || "LOCAL_DRAFT",
        freelancerId: activeProposal.freelancerId || null,
        avatar: activeProposal.avatar || "",
        projectId: activeProposal.projectId || activeProposal.syncedProjectId || null,
        syncedProjectId: activeProposal.syncedProjectId || activeProposal.projectId || null,
        syncedAt: activeProposal.syncedAt || null,
        proposalContext: nextProposalContext,
        createdAt: activeProposal.createdAt || now,
        updatedAt: now,
      };

      let nextActiveId = localDraftPayload.id;
      let hasMatchedSavedDraft = false;

      const updatedSavedProposals = savedProposals.map((savedProposal) => {
        const isSameDraft =
          savedProposal.id === activeProposal.id ||
          getProposalDraftGroupKey(savedProposal) === draftGroupKey;

        if (!isSameDraft) return savedProposal;

        hasMatchedSavedDraft = true;
        nextActiveId = savedProposal.id || localDraftPayload.id;

        return {
          ...savedProposal,
          ...localDraftPayload,
          id: savedProposal.id || localDraftPayload.id,
          createdAt: savedProposal.createdAt || localDraftPayload.createdAt,
        };
      });

      const nextSavedProposals = hasMatchedSavedDraft
        ? updatedSavedProposals
        : [...updatedSavedProposals, localDraftPayload];

      const resolvedActiveId = resolveActiveProposalId(
        nextSavedProposals,
        nextActiveId,
        activeId,
      );

      persistSavedProposalsToStorage(nextSavedProposals, resolvedActiveId, storageKeys);

      const savedDraftRecord =
        nextSavedProposals.find((proposal) => proposal.id === resolvedActiveId) ||
        nextSavedProposals.find(
          (proposal) => getProposalDraftGroupKey(proposal) === draftGroupKey,
        ) ||
        localDraftPayload;

      const mappedLocalDraft = mapLocalDraftProposal(savedDraftRecord);

      setProposals((current) => {
        let didReplaceDraft = false;

        const next = current.map((entry) => {
          const isSameDraft =
            getProposalDraftGroupKey(entry) === draftGroupKey &&
            (entry.isLocalDraft || entry.status === "draft");

          if (!isSameDraft) return entry;

          didReplaceDraft = true;
          return {
            ...entry,
            ...mappedLocalDraft,
          };
        });

        if (!didReplaceDraft) {
          next.push(mappedLocalDraft);
        }

        return next;
      });

      setSelectedProposalForSend((current) =>
        current && getProposalDraftGroupKey(current) === draftGroupKey
          ? {
              ...current,
              ...mappedLocalDraft,
              sentFreelancers: current.sentFreelancers,
            }
          : current,
      );

      setActiveProposal((current) =>
        current
          ? {
              ...current,
              ...mappedLocalDraft,
              sentFreelancers: current.sentFreelancers,
            }
          : current,
      );

      const linkedProjectId =
        activeProposal?.syncedProjectId || activeProposal?.projectId || null;
      const nextBudgetValue = parseProposalBudgetValue(nextBudget);
      const syncTasks = [];

      if (linkedProjectId) {
        syncTasks.push(
          (async () => {
            const response = await authFetch(`/projects/${linkedProjectId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: nextTitle,
                description: nextContent,
                proposalContent: nextContent,
                proposalContext: nextProposalContext,
                ...(nextBudget ? { budget: nextBudgetValue } : {}),
                serviceKey:
                  activeProposal.serviceKey || resolveProposalServiceLabel(activeProposal),
              }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
              throw new Error(payload?.message || "Failed to sync project details.");
            }
            return payload?.data || null;
          })(),
        );
      } else if (activeProposal?.isLocalDraft) {
        syncTasks.push(
          (async () => {
            const response = await authFetch("/projects", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ...buildProjectDraftPayload({
                  ...activeProposal,
                  budget: nextBudget,
                  proposalContent: nextContent,
                  content: nextContent,
                  summary: nextContent,
                  timeline: nextTimeline,
                  serviceKey:
                    activeProposal.serviceKey || resolveProposalServiceLabel(activeProposal),
                  proposalContext: nextProposalContext,
                  title: nextTitle,
                  projectTitle: nextTitle,
                }),
                title: nextTitle,
                description: nextContent,
                proposalContent: nextContent,
                status: "DRAFT",
              }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
              throw new Error(payload?.message || "Failed to create draft project.");
            }

            const createdProject =
              payload?.data?.project ||
              payload?.data ||
              null;

            if (createdProject?.id) {
              updateProposalProjectReference(
                localDraftPayload,
                createdProject.id,
                String(createdProject.status || "DRAFT").toUpperCase(),
              );
            }

            return createdProject;
          })(),
        );
      }

      if (!activeProposal?.isLocalDraft && activeProposal?.id) {
        syncTasks.push(
          (async () => {
            const response = await authFetch(`/proposals/${activeProposal.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                coverLetter: nextContent,
                ...(nextBudget ? { amount: nextBudgetValue } : {}),
              }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok) {
              throw new Error(payload?.message || "Failed to sync proposal details.");
            }
            return payload?.data ? mapApiProposal(payload.data) : null;
          })(),
        );
      }

      let hasSyncFailure = false;
      if (syncTasks.length > 0) {
        const syncResults = await Promise.allSettled(syncTasks);
        hasSyncFailure = syncResults.some((result) => result.status === "rejected");
        
        // Find if a project was created and update activeProposal
        const createdProjectResult = syncResults.find(
          (result) => result.status === "fulfilled" && result.value?.id && activeProposal?.isLocalDraft
        );
        
        if (createdProjectResult) {
          const createdProject = createdProjectResult.value;
          setActiveProposal((current) => current ? {
            ...current,
            projectId: createdProject.id,
            syncedProjectId: createdProject.id,
            projectStatus: String(createdProject.status || "DRAFT").toUpperCase(),
          } : current);
        }
      }

      setIsEditingProposal(false);
      await fetchProposals();

      if (hasSyncFailure) {
        toast.error("Proposal saved locally, but some database updates failed.");
        return;
      }

      toast.success("Proposal updated.");
    } catch (error) {
      console.error("Failed to save proposal changes:", error);
      toast.error(error?.message || "Failed to save proposal changes.");
    } finally {
      setIsSavingProposal(false);
    }
  }, [
    activeProposal,
    authFetch,
    buildProjectDraftPayload,
    editableProposalDraft,
    fetchProposals,
    isSavingProposal,
    updateProposalProjectReference,
    user,
  ]);

  const sendProposalToFreelancer = useCallback(
    async (freelancer) => {
      const proposal = selectedProposalForSend;
      if (!proposal || !freelancer) return;

      setSendingProposalId(proposal.id);
      setSendingFreelancerId(freelancer.id);

      try {
        const normalizedBudget = parseProposalBudgetValue(proposal.budget);
        const sourceProjectId = proposal?.syncedProjectId || proposal?.projectId || null;
        const currentProjectStatus = String(proposal?.projectStatus || "").toLowerCase();
        const projectProposalContext =
          proposal.proposalContext &&
          typeof proposal.proposalContext === "object" &&
          !Array.isArray(proposal.proposalContext)
            ? proposal.proposalContext
            : undefined;

        const buildProjectPayload = () => ({
          title: resolveProposalTitle(proposal),
          description: proposal.summary || proposal.content || "",
          proposalContent:
            proposal.proposalContent ||
            proposal.content ||
            proposal.summary ||
            "",
          budget: normalizedBudget,
          timeline: proposal.timeline || "1 month",
          serviceKey: proposal.serviceKey || resolveProposalServiceLabel(proposal),
          status: proposal.projectStatus || "DRAFT",
          ...(projectProposalContext ? { proposalContext: projectProposalContext } : {}),
        });

        const hasExistingProposalForFreelancer = proposals.some((entry) => {
          if (!entry?.freelancerId || !entry?.projectId) return false;
          if (String(entry.projectId) !== String(sourceProjectId)) return false;
          if (String(entry.freelancerId) !== String(freelancer.id)) return false;
          return PROPOSAL_BLOCKED_STATUSES.has(String(entry.status || "").toLowerCase());
        });

        if (hasExistingProposalForFreelancer) {
          throw new Error("You already sent this proposal to this freelancer.");
        }

        if (CLOSED_PROJECT_STATUSES.has(currentProjectStatus)) {
          throw new Error("This project is already completed or paused.");
        }

        let project = sourceProjectId
          ? {
              id: sourceProjectId,
              status: proposal.projectStatus || "OPEN",
            }
          : null;

        if (sourceProjectId && DRAFT_PROJECT_STATUSES.has(currentProjectStatus)) {
          const publishRes = await authFetch(`/projects/${sourceProjectId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildProjectPayload()),
          });

          const publishPayload = await publishRes.json().catch(() => null);
          if (!publishRes.ok) {
            throw new Error("Failed to publish project before sending proposal.");
          }

          project =
            publishPayload?.data?.project ||
            publishPayload?.data || {
              id: sourceProjectId,
              status: proposal.projectStatus || "DRAFT",
            };
        }

        if (!project?.id) {
          const projectRes = await authFetch("/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildProjectPayload()),
          });

          const projectPayload = await projectRes.json().catch(() => null);
          if (!projectRes.ok) {
            throw new Error(projectPayload?.message || "Failed to create project.");
          }

          project =
            projectPayload?.data?.project ||
            projectPayload?.data || {
              id: null,
              status: proposal.projectStatus || "DRAFT",
            };
        }

        if (!project?.id) {
          throw new Error("Could not resolve project for this proposal.");
        }

        updateProposalProjectReference(
          proposal,
          project.id,
          String(project.status || "OPEN").toUpperCase(),
        );
        const syncedAt = new Date().toISOString();

        // Same service as "Get Quotes" (quote pricing, max 5 open invites, no duplicates);
        // only the recipient is the freelancer the client chose.
        const sendRes = await authFetch(
          `/projects/${encodeURIComponent(project.id)}/send-to-freelancers`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ freelancerIds: [freelancer.id] }),
            suppressToast: true,
          },
        );

        const sendPayload = await sendRes.json().catch(() => null);
        if (!sendRes.ok) {
          throw new Error(sendPayload?.message || "Failed to send proposal.");
        }

        const sendResult = sendPayload?.data || {};
        const sentProposal = (Array.isArray(sendResult.sentProposals) ? sendResult.sentProposals : []).find(
          (entry) => String(entry?.freelancerId) === String(freelancer.id),
        );
        if (!sentProposal?.id) {
          throw new Error(
            sendResult.alreadyHired
              ? "You already hired a freelancer for this project."
              : sendResult.limitReached
                ? "This proposal is already with 5 freelancers, the most at one time. Wait for their quotes before inviting more."
                : "This freelancer already has your proposal, or can't take new work right now.",
          );
        }
        const normalizedProjectStatus = String(sendResult.status || project.status || "OPEN").toUpperCase();

        const optimisticProposal = sentProposal?.id
          ? mapApiProposal({
              id: sentProposal.id,
              status: "PENDING",
              projectId: project.id,
              freelancerId: freelancer.id,
              amount: normalizedBudget,
              timeline: proposal.timeline || "1 month",
              summary: proposal.summary || proposal.content || "",
              content: proposal.content || proposal.summary || "",
              serviceKey: proposal.serviceKey || resolveProposalServiceLabel(proposal),
              serviceType:
                proposal.serviceType ||
                proposal.service ||
                resolveProposalServiceLabel(proposal),
              proposalContext: projectProposalContext || proposal.proposalContext || null,
              project: {
                id: project.id,
                title: resolveProposalTitle(proposal),
                description: proposal.summary || proposal.content || "",
                budget: normalizedBudget,
                timeline: proposal.timeline || "1 month",
                status: String(project.status || "DRAFT").toUpperCase(),
                serviceKey: proposal.serviceKey || resolveProposalServiceLabel(proposal),
                serviceType:
                  proposal.serviceType ||
                  proposal.service ||
                  resolveProposalServiceLabel(proposal),
              },
              freelancer: {
                id: freelancer.id,
                fullName: freelancer.fullName || freelancer.name || "Freelancer",
                avatar: freelancer.avatar || "",
              },
            })
          : null;

        deleteLocalDraftProposal(proposal.id, user?.id);
        setProposals((current) => {
          const next = current.filter((entry) => entry.id !== proposal.id);
          return optimisticProposal ? [optimisticProposal, ...next] : next;
        });
        setSelectedProposalForSend((current) =>
          current?.id === proposal.id
            ? {
                ...current,
                projectId: project.id,
                syncedProjectId: project.id,
                projectStatus: normalizedProjectStatus,
                syncedAt,
                project: {
                  ...(current.project && typeof current.project === "object"
                    ? current.project
                    : {}),
                  id: project.id,
                  status: normalizedProjectStatus,
                  title: resolveProposalTitle(proposal),
                  description: proposal.summary || proposal.content || "",
                  budget: normalizedBudget,
                  timeline: proposal.timeline || "1 month",
                },
              }
            : current,
        );
        setActiveProposal((current) =>
          current?.id === proposal.id && optimisticProposal ? optimisticProposal : current,
        );

        toast.success(`Proposal sent to ${freelancer.fullName || freelancer.name || "freelancer"}!`);

        void fetchProposals({ suppressToast: true });
        return true;
      } catch (error) {
        console.error("Failed to send proposal:", error);
        toast.error(error?.message || "Failed to send proposal. Please try again.");
        return false;
      } finally {
        setSendingProposalId(null);
        setSendingFreelancerId(null);
      }
    },
    [
      authFetch,
      fetchProposals,
      proposals,
      selectedProposalForSend,
      user?.id,
      updateProposalProjectReference,
    ],
  );

  const scopedProposals = useMemo(() => {
    if (!deepLinkProjectId) return proposals;
    return proposals.filter(
      (proposal) => String(proposal.projectId) === String(deepLinkProjectId),
    );
  }, [deepLinkProjectId, proposals]);

  const groupedBuckets = useMemo(() => {
    const acceptedProjectKeys = new Set(
      scopedProposals
        .filter((proposal) => proposal.status === "accepted" && proposal.projectId)
        .map((proposal) => String(proposal.projectId)),
    );
    const sentFreelancersByDraftKey = scopedProposals.reduce((acc, proposal) => {
      const proposalStatus = String(proposal?.status || "").toLowerCase();
      if (!PROPOSAL_BLOCKED_STATUSES.has(proposalStatus)) return acc;

      const draftKey = getProposalDraftGroupKey(proposal);
      const invitee = getProposalInvitee(proposal);
      if (!draftKey || !invitee) return acc;

      const current = acc.get(draftKey) || [];
      if (current.some((entry) => entry.id === invitee.id)) return acc;

      acc.set(draftKey, [...current, invitee]);
      return acc;
    }, new Map());

    const draftIndexes = new Map();
    const pendingIndexes = new Map();
    const groupedBuckets = { draft: [], pending: [], applications: [], rejected: [] };

    const pushDraftOnce = (proposal, options = {}) => {
      const draftKey = getProposalDraftGroupKey(proposal);
      const sentFreelancers = sentFreelancersByDraftKey.get(draftKey) || [];
      const nextDraft =
        sentFreelancers.length > 0
          ? { ...proposal, sentFreelancers }
          : proposal;

      if (draftIndexes.has(draftKey)) {
        if (options.preferSavedDraft) {
          groupedBuckets.draft[draftIndexes.get(draftKey)] = nextDraft;
        }
        return;
      }

      draftIndexes.set(draftKey, groupedBuckets.draft.length);
      groupedBuckets.draft.push(nextDraft);
    };

    const pushPendingOnce = (proposal) => {
      const draftKey = getProposalDraftGroupKey(proposal);
      const sentFreelancers = sentFreelancersByDraftKey.get(draftKey) || [];
      const hasPendingInvite = sentFreelancers.some(
        (invitee) => String(invitee?.status || "").toLowerCase() === "pending",
      );
      const nextPending =
        sentFreelancers.length > 0
          ? {
              ...proposal,
              sentFreelancers,
              status: hasPendingInvite ? "pending" : proposal.status,
              isGroupedPending: sentFreelancers.length > 1,
            }
          : proposal;

      if (pendingIndexes.has(draftKey)) {
        const currentIndex = pendingIndexes.get(draftKey);
        const currentProposal = groupedBuckets.pending[currentIndex];
        const mergedInvitees = mergeInviteeCollections(
          currentProposal?.sentFreelancers,
          nextPending.sentFreelancers,
        );
        const status =
          currentProposal?.status === "pending" || nextPending.status === "pending"
            ? "pending"
            : currentProposal?.status || nextPending.status;

        groupedBuckets.pending[currentIndex] = {
          ...(currentProposal?.status === "pending" ? currentProposal : nextPending),
          sentFreelancers: mergedInvitees,
          status,
          isGroupedPending: mergedInvitees.length > 1,
        };
        return;
      }

      pendingIndexes.set(draftKey, groupedBuckets.pending.length);
      groupedBuckets.pending.push(nextPending);
    };

    scopedProposals.forEach((proposal) => {
      const projectKey = proposal.projectId ? String(proposal.projectId) : null;
      const hasAcceptedProposal = projectKey
        ? acceptedProjectKeys.has(projectKey)
        : false;
      const draftKey = getProposalDraftGroupKey(proposal);
      const hasSentFreelancersForDraft =
        draftKey && (sentFreelancersByDraftKey.get(draftKey) || []).length > 0;

      if (proposal.status === "accepted") {
        // Hired but not paid yet: still a proposal, shown with "Pay & Start".
        // Paid projects live on the Projects page only.
        if (proposal.requiresPayment) {
          groupedBuckets.pending.push(proposal);
        }
        return;
      }

      if (proposal.status === "draft") {
        const hasActiveProposalForProject =
          projectKey &&
          scopedProposals.some(
            (p) =>
              String(p.projectId) === projectKey &&
              PROPOSAL_BLOCKED_STATUSES.has(String(p.status || "").toLowerCase())
          );

        if (!hasAcceptedProposal && !hasSentFreelancersForDraft && !hasActiveProposalForProject) {
          pushDraftOnce(proposal, { preferSavedDraft: true });
        }
        return;
      }

      if (proposal.status === "pending" && proposal.coverLetter === "Applied from the marketplace.") {
        groupedBuckets.applications.push({
          ...proposal,
          isMarketplaceApplication: true,
        });
        return;
      }

      if (proposal.status === "rejected") {
        if (!shouldHideRejectedProposal(proposal)) {
          groupedBuckets.rejected.push(proposal);
        }
        return;
      }

      pushPendingOnce(proposal);
    });

    return groupedBuckets;
  }, [scopedProposals]);

  const grouped = useMemo(
    () => ({
      draft: (groupedBuckets.draft || []).map((proposal) => ({
        ...proposal,
        canIncreaseBudget: isProposalEligibleForBudgetIncrease(proposal, proposals),
      })),
      pending: (groupedBuckets.pending || []).map((proposal) => ({
        ...proposal,
        canIncreaseBudget: isProposalEligibleForBudgetIncrease(proposal, proposals),
      })),
      applications: (groupedBuckets.applications || []).map((proposal) => ({
        ...proposal,
      })),
      rejected: (groupedBuckets.rejected || []).map((proposal) => ({
        ...proposal,
        canIncreaseBudget: isProposalEligibleForBudgetIncrease(proposal, proposals),
      })),
    }),
    [groupedBuckets, proposals],
  );

  const proposalForFreelancerSelection = useMemo(() => {
    if (!selectedProposalForSend) return null;

    return {
      ...selectedProposalForSend,
      projectTitle: resolveProposalTitle(selectedProposalForSend),
      title: resolveProposalTitle(selectedProposalForSend),
      summary:
        selectedProposalForSend.summary || selectedProposalForSend.content || "",
      content:
        selectedProposalForSend.content || selectedProposalForSend.summary || "",
      service: resolveProposalServiceLabel(selectedProposalForSend),
      serviceKey:
        selectedProposalForSend.serviceKey ||
        resolveProposalServiceLabel(selectedProposalForSend),
      syncedProjectId:
        selectedProposalForSend.syncedProjectId ||
        selectedProposalForSend.projectId ||
        null,
      projectId:
        selectedProposalForSend.projectId ||
        selectedProposalForSend.syncedProjectId ||
        null,
    };
  }, [selectedProposalForSend]);

  const projectRequiredSkills = useMemo(() => {
    const targetProposal = showFreelancerSelect 
      ? proposalForFreelancerSelection 
      : freelancerDetailsProposal;
    if (!targetProposal) return [];
    return extractProjectRequiredSkills(targetProposal || {});
  }, [proposalForFreelancerSelection, freelancerDetailsProposal, showFreelancerSelect]);

  const rankedSuggestedFreelancers = useMemo(() => {
    if (!showFreelancerSelect) return [];
    return Array.isArray(suggestedFreelancers) ? suggestedFreelancers : [];
  }, [showFreelancerSelect, suggestedFreelancers]);

  const freelancerSelectionData = useMemo(() => {
    if (!showFreelancerSelect) {
      return {
        totalRanked: 0,
        invitedCount: 0,
        available: [],
      };
    }

    const sourceProjectId =
      proposalForFreelancerSelection?.syncedProjectId ||
      proposalForFreelancerSelection?.projectId ||
      null;
    const alreadyInvitedIds = new Set();

    if (sourceProjectId) {
      proposals.forEach((proposal) => {
        if (String(proposal.projectId) !== String(sourceProjectId)) return;
        const status = String(proposal.status || "").toLowerCase();
        if (proposal.freelancerId && PROPOSAL_BLOCKED_STATUSES.has(status)) {
          alreadyInvitedIds.add(String(proposal.freelancerId));
        }
      });
    }

    const normalized = rankedSuggestedFreelancers.map((entry) =>
      normalizeFreelancerCardData(entry),
    );

    const available = normalized.filter((freelancer) => {
      if (!freelancer || !freelancer.id) return false;
      if (alreadyInvitedIds.has(String(freelancer.id))) return false;
      if (!isFreelancerOpenToWork(freelancer)) return false;
      return true;
    });

    console.log("[DEBUG] freelancerSelectionData", {
      sourceProjectId,
      proposalsCount: proposals.length,
      alreadyInvitedIds: Array.from(alreadyInvitedIds),
      normalizedCount: normalized.length,
      availableCount: available.length,
      firstMissingFreelancer: normalized.find(f => !available.some(a => a.id === f.id)),
      rankedSuggestedFreelancersCount: rankedSuggestedFreelancers.length,
      suggestedFreelancersCount: suggestedFreelancers.length,
    });

    return {
      totalRanked: normalized.length,
      invitedCount: alreadyInvitedIds.size,
      invitedIds: alreadyInvitedIds,
      available,
    };
  }, [
    proposalForFreelancerSelection?.projectId,
    proposalForFreelancerSelection?.syncedProjectId,
    proposals,
    rankedSuggestedFreelancers,
    showFreelancerSelect,
  ]);

  useEffect(() => {
    if (!showFreelancerSelect || !import.meta.env?.DEV) return;

    const sourceProjectId =
      proposalForFreelancerSelection?.syncedProjectId ||
      proposalForFreelancerSelection?.projectId ||
      null;
    const normalized = rankedSuggestedFreelancers.map((entry) =>
      normalizeFreelancerCardData(entry),
    );
    const blockedByInvite = normalized.filter((freelancer) => {
      if (!sourceProjectId) return false;
      return proposals.some((proposal) => {
        if (String(proposal.projectId) !== String(sourceProjectId)) return false;
        const status = String(proposal.status || "").toLowerCase();
        return (
          proposal.freelancerId &&
          String(proposal.freelancerId) === String(freelancer.id) &&
          PROPOSAL_BLOCKED_STATUSES.has(status)
        );
      });
    });
    const blockedByAvailability = normalized.filter(
      (freelancer) =>
        !blockedByInvite.some((entry) => entry.id === freelancer.id) &&
        !isFreelancerOpenToWork(freelancer),
    );

    console.info("[Proposal Match Popup][Client Filters]", {
      proposalId:
        proposalForFreelancerSelection?.id ||
        proposalForFreelancerSelection?.projectId ||
        proposalForFreelancerSelection?.syncedProjectId ||
        null,
      totalFetched: normalized.length,
      blockedAlreadyInvited: blockedByInvite.length,
      blockedClosedToWork: blockedByAvailability.length,
      availableAfterClientFilters: freelancerSelectionData.available.length,
      invitedIds: blockedByInvite.map((freelancer) => freelancer.id),
      closedToWorkIds: blockedByAvailability.map((freelancer) => freelancer.id),
    });
  }, [
    freelancerSelectionData.available.length,
    proposalForFreelancerSelection?.id,
    proposalForFreelancerSelection?.projectId,
    proposalForFreelancerSelection?.syncedProjectId,
    proposals,
    rankedSuggestedFreelancers,
    showFreelancerSelect,
  ]);

  // Typing a name also searches every freelancer on Catalance, so the client can
  // invite someone the matcher did not rank for this proposal.
  useEffect(() => {
    const query = String(freelancerSearch || "").trim();
    if (!showFreelancerSelect || !user?.id || query.length < MIN_FREELANCER_NAME_SEARCH_LENGTH) {
      setFreelancerNameSearch((current) =>
        current.query || current.results.length > 0 ? { query: "", results: [] } : current,
      );
      setIsSearchingFreelancers(false);
      return undefined;
    }

    let isCurrent = true;
    setIsSearchingFreelancers(true);
    const timer = setTimeout(async () => {
      let results = [];
      try {
        const response = await authFetch(
          `/users/freelancers/search?q=${encodeURIComponent(query)}`,
          { suppressToast: true },
        );
        const payload = await response.json().catch(() => null);
        if (response.ok && Array.isArray(payload?.data)) {
          results = payload.data;
        }
      } catch {
        results = [];
      }
      if (!isCurrent) return;
      setFreelancerNameSearch({ query, results });
      setIsSearchingFreelancers(false);
    }, 350);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [authFetch, freelancerSearch, showFreelancerSelect, user?.id]);

  const filteredFreelancers = useMemo(() => {
    if (!showFreelancerSelect) return [];

    const rawQuery = String(freelancerSearch || "").trim();
    const query = rawQuery.toLowerCase();
    if (!query) return freelancerSelectionData.available;

    const matchedResults = freelancerSelectionData.available.filter((freelancer) => {
      const searchable = [
        freelancer.fullName,
        freelancer.name,
        freelancer.role,
        freelancer.cleanBio,
        ...(Array.isArray(freelancer.skills) ? freelancer.skills : []),
        ...(Array.isArray(freelancer.matchedSkills) ? freelancer.matchedSkills : []),
        ...(Array.isArray(freelancer.matchHighlights) ? freelancer.matchHighlights : []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchable.includes(query);
    });

    // Results of an older search must not show under a newer query.
    if (freelancerNameSearch.query !== rawQuery) return matchedResults;

    const shownIds = new Set(matchedResults.map((freelancer) => String(freelancer.id)));
    const matchedById = new Map(
      freelancerSelectionData.available.map((freelancer) => [String(freelancer.id), freelancer]),
    );
    const invitedIds = freelancerSelectionData.invitedIds || new Set();
    const extraMatched = [];
    const otherFreelancers = [];

    freelancerNameSearch.results.forEach((result) => {
      const id = String(result?.id || "");
      if (!id || shownIds.has(id) || invitedIds.has(id) || id === String(user?.id || "")) return;
      shownIds.add(id);
      // A matched freelancer found by name keeps their match details.
      if (matchedById.has(id)) {
        extraMatched.push(matchedById.get(id));
        return;
      }
      otherFreelancers.push(normalizeFreelancerCardData({ ...result, isSearchResult: true }));
    });

    return [...matchedResults, ...extraMatched, ...otherFreelancers];
  }, [
    freelancerNameSearch,
    freelancerSearch,
    freelancerSelectionData.available,
    freelancerSelectionData.invitedIds,
    showFreelancerSelect,
    user?.id,
  ]);

  const bestMatchFreelancerIds = useMemo(() => {
    const proposalService =
      proposalForFreelancerSelection?.serviceKey ||
      proposalForFreelancerSelection?.serviceType ||
      proposalForFreelancerSelection?.service ||
      "";

    return resolveBestMatchFreelancerIds(
      freelancerSelectionData.available,
      proposalService,
    );
  }, [
    freelancerSelectionData.available,
    proposalForFreelancerSelection?.service,
    proposalForFreelancerSelection?.serviceKey,
    proposalForFreelancerSelection?.serviceType,
  ]);

  useEffect(() => {
    if (isLoading || hasHandledDeepLink) return;

    const tabByStatus = (status) => {
      if (status === "draft") return "draft";
      if (status === "rejected") return "rejected";
      return "pending";
    };

    const validTabs = new Set(["draft", "pending", "applications", "rejected"]);

    if (deepLinkDraftId || (!deepLinkProjectId && deepLinkAction === "send")) {
      const targetDraft =
        (deepLinkDraftId
          ? proposals.find(
              (proposal) => String(proposal.id) === String(deepLinkDraftId),
            )
          : null) || proposals.find((proposal) => proposal.status === "draft");

      setActiveTab(
        validTabs.has(deepLinkTab)
          ? deepLinkTab
          : tabByStatus(targetDraft?.status || "draft"),
      );

      if (targetDraft) {
        if (deepLinkAction === "send") {
          openFreelancerSelection(targetDraft);
        } else {
          handleOpenProposal(targetDraft);
        }
      }

      if (deepLinkDraftId || deepLinkAction) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete("action");
        nextParams.delete("draftId");
        setSearchParams(nextParams, { replace: true });
      }

      setHasHandledDeepLink(true);
      return;
    }

    if (!deepLinkProjectId) {
      if (grouped?.draft?.length === 0) {
        if (grouped?.pending?.length > 0) {
          setActiveTab("pending");
        } else if (grouped?.rejected?.length > 0) {
          setActiveTab("rejected");
        }
      }
      setHasHandledDeepLink(true);
      return;
    }

    const relatedProposals = proposals.filter(
      (proposal) => String(proposal.projectId) === String(deepLinkProjectId),
    );

    if (!relatedProposals.length) {
      setHasHandledDeepLink(true);
      return;
    }

    const inferredTab = tabByStatus(relatedProposals[0]?.status);
    const targetTab = validTabs.has(deepLinkTab) ? deepLinkTab : inferredTab;
    setActiveTab(targetTab);

    if (deepLinkAction === "view") {
      const proposalForTab =
        relatedProposals.find((proposal) => tabByStatus(proposal.status) === targetTab) ||
        relatedProposals[0];

      if (proposalForTab) {
        handleOpenProposal(proposalForTab);
      }

      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("action");
      setSearchParams(nextParams, { replace: true });
    }

    setHasHandledDeepLink(true);
  }, [
    deepLinkAction,
    deepLinkDraftId,
    deepLinkProjectId,
    deepLinkTab,
    grouped,
    handleOpenProposal,
    hasHandledDeepLink,
    isLoading,
    openFreelancerSelection,
    proposals,
    searchParams,
    setSearchParams,
  ]);

  const handleCancelProposalEditing = useCallback(() => {
    if (!activeProposal) {
      setIsEditingProposal(false);
      return;
    }

    setEditableProposalDraft(buildEditableProposalDraft(activeProposal, getDisplayName(user)));
    setIsEditingProposal(false);
  }, [activeProposal, user]);

  const handleProposalDialogOpenChange = useCallback((open) => {
    setIsViewing(open);
    if (!open) {
      setIsEditingProposal(false);
      setActiveProposal(null);
    }
  }, []);

  const handleFreelancerDetailsDialogOpenChange = useCallback((open) => {
    if (!open) setFreelancerDetailsProposal(null);
  }, []);

  const handleViewFreelancerProfile = useCallback(async (freelancer) => {
    setViewingFreelancer(freelancer);
    setShowFreelancerProfile(true);

    const targetFreelancerId = freelancer?.freelancerId || freelancer?.id || freelancer?.freelancer?.id;

    // Enrich with AI match data if available
    const matchedAiData = suggestedFreelancers?.find(
      m => (m.freelancerId || m.id) === targetFreelancerId
    );
    
    // Merge the AI data first so it's instantly available
    if (matchedAiData) {
      const normalizedMatch = normalizeFreelancerCardData(matchedAiData);
      setViewingFreelancer(prev => ({ ...normalizedMatch, ...prev, ...freelancer }));
    }

    if (targetFreelancerId) {
      try {
        const res = await authFetch(`/users/${targetFreelancerId}`);
        if (res.ok) {
          const payload = await res.json();
          const data = payload?.data || payload;
          setViewingFreelancer((prev) => ({ ...prev, ...data, id: targetFreelancerId, freelancerId: targetFreelancerId }));
        }
      } catch (err) {
        console.error("Failed to fetch freelancer details", err);
      }
    }
  }, [authFetch, suggestedFreelancers]);

  const handleFreelancerProfileOpenChange = useCallback((open) => {
    setShowFreelancerProfile(open);
  }, []);

  const startEditingProposal = useCallback(() => {
    setIsEditingProposal(true);
  }, []);

  const canIncreaseBudgetForActiveProposal = useMemo(
    () => isProposalEligibleForBudgetIncrease(activeProposal, proposals),
    [activeProposal, proposals],
  );

  const canOpenFreelancerSelectionForActiveProposal = useMemo(() => {
    if (!activeProposal || activeProposal?.requiresPayment) {
      return false;
    }

    const status = String(activeProposal?.status || "").toLowerCase();
    return status === "draft" || status === "pending" || status === "sent" || status === "quoted";
  }, [activeProposal]);

  const userState = useMemo(
    () => ({
      user,
      unreadCount,
    }),
    [unreadCount, user],
  );

  const proposalState = useMemo(
    () => ({
      proposals,
      activeProposal,
      activeTab,
      grouped,
      isLoading,
      isLoadingProposal,
      isEditingProposal,
      isSavingProposal,
      editableProposalDraft,
      canIncreaseBudgetForActiveProposal,
      canOpenFreelancerSelectionForActiveProposal,
      processingPaymentProposalId,
      sendingProposalId,
      acceptingProposalId,
      rejectingProposalId,
    }),
    [
      activeProposal,
      activeTab,
      canIncreaseBudgetForActiveProposal,
      canOpenFreelancerSelectionForActiveProposal,
      editableProposalDraft,
      grouped,
      isEditingProposal,
      isLoading,
      isLoadingProposal,
      isSavingProposal,
      processingPaymentProposalId,
      proposals,
      sendingProposalId,
      acceptingProposalId,
      rejectingProposalId,
    ],
  );

  const dialogState = useMemo(
    () => ({
      isViewing,
      ...budgetDialogState,
      freelancerDetailsProposal,
      showFreelancerSelect,
      showFreelancerProfile,
      viewingFreelancer,
      unsendingProposalId,
      hireCandidate,
      hiringProposalId,
      paymentDialogProposal,
    }),
    [
      hireCandidate,
      hiringProposalId,
      paymentDialogProposal,
      budgetDialogState,
      freelancerDetailsProposal,
      isViewing,
      showFreelancerProfile,
      showFreelancerSelect,
      unsendingProposalId,
      viewingFreelancer,
    ],
  );

  const freelancerState = useMemo(
    () => ({
      freelancerSearch,
      isFreelancersLoading,
      isFreelancerAiLoading,
      isSearchingFreelancers,
      freelancerFetchStatus,
      freelancerFetchError,
      proposalForFreelancerSelection,
      filteredFreelancers,
      freelancerSelectionData,
      bestMatchFreelancerIds,
      projectRequiredSkills,
      sendingFreelancerId,
    }),
    [
      bestMatchFreelancerIds,
      filteredFreelancers,
      freelancerFetchError,
      freelancerFetchStatus,
      freelancerSearch,
      freelancerSelectionData,
      isFreelancersLoading,
      isFreelancerAiLoading,
      isSearchingFreelancers,
      projectRequiredSkills,
      proposalForFreelancerSelection,
      sendingFreelancerId,
    ],
  );

  const actions = useMemo(
    () => ({
      setActiveTab,
      setShowFreelancerSelect,
      setFreelancerSearch,
      ...budgetDialogActions,
      openFreelancerSelection,
      openFreelancerPicker,
      handleDelete,
      handleOpenFreelancerDetails,
      handleUnsendProposalFromFreelancer,
      handleApproveAndPay: openPaymentDialog,
      handlePayAndStart,
      handlePaymentDialogOpenChange,
      handleHireQuote,
      handleHireDialogOpenChange,
      confirmHireQuote,
      handleAcceptApplication,
      handleRejectApplication,
      handleOpenProposal,
      handleEditableProposalDraftChange,
      handleDynamicFieldChange,
      handleDynamicSectionChange,
      handleSaveProposalChanges,
      handleCancelProposalEditing,
      sendProposalToFreelancer,
      handleProposalDialogOpenChange,
      handleFreelancerDetailsDialogOpenChange,
      handleViewFreelancerProfile,
      handleFreelancerProfileOpenChange,
      startEditingProposal,
      handleToggleMarketplaceStatus,
    }),
    [
      budgetDialogActions,
      openPaymentDialog,
      handlePayAndStart,
      handlePaymentDialogOpenChange,
      handleHireQuote,
      handleHireDialogOpenChange,
      confirmHireQuote,
      handleAcceptApplication,
      handleRejectApplication,
      handleCancelProposalEditing,
      handleDelete,
      handleEditableProposalDraftChange,
      handleFreelancerDetailsDialogOpenChange,
      handleFreelancerProfileOpenChange,
      handleOpenFreelancerDetails,
      handleOpenProposal,
      handleProposalDialogOpenChange,
      handleSaveProposalChanges,
      handleUnsendProposalFromFreelancer,
      handleViewFreelancerProfile,
      openFreelancerSelection,
      openFreelancerPicker,
      sendProposalToFreelancer,
      setActiveTab,
      setFreelancerSearch,
      setShowFreelancerSelect,
      startEditingProposal,
      handleToggleMarketplaceStatus,
    ],
  );

  const value = useMemo(
    () => ({
      userState,
      proposalState,
      dialogState,
      freelancerState,
      actions,
    }),
    [actions, dialogState, freelancerState, proposalState, userState],
  );

  return (
    <ClientProposalDataContext.Provider value={value}>
      {children}
      <AlertDialog open={Boolean(confirmState)} onOpenChange={(open) => !open && confirmState?.resolve(false)}>
        <AlertDialogContent className="border border-border bg-background text-foreground shadow-[0_28px_84px_-48px_rgba(0,0,0,0.4)] dark:shadow-[0_28px_84px_-48px_rgba(0,0,0,1)] sm:max-w-md rounded-[24px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-semibold text-foreground">
              {confirmState?.title || "Confirm Action"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm leading-6 text-muted-foreground">
              {confirmState?.message || "Are you sure you want to proceed? This action cannot be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0 mt-4">
            <AlertDialogCancel className="border border-border bg-background text-foreground hover:bg-muted hover:text-foreground dark:border-white/12 dark:bg-white/[0.03] dark:text-white dark:hover:bg-white/[0.06] dark:hover:text-white rounded-full">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirmState?.resolve(true)}
              className={cn(
                "rounded-full text-white",
                confirmState?.destructive !== false 
                  ? "bg-rose-500 hover:bg-rose-600 dark:bg-rose-600 dark:hover:bg-rose-700" 
                  : "bg-primary hover:bg-primary/90"
              )}
            >
              {confirmState?.action || "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ClientProposalDataContext.Provider>
  );
};
