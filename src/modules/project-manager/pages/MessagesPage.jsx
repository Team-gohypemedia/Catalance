import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import Send from "lucide-react/dist/esm/icons/send";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import CalendarIcon from "lucide-react/dist/esm/icons/calendar";
import Clock from "lucide-react/dist/esm/icons/clock";
import Search from "lucide-react/dist/esm/icons/search";
import MessageCircle from "lucide-react/dist/esm/icons/message-circle";
import User from "lucide-react/dist/esm/icons/user";
import Users from "lucide-react/dist/esm/icons/users";
import Briefcase from "lucide-react/dist/esm/icons/briefcase";
import Slash from "lucide-react/dist/esm/icons/slash";
import Eye from "lucide-react/dist/esm/icons/eye";
import Lock from "lucide-react/dist/esm/icons/lock";
import Paperclip from "lucide-react/dist/esm/icons/paperclip";
import FileText from "lucide-react/dist/esm/icons/file-text";
import ImageIcon from "lucide-react/dist/esm/icons/image";
import Download from "lucide-react/dist/esm/icons/download";
import X from "lucide-react/dist/esm/icons/x";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left";
import { useAuth } from "@/shared/context/AuthContext";
import { useNotifications } from "@/shared/context/NotificationContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { isNotFoundError } from "@/modules/project-manager/services/pm-extra-api";
import { pmChatApi } from "@/modules/project-manager/services/pm-chat-api";
import { ChatSummary } from "@/modules/project-manager/components/chat/ChatSummary";
import {
  CHAT_ATTENTION_FILTERS,
  CHAT_LIST_FILTERS,
  chatMessageScope,
  chatSenderLabel,
  cleanChatText,
  conversationPreview,
  formatWaitingTime,
  isTeamMessage,
  noReplyText,
  readChatCounts,
  withChatRowFields,
  withLoadedLastMessage,
} from "@/shared/lib/chat-labels";
import {
  CHAT_FILE_ACCEPT,
  checkChatFile,
  describeFileKind,
  formatFileSize,
  isImageAttachment,
  readMessageAttachment,
  sendProjectMessage,
  uploadChatFile,
} from "@/modules/project-manager/services/pm-files-api";
import {
  STATUS_DOT_CLASS,
  formatIstDate,
  formatIstDateTime,
  formatIstTime,
  toIstDayKey,
} from "@/modules/project-manager/lib/pm-files-display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/shared/lib/utils";
import ContactsHiddenNote from "@/components/common/ContactsHiddenNote";
import {
  conversationFromProject,
  filterConversations,
  isActiveProjectStatus,
  isUsableMeetingLink,
  normalizeConversation,
} from "@/shared/lib/pm-workspace";

const POLL_INTERVAL_MS = 10000;
const SEARCH_DEBOUNCE_MS = 300;
const CONVERSATION_LIMIT = 200;
const ATTENTION_KEYS = CHAT_ATTENTION_FILTERS.map((option) => option.key);

// Who sees a message. FREELANCER is the API's word for the expert.
const AUDIENCE_OPTIONS = [
  { scope: "BOTH", label: "Everyone", Icon: Users },
  { scope: "CLIENT", label: "Client only", Icon: User },
  { scope: "FREELANCER", label: "Expert only", Icon: Briefcase },
];

const PROJECT_STATUS_INFO = {
  DRAFT: { label: "Draft", tone: "grey" },
  OPEN: { label: "Open", tone: "amber" },
  AWAITING_PAYMENT: { label: "Waiting for payment", tone: "amber" },
  IN_PROGRESS: { label: "In progress", tone: "blue" },
  COMPLETED: { label: "Completed", tone: "green" },
  PAUSED: { label: "Paused", tone: "grey" },
};

const projectStatusInfo = (status) => {
  const key = String(status || "").trim().toUpperCase();
  if (!key) return null;
  return (
    PROJECT_STATUS_INFO[key] || {
      label: `${key.charAt(0)}${key.slice(1).toLowerCase().replace(/_/g, " ")}`,
      tone: "grey",
    }
  );
};

const StatusDot = ({ tone = "grey", label, className }) => (
  <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold text-foreground", className)}>
    <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", STATUS_DOT_CLASS[tone] || STATUS_DOT_CLASS.grey)} />
    {label}
  </span>
);

const getInitials = (name = "") => {
  const words = String(name).trim().split(/\s+/);
  if (!words[0]) return "P";
  if (words.length === 1) return words[0].substring(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

// Message text and the chat list's preview line ("You: …", "AI: …") come from shared/lib/chat-labels.js.
const getMessageScope = chatMessageScope;
const cleanMessageText = cleanChatText;

// Today: "9:52 PM". Another day this year: "30 Dec". Older: "30 Dec 2025". Always India time.
const formatListTime = (timestamp) => {
  const dayKey = toIstDayKey(timestamp);
  if (!dayKey) return "";
  if (dayKey === toIstDayKey(Date.now())) return formatIstTime(timestamp);
  const date = formatIstDate(timestamp);
  return dayKey.slice(0, 4) === toIstDayKey(Date.now()).slice(0, 4) ? date.replace(/ \d{4}$/, "") : date;
};

const useDebouncedValue = (value, delayMs) => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timeoutId);
  }, [delayMs, value]);
  return debounced;
};

// Calls back every intervalMs while the tab is visible. A hidden tab stops the timer; coming back
// refreshes at once and starts it again.
const useVisiblePolling = (callback, intervalMs) => {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let intervalId = null;
    const stop = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const start = () => {
      if (intervalId === null) {
        intervalId = window.setInterval(() => callbackRef.current(), intervalMs);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        callbackRef.current();
        start();
      } else {
        stop();
      }
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [intervalMs]);
};

/** A file on a message: a picture opens in a new tab, any other file is a chip with a download link. */
const MessageAttachment = ({ attachment, onDark }) => {
  const size = formatFileSize(attachment.size);
  if (attachment.isImage) {
    return (
      <figure className="min-w-0 space-y-1">
        <a
          href={attachment.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open ${attachment.name} in a new tab`}
        >
          <img
            src={attachment.url}
            alt={attachment.name}
            loading="lazy"
            className="block max-h-64 w-auto max-w-full rounded-xl bg-muted object-cover"
          />
        </a>
        <figcaption className={cn("truncate text-[11px]", onDark ? "text-primary-foreground/85" : "text-muted-foreground")}>
          {[attachment.name, size].filter(Boolean).join(" · ")}
        </figcaption>
      </figure>
    );
  }

  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noopener noreferrer"
      download={attachment.name}
      aria-label={`Download ${attachment.name}${size ? `, ${size}` : ""}`}
      className={cn(
        "flex min-h-11 w-full min-w-0 max-w-xs items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        onDark
          ? "border-white/30 bg-white/15 text-primary-foreground hover:bg-white/25"
          : "border-border bg-muted/40 text-foreground hover:bg-muted"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg",
          onDark ? "bg-white/20" : "bg-primary/10 text-primary"
        )}
      >
        <FileText className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{attachment.name}</span>
        <span className={cn("block text-[11px]", onDark ? "text-primary-foreground/85" : "text-muted-foreground")}>
          {[describeFileKind(attachment), size].filter(Boolean).join(" · ")}
        </span>
      </span>
      <Download aria-hidden="true" className="size-4 shrink-0" />
    </a>
  );
};

const MessagesPage = () => {
  const { authFetch } = useAuth();
  const navigate = useNavigate();
  const { notifications, markChatAsRead } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();
  const projectIdParam = String(searchParams.get("projectId") || "").trim();
  // Sent by the expert profile page: show the PM's chats with that expert.
  const freelancerIdParam = String(searchParams.get("freelancerId") || "").trim();
  const [selectedProjectId, setSelectedProjectId] = useState(projectIdParam);
  // A chat asked for by ?projectId= that the list has not shown yet.
  const [requestedProjectId, setRequestedProjectId] = useState(projectIdParam);
  // On a phone the list and the open chat take turns; on a wide screen both show.
  const [mobileShowsChat, setMobileShowsChat] = useState(Boolean(projectIdParam));
  const [listFilter, setListFilter] = useState("active");
  const [composer, setComposer] = useState("");
  const [messageScope, setMessageScope] = useState("BOTH");
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  // { file, uploaded }: uploaded is the server's { url, name, mimeType, size } once sent up.
  const [pendingFile, setPendingFile] = useState(null);
  const [projectSearch, setProjectSearch] = useState("");
  const [lastSelectedRow, setLastSelectedRow] = useState(null);
  const debouncedSearch = useDebouncedValue(projectSearch.trim(), SEARCH_DEBOUNCE_MS);
  const listEndRef = useRef(null);
  const handledMessageErrorRef = useRef(null);
  const composerInputRef = useRef(null);
  const fileInputRef = useRef(null);

  // An expert's chats can be on finished projects too, so that view always asks for all.
  const serverFilter = freelancerIdParam ? "all" : listFilter;

  const conversations = useAsyncResource(async () => {
    try {
      const { rows, counts } = await pmChatApi.listConversations(authFetch, {
        filter: serverFilter,
        q: debouncedSearch,
        limit: CONVERSATION_LIMIT,
      });
      return {
        rows: rows.map((row) => withChatRowFields(normalizeConversation(row), row)).filter((row) => row.projectId),
        counts: readChatCounts(counts),
        fallback: false,
      };
    } catch (error) {
      if (!isNotFoundError(error)) throw error;
      // GET /pm/conversations is not live yet: list every project, without previews, unread counts or filters.
      const projects = await pmApi.getProjects(authFetch);
      const rows = (Array.isArray(projects) ? projects : [])
        .map(conversationFromProject)
        .filter((row) => row.projectId);
      return {
        rows: serverFilter === "all" ? rows : rows.filter((row) => isActiveProjectStatus(row.status)),
        counts: readChatCounts(null),
        fallback: true,
      };
    }
  }, [authFetch, serverFilter, debouncedSearch]);
  const listCounts = conversations.data?.counts || readChatCounts(null);
  const showAttentionFilters = !freelancerIdParam && !conversations.data?.fallback;
  const silentRefreshConversations = conversations.silentRefresh;
  const refreshConversations = conversations.refresh;

  const messages = useAsyncResource(
    () => {
      if (!selectedProjectId) {
        return Promise.resolve({ messages: [] });
      }
      return pmApi.getProjectMessages(authFetch, selectedProjectId);
    },
    [authFetch, selectedProjectId]
  );
  const setMessagesData = messages.setData;
  const silentRefreshMessages = messages.silentRefresh;
  const refreshMessages = messages.refresh;

  const conversationRows = useMemo(
    () => (Array.isArray(messages.data?.messages) ? messages.data.messages : []),
    [messages.data?.messages]
  );
  const lastLoadedMessage = conversationRows.length > 0 ? conversationRows[conversationRows.length - 1] : null;
  // Opening a chat marks its messages read on the server, so its unread count is 0 here.
  const selectedChatLoaded =
    Boolean(selectedProjectId) && !messages.loading && !messages.error && Array.isArray(messages.data?.messages);

  const allRows = useMemo(() => {
    const rows = Array.isArray(conversations.data?.rows) ? conversations.data.rows : [];
    if (!selectedProjectId) return rows;
    return rows.map((row) => {
      if (row.projectId !== selectedProjectId) return row;
      // The open chat's last loaded message: its preview, its author and whether someone still waits.
      const withLast = withLoadedLastMessage(row, lastLoadedMessage, {
        attachmentName: readMessageAttachment(lastLoadedMessage)?.name || "",
      });
      return {
        ...withLast,
        unreadCount: selectedChatLoaded ? 0 : row.unreadCount,
      };
    });
  }, [conversations.data, lastLoadedMessage, selectedChatLoaded, selectedProjectId]);

  // With ?freelancerId= only that expert's projects count.
  const expertRows = useMemo(
    () => (freelancerIdParam ? filterConversations(allRows, { freelancerId: freelancerIdParam }) : allRows),
    [allRows, freelancerIdParam]
  );
  const visibleRows = useMemo(
    () => filterConversations(expertRows, { query: projectSearch }),
    [expertRows, projectSearch]
  );

  const selectedRowInList = useMemo(
    () => allRows.find((row) => row.projectId === selectedProjectId) || null,
    [allRows, selectedProjectId]
  );
  useEffect(() => {
    if (selectedRowInList) setLastSelectedRow(selectedRowInList);
  }, [selectedRowInList]);
  // While a search hides the open chat from the list, keep its header.
  const selectedProject =
    selectedRowInList || (lastSelectedRow?.projectId === selectedProjectId ? lastSelectedRow : null);

  const clientName = selectedProject?.client?.fullName || "Client";
  const hasFreelancer = Boolean(selectedProject?.freelancer);
  const freelancerName = selectedProject?.freelancer?.fullName || (hasFreelancer ? "Expert" : "");
  const selectedStatus = projectStatusInfo(selectedProject?.status);

  const expertNameFromRows = expertRows.find((row) => row.freelancer?.fullName)?.freelancer?.fullName || "";
  const needExpertLookup = Boolean(freelancerIdParam) && !expertNameFromRows;
  const expertLookup = useAsyncResource(
    () =>
      needExpertLookup
        ? pmApi.getFreelancerDetails(authFetch, freelancerIdParam).catch(() => null)
        : Promise.resolve(null),
    [authFetch, freelancerIdParam, needExpertLookup]
  );
  const expertName =
    expertNameFromRows || expertLookup.data?.name || expertLookup.data?.fullName || "this expert";

  const latestChatNotificationId = useMemo(
    () =>
      notifications.find(
        (notification) => String(notification?.type || "").toLowerCase() === "chat"
      )?.id || "",
    [notifications]
  );
  const isListInitialLoading = conversations.loading && !conversations.data;
  const isSearching = projectSearch.trim().length > 0;
  const isMessagesInitialLoading =
    messages.loading && !Array.isArray(messages.data?.messages);
  const hasConversationRows = conversationRows.length > 0;

  const syncProjectQuery = useCallback(
    (projectId) => {
      setSearchParams(
        (current) => {
          const nextParams = new URLSearchParams(current);
          if (projectId) {
            nextParams.set("projectId", projectId);
          } else {
            nextParams.delete("projectId");
          }
          return nextParams;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const selectProject = useCallback(
    (projectId) => {
      setSelectedProjectId(projectId);
      syncProjectQuery(projectId);
    },
    [syncProjectQuery]
  );

  const openChat = (projectId) => {
    selectProject(projectId);
    setMobileShowsChat(true);
  };

  const clearFreelancerFilter = useCallback(() => {
    // "Show all chats": every project, so a finished chat that is open stays in the list.
    setListFilter("all");
    setSearchParams(
      (current) => {
        const nextParams = new URLSearchParams(current);
        nextParams.delete("freelancerId");
        return nextParams;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  const refreshChatState = useCallback(
    () =>
      Promise.all([
        silentRefreshConversations(),
        selectedProjectId ? silentRefreshMessages() : Promise.resolve(null),
      ]),
    [selectedProjectId, silentRefreshConversations, silentRefreshMessages]
  );
  const refreshChatStateRef = useRef(refreshChatState);
  useEffect(() => {
    refreshChatStateRef.current = refreshChatState;
  });

  // ?projectId= from a link or a notification.
  useEffect(() => {
    if (!projectIdParam) return;
    setSelectedProjectId(projectIdParam);
    setRequestedProjectId(projectIdParam);
  }, [projectIdParam]);

  // A new chat starts clean: no draft, no file, and back to "everyone" so a private target never
  // carries over.
  useEffect(() => {
    setComposer("");
    setMessageScope("BOTH");
    setShowSlashMenu(false);
    setPendingFile(null);
    setMessagesData(null);
  }, [selectedProjectId, setMessagesData]);

  // Pick which chat is open once the list is in.
  useEffect(() => {
    if (!conversations.data || conversations.loading) return;

    if (requestedProjectId) {
      if (allRows.some((row) => row.projectId === requestedProjectId)) {
        setRequestedProjectId("");
        return;
      }
      if (serverFilter !== "all") {
        // Not a running project: look among all of them.
        setListFilter("all");
        return;
      }
      if (debouncedSearch) return;
      setRequestedProjectId("");
      toast.error("That project's messages are not available.");
      selectProject(expertRows.find((row) => row.projectId !== requestedProjectId)?.projectId || "");
      return;
    }

    // While searching (or the list still holds the last search), keep the open chat even if hidden.
    if (isSearching || debouncedSearch) return;
    // An attention filter (No reply, Unread, …) drops a chat once it is answered or read: keep it open.
    if (selectedProjectId && ATTENTION_KEYS.includes(serverFilter)) return;
    if (selectedProjectId && expertRows.some((row) => row.projectId === selectedProjectId)) return;
    const nextProjectId = expertRows[0]?.projectId || "";
    if (nextProjectId !== selectedProjectId) selectProject(nextProjectId);
  }, [
    allRows,
    conversations.data,
    conversations.loading,
    debouncedSearch,
    expertRows,
    isSearching,
    requestedProjectId,
    selectProject,
    selectedProjectId,
    serverFilter,
  ]);

  // The open chat is gone or not ours (404 / 403): move to another one.
  useEffect(() => {
    const error = messages.error;
    if (!error || handledMessageErrorRef.current === error || !selectedProjectId) return;
    if (![403, 404].includes(Number(error.status))) return;
    if (requestedProjectId === selectedProjectId) return;
    handledMessageErrorRef.current = error;
    toast.error("That project's messages are not available.");
    selectProject(expertRows.find((row) => row.projectId !== selectedProjectId)?.projectId || "");
  }, [expertRows, messages.error, requestedProjectId, selectProject, selectedProjectId]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conversationRows.length, selectedProjectId]);

  useEffect(() => {
    markChatAsRead().catch(() => null);
  }, [markChatAsRead]);

  useVisiblePolling(() => {
    refreshChatStateRef.current().catch(() => null);
  }, POLL_INTERVAL_MS);

  useEffect(() => {
    if (!latestChatNotificationId) return;
    refreshChatStateRef.current().catch(() => null);
    markChatAsRead().catch(() => null);
  }, [latestChatNotificationId, markChatAsRead]);

  const expertOnlyBlocked = !hasFreelancer;

  const handleComposerChange = (e) => {
    const val = e.target.value;
    setComposer(val);

    if (/^\/client(\s+|$)/i.test(val)) {
      setMessageScope("CLIENT");
      setComposer(val.replace(/^\/client(\s+|$)/i, ""));
      setShowSlashMenu(false);
      toast.success(`Only ${clientName} (client) will see this message.`);
      return;
    }
    if (/^\/(freelancer|expert)(\s+|$)/i.test(val)) {
      setMessageScope("FREELANCER");
      setComposer(val.replace(/^\/(freelancer|expert)(\s+|$)/i, ""));
      setShowSlashMenu(false);
      toast.success(
        hasFreelancer
          ? `Only ${freelancerName} (expert) will see this message.`
          : "This project has no expert yet."
      );
      return;
    }

    if (val.trim().startsWith("/")) {
      setShowSlashMenu(true);
    } else {
      setShowSlashMenu(false);
    }
  };

  const selectSlashCommand = (scope) => {
    setMessageScope(scope);
    setComposer((prev) => prev.replace(/^\/\w*/, "").trimStart());
    setShowSlashMenu(false);
    composerInputRef.current?.focus();
  };

  // "Client only" and "Expert only" are sent as a [SCOPE:...] prefix; the server decides who
  // receives it.
  const sendBlockedReason =
    messageScope === "FREELANCER" && !hasFreelancer ? "This project has no expert yet." : "";

  const audience =
    messageScope === "CLIENT"
      ? {
          Icon: Lock,
          className: "text-foreground",
          text: `Only ${clientName} (client) will see this.${hasFreelancer ? ` ${freelancerName} will not.` : ""}`,
        }
      : messageScope === "FREELANCER"
        ? hasFreelancer
          ? {
              Icon: Lock,
              className: "text-foreground",
              text: `Only ${freelancerName} (expert) will see this. ${clientName} will not.`,
            }
          : {
              Icon: Lock,
              className: "text-amber-700 dark:text-amber-400",
              text: "This project has no expert yet, so an expert-only message cannot be sent.",
            }
        : {
            Icon: Eye,
            className: "text-muted-foreground",
            text: hasFreelancer
              ? `${clientName} (client) and ${freelancerName} (expert) will see this.`
              : `${clientName} (client) will see this. There is no expert on this project yet.`,
          };

  const composerPlaceholder =
    messageScope === "CLIENT"
      ? `Write to ${clientName} only`
      : messageScope === "FREELANCER"
        ? hasFreelancer
          ? `Write to ${freelancerName} only`
          : "No expert on this project yet"
        : "Write a message. Type / to pick who sees it";

  const openFilePicker = () => {
    if (sending) return;
    fileInputRef.current?.click();
  };

  const handleFilePicked = (event) => {
    const file = event.target.files?.[0] || null;
    // Let the same file be picked again after a remove.
    event.target.value = "";
    if (!file) return;
    const check = checkChatFile(file);
    if (!check.ok) {
      toast.error("This file cannot be attached", { description: check.message });
      return;
    }
    setPendingFile({ file, uploaded: null });
    composerInputRef.current?.focus();
  };

  const removePendingFile = () => {
    if (sending) return;
    setPendingFile(null);
    composerInputRef.current?.focus();
  };

  const canSend =
    Boolean(selectedProjectId) && !sending && !sendBlockedReason && Boolean(composer.trim() || pendingFile);

  const sendMessage = async () => {
    if (!canSend) return;
    const text = composer.trim();
    const draftFile = pendingFile;
    setSending(true);
    setShowSlashMenu(false);
    let attachment = draftFile?.uploaded || null;
    try {
      if (draftFile && !attachment) {
        setUploading(true);
        try {
          attachment = await uploadChatFile(authFetch, draftFile.file);
        } catch (uploadError) {
          toast.error("The file could not be uploaded", {
            description: `${uploadError?.message || "Please try again."} Your message is still here.`,
          });
          return;
        } finally {
          setUploading(false);
        }
        // Keep the upload, so trying again does not send the file up twice.
        setPendingFile((current) => (current?.file === draftFile.file ? { ...current, uploaded: attachment } : current));
      }

      const result = await sendProjectMessage(authFetch, selectedProjectId, {
        content: text,
        attachment,
        scope: messageScope,
      });

      if (attachment && !result.attachmentSaved) {
        // The text went out but the server did not keep the file: keep the file to send again.
        if (text) setComposer("");
        toast.error("The file was not attached", {
          description: text
            ? "Your text was sent, but the server did not keep the file. The file is still here, so you can send it again later."
            : "The server did not keep the file. It is still here, so you can send it again later.",
        });
      } else {
        setComposer("");
        setPendingFile(null);
      }
      await refreshChatState().catch(() => null);
    } catch (error) {
      if (attachment && Number(error?.status) === 400) {
        toast.error("The message with the file was not sent", {
          description: `${error.message || "The server refused it."} Your message and file are still here.`,
        });
      } else {
        toast.error(error?.message || "The message was not sent.", {
          description: "Your message is still here. Please try again.",
        });
      }
    } finally {
      setSending(false);
    }
  };

  const pendingFileIsImage = pendingFile ? isImageAttachment({ type: pendingFile.file.type, name: pendingFile.file.name }) : false;

  return (
    <PmShell
      title="Messages"
      subtitle="Talk to the client and the expert of each project. Pick who sees each message."
    >
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden rounded-[28px] border border-border bg-card shadow-xs h-[calc(100dvh-17rem)] min-h-[520px] lg:h-[calc(100vh-20rem)] lg:min-h-[600px] lg:flex-row">
        {/* Left: one chat per project */}
        <aside
          className={cn(
            "min-h-0 w-full shrink-0 flex-col border-border bg-card lg:flex lg:w-[340px] lg:border-r xl:w-[360px]",
            mobileShowsChat && selectedProjectId ? "hidden" : "flex flex-1 lg:flex-none"
          )}
          aria-label="Project chats"
        >
          <div className="shrink-0 space-y-3 border-b border-border/60 p-4 sm:p-5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="Search by project, client or expert"
                aria-label="Search project chats"
                className="h-11 rounded-[16px] border-border bg-muted/40 pl-10 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-primary"
              />
            </div>
            {freelancerIdParam ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-muted/40 px-3 py-1.5">
                <p className="min-w-0 truncate text-xs font-semibold text-foreground">
                  Chats with {expertName}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearFreelancerFilter}
                  className="h-10 shrink-0 rounded-full px-3 text-xs font-semibold text-primary"
                >
                  Show all chats
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <div
                  className="flex items-center gap-1 rounded-full border border-border bg-muted/40 p-1"
                  role="group"
                  aria-label="Which project chats to show"
                >
                  {CHAT_LIST_FILTERS.map((option) => {
                    const active = listFilter === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={active}
                        title={option.title}
                        onClick={() => setListFilter(option.key)}
                        className={cn(
                          "h-10 flex-1 cursor-pointer rounded-full text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "border border-border bg-card text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {showAttentionFilters ? (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chats that need you">
                    {CHAT_ATTENTION_FILTERS.map((option) => {
                      const active = listFilter === option.key;
                      const count = listCounts[option.key] || 0;
                      return (
                        <button
                          key={option.key}
                          type="button"
                          aria-pressed={active}
                          title={option.title}
                          // A second click goes back to the running projects.
                          onClick={() => setListFilter(active ? "active" : option.key)}
                          className={cn(
                            "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {option.label}
                          <span
                            className={cn(
                              "min-w-5 rounded-full px-1.5 text-center text-[10px] leading-4",
                              count > 0 ? "bg-foreground/10 text-foreground" : "bg-muted text-muted-foreground"
                            )}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="subtle-scrollbar min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {isListInitialLoading ? (
              <div className="flex min-h-[280px] items-center justify-center gap-2.5 text-sm text-muted-foreground" role="status">
                <Loader2 className="size-4 animate-spin text-primary" />
                <span>Loading project chats...</span>
              </div>
            ) : conversations.error && !conversations.data ? (
              <div className="rounded-2xl border border-destructive/20 bg-destructive/10 p-4 text-center text-xs font-semibold text-destructive">
                <p>Could not load your project chats.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 h-10 rounded-full border-border bg-card text-foreground"
                  onClick={() => refreshConversations().catch(() => null)}
                >
                  Try again
                </Button>
              </div>
            ) : freelancerIdParam && expertRows.length === 0 && !isSearching ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center p-6 text-center text-muted-foreground">
                <MessageCircle className="mb-2 size-8 opacity-40" />
                <p className="text-sm font-semibold text-foreground">
                  You have no project with {expertName} yet.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-4 h-10 rounded-full border-border bg-card text-foreground"
                  onClick={clearFreelancerFilter}
                >
                  Show all chats
                </Button>
              </div>
            ) : isSearching && visibleRows.length === 0 ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center p-6 text-center text-muted-foreground">
                <Search className="mb-2 size-7 opacity-40" />
                <p className="text-sm font-semibold text-foreground">No chat matches this search.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-4 h-10 rounded-full border-border bg-card text-foreground"
                  onClick={() => {
                    if (listFilter === "active" && !freelancerIdParam) setListFilter("all");
                    else setProjectSearch("");
                  }}
                >
                  {listFilter === "active" && !freelancerIdParam ? "Search finished projects too" : "Clear the search"}
                </Button>
              </div>
            ) : allRows.length === 0 ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center p-6 text-center text-muted-foreground">
                <MessageCircle className="mb-2 size-8 opacity-40" />
                {ATTENTION_KEYS.includes(listFilter) ? (
                  <>
                    <p className="text-sm font-semibold text-foreground">No chat needs this right now.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-4 h-10 rounded-full border-border bg-card text-foreground"
                      onClick={() => setListFilter("active")}
                    >
                      Show running projects
                    </Button>
                  </>
                ) : listFilter === "active" ? (
                  <>
                    <p className="text-sm font-semibold text-foreground">No running projects. Finished and paused ones are under All.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-4 h-10 rounded-full border-border bg-card text-foreground"
                      onClick={() => setListFilter("all")}
                    >
                      Show all
                    </Button>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-foreground">Each project you manage gets a chat here.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-4 h-10 rounded-full border-border bg-card text-foreground"
                      onClick={() => navigate("/project-manager/create-project")}
                    >
                      Create a project
                    </Button>
                  </>
                )}
              </div>
            ) : (
              visibleRows.map((row) => {
                const isActive = selectedProjectId === row.projectId;
                const previewText = conversationPreview(row);
                const timeStr = formatListTime(row.lastMessage?.createdAt || row.updatedAt);
                const inactiveInfo = isActiveProjectStatus(row.status) ? null : projectStatusInfo(row.status);
                const waitingText = row.needsReply ? formatWaitingTime(row.waitingSince) : "";
                const quietText = noReplyText(row); // round 7 (S1): Home's "No reply from the expert"

                return (
                  <button
                    type="button"
                    key={row.projectId}
                    onClick={() => openChat(row.projectId)}
                    aria-current={isActive ? "true" : undefined}
                    className={cn(
                      "relative flex w-full cursor-pointer items-center gap-3.5 rounded-[18px] border border-transparent p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isActive
                        ? "border-primary/20 bg-primary/10 text-foreground before:absolute before:inset-y-2 before:left-0 before:w-[3.5px] before:rounded-full before:bg-primary"
                        : "text-foreground hover:bg-muted/60"
                    )}
                  >
                    <Avatar className={cn("size-11 shrink-0 border", isActive ? "border-primary/40" : "border-border")}>
                      <AvatarFallback className="bg-primary/15 text-xs font-bold text-primary">
                        {getInitials(row.title)}
                      </AvatarFallback>
                    </Avatar>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className={cn("truncate text-sm font-bold", isActive ? "text-primary" : "text-foreground")}>
                          {row.title}
                        </p>
                        {timeStr ? (
                          <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">
                            {timeStr}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-muted-foreground">
                        Client: {row.client?.fullName || "Client"} • Expert: {row.freelancer?.fullName || "not chosen yet"}
                      </p>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="min-w-0 truncate text-xs font-medium text-muted-foreground/90">
                          {previewText}
                        </p>
                        <div className="flex shrink-0 items-center gap-1">
                          {inactiveInfo ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                              <span aria-hidden="true" className={cn("size-1.5 rounded-full", STATUS_DOT_CLASS[inactiveInfo.tone])} />
                              {inactiveInfo.label}
                            </span>
                          ) : null}
                          {row.unreadCount > 0 ? (
                            <Badge className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                              {row.unreadCount} new
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                      {waitingText || quietText || row.clientUnhappy || row.aiNeedsHelp ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {quietText ? (
                            <span
                              className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:text-rose-300"
                              title="The work waits on them and they have not replied (the same rule as Home)"
                            >
                              {quietText}
                            </span>
                          ) : null}
                          {waitingText ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300"
                              title="The client or the expert wrote last and is waiting for an answer"
                            >
                              <Clock className="size-3" aria-hidden="true" />
                              {waitingText}
                            </span>
                          ) : null}
                          {row.clientUnhappy ? (
                            <span className="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                              Client unhappy
                            </span>
                          ) : null}
                          {row.aiNeedsHelp ? (
                            <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground">
                              AI needs help
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right: the open chat */}
        <section
          className={cn(
            "min-h-0 flex-1 flex-col overflow-hidden bg-card lg:flex",
            mobileShowsChat && selectedProjectId ? "flex" : "hidden"
          )}
          aria-label="Open chat"
        >
          {!selectedProjectId ? (
            <div className="flex h-full min-h-[400px] flex-col items-center justify-center p-8 text-center text-muted-foreground">
              <div className="mb-4 flex size-14 items-center justify-center rounded-full border border-border bg-muted/60 text-muted-foreground">
                <MessageCircle className="size-7 opacity-70" />
              </div>
              <p className="max-w-xs text-sm font-semibold text-foreground">
                Pick a project on the left to see its messages.
              </p>
            </div>
          ) : (
            <>
              {/* Chat header */}
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-3 py-3 sm:px-6">
                <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-10 shrink-0 rounded-full lg:hidden"
                    aria-label="Back to all chats"
                    onClick={() => setMobileShowsChat(false)}
                  >
                    <ArrowLeft className="size-5" />
                  </Button>
                  <Avatar className="size-10 shrink-0 border border-border">
                    <AvatarFallback className="bg-primary/15 text-xs font-bold text-primary">
                      {getInitials(selectedProject?.title || "Chat")}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-bold tracking-[-0.01em] text-foreground">
                      {selectedProject?.title || "Project"}
                    </h2>
                    <p className="mt-0.5 truncate text-xs font-medium text-muted-foreground">
                      Client: <span className="font-semibold text-foreground">{clientName}</span>
                      {" • "}
                      Expert: <span className="font-semibold text-foreground">{freelancerName || "not chosen yet"}</span>
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {messages.loading ? (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
                      <Loader2 className="size-3.5 animate-spin text-primary" />
                      <span className="hidden sm:inline">Updating</span>
                    </span>
                  ) : null}
                  {selectedStatus ? (
                    <StatusDot
                      tone={selectedStatus.tone}
                      label={selectedStatus.label}
                      className="hidden rounded-full border border-border bg-muted/40 px-3 py-1 sm:inline-flex"
                    />
                  ) : null}
                </div>
              </div>

              {/* Two lines: the facts, and where the problem is (PM only) */}
              <ChatSummary projectId={selectedProjectId} refreshKey={String(lastLoadedMessage?.id || "")} />

              {/* Messages */}
              <div className="subtle-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto bg-muted/10 p-4 sm:p-6">
                {isMessagesInitialLoading ? (
                  <div className="flex h-full min-h-[200px] items-center justify-center gap-2.5 text-sm text-muted-foreground" role="status">
                    <Loader2 className="size-5 animate-spin text-primary" />
                    <span>Loading messages...</span>
                  </div>
                ) : messages.error && !hasConversationRows ? (
                  <div className="flex min-h-[200px] flex-col items-center justify-center gap-3 text-center">
                    <p className="text-sm font-semibold text-destructive">Could not load the messages.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 rounded-full border-border bg-card text-foreground"
                      onClick={() => refreshMessages().catch(() => null)}
                    >
                      Try again
                    </Button>
                  </div>
                ) : conversationRows.length > 0 ? (
                  conversationRows.map((message) => {
                    // The Catalance side (the AI, a project manager, the team) is on the right.
                    const isPm = isTeamMessage(message);
                    const createdAtStr = message.createdAt ? formatIstDateTime(message.createdAt) : "";
                    // "You" on your own messages; else "AI project manager", "Project manager (name)", "Client", "Expert".
                    const senderText = message.isMine ? "You" : chatSenderLabel(message);

                    const raw = String(message.content || "");
                    const scope = getMessageScope(raw);
                    const scopeBadgeLabel =
                      scope === "CLIENT"
                        ? "Client only"
                        : scope === "FREELANCER"
                          ? "Expert only"
                          : scope === "BOTH"
                            ? "Everyone"
                            : null;
                    const attachment = readMessageAttachment(message);
                    const text = cleanMessageText(raw);
                    const isMeeting =
                      /meeting/i.test(text) &&
                      (text.includes("scheduled") || text.includes("Invitation") || text.includes("Join") || text.includes("Project Sync"));

                    let meetingView = null;
                    if (isMeeting) {
                      const titleMatch = text.match(/"([^"]+)"/);
                      const title = titleMatch ? titleMatch[1] : "Project call";
                      const linkMatch = text.match(/https?:\/\/[^\s]+/);
                      const rawLink = linkMatch ? linkMatch[0].replace(/[.,;)]+$/, "") : "";
                      // Only a real link gets a Join button; none is made up.
                      const link = isUsableMeetingLink(rawLink) ? rawLink : "";
                      const timeMatch = text.match(/scheduled for ([^\n.]+)/i);
                      let timeStr = timeMatch ? timeMatch[1].replace(/\.?\s*Join Meeting.*$/i, "").trim() : "";
                      if (!timeStr) {
                        const fallbackTime = text.match(/\b\d{1,2}\/\d{1,2}\/\d{4}[^.]*/);
                        if (fallbackTime) timeStr = fallbackTime[0].trim();
                      }

                      meetingView = (
                        <div className="min-w-[200px] space-y-2.5 p-0.5 sm:min-w-[260px]">
                          <div className="flex items-center gap-2.5 border-b border-current/20 pb-2">
                            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/20">
                              <CalendarIcon className="size-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[11px] font-bold opacity-90">Meeting scheduled</p>
                              <p className="truncate text-xs font-bold">{title}</p>
                            </div>
                          </div>
                          {timeStr ? (
                            <p className="flex items-center gap-1.5 text-xs font-semibold opacity-95">
                              <Clock className="size-3.5 shrink-0" />
                              {timeStr}
                            </p>
                          ) : null}
                          {link ? (
                            <div className="pt-1">
                              <a
                                href={link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-white px-4 text-xs font-bold text-primary shadow-xs transition-colors hover:bg-white/90"
                              >
                                <span>Join meeting</span>
                                <ExternalLink className="size-3.5" />
                              </a>
                            </div>
                          ) : (
                            <p className="text-[11px] font-medium opacity-80">No meeting link was shared.</p>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div key={message.id} className={cn("flex flex-col", isPm ? "items-end" : "items-start")}>
                        <p
                          className={cn(
                            "mb-1 flex flex-wrap items-center gap-1.5 px-1 text-[11px] font-semibold",
                            isPm ? "justify-end text-primary" : "text-muted-foreground"
                          )}
                        >
                          <span className="font-bold">{senderText}</span>
                          {createdAtStr ? <span className="font-medium">· {createdAtStr}</span> : null}
                          {isPm && scopeBadgeLabel ? (
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                                scope === "BOTH"
                                  ? "border-border bg-muted text-muted-foreground"
                                  : "border-primary/25 bg-primary/10 text-primary"
                              )}
                            >
                              {scope === "BOTH" ? null : <Lock className="size-2.5" aria-hidden="true" />}
                              {scopeBadgeLabel}
                            </span>
                          ) : null}
                        </p>
                        <div
                          className={cn(
                            "min-w-0 max-w-[88%] space-y-2 break-words rounded-[20px] p-3.5 text-sm font-medium shadow-xs [overflow-wrap:anywhere] sm:max-w-[80%]",
                            isPm
                              ? "rounded-tr-none bg-primary text-primary-foreground"
                              : "rounded-tl-none border border-border bg-card text-foreground"
                          )}
                        >
                          {attachment ? <MessageAttachment attachment={attachment} onDark={isPm} /> : null}
                          {meetingView || (text ? <p className="whitespace-pre-wrap">{text}</p> : null)}
                          {!attachment && !meetingView && !text ? (
                            <p className="italic opacity-80">This message has no text.</p>
                          ) : null}
                        </div>
                        <ContactsHiddenNote message={message} />
                      </div>
                    );
                  })
                ) : (
                  <div className="flex h-full min-h-[200px] flex-col items-center justify-center p-6 text-center text-muted-foreground">
                    <MessageCircle className="mb-2 size-8 opacity-40" />
                    <p className="text-sm font-semibold text-foreground">
                      {hasFreelancer
                        ? "No messages yet. Say hello to the client and expert."
                        : "No messages yet. Say hello to the client."}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-4 h-10 rounded-full border-border bg-card text-foreground"
                      onClick={() => composerInputRef.current?.focus()}
                    >
                      Write a message
                    </Button>
                  </div>
                )}
                <div ref={listEndRef} />
              </div>

              {/* Composer */}
              <div className="relative shrink-0 space-y-2 border-t border-border bg-card p-3 sm:p-4">
                {showSlashMenu ? (
                  <div className="absolute bottom-full left-3 z-50 mb-2 w-[min(18rem,calc(100%-1.5rem))] rounded-2xl border border-border bg-card/95 p-2 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 duration-150">
                    <div className="mb-1 flex items-center gap-1.5 border-b border-border/50 px-3 py-2 text-muted-foreground">
                      <Slash className="size-3.5 text-primary" />
                      <span className="text-[11px] font-bold">Pick who sees this message</span>
                    </div>
                    <div className="space-y-1 p-0.5">
                      <button
                        type="button"
                        onClick={() => selectSlashCommand("CLIENT")}
                        className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <User className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-foreground">/client</span>
                          <span className="block truncate text-[11px] text-muted-foreground">Only {clientName} will see it</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => selectSlashCommand("FREELANCER")}
                        className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Briefcase className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-foreground">/expert</span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {hasFreelancer ? `Only ${freelancerName} will see it` : "No expert on this project yet"}
                          </span>
                        </span>
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Who sees the message */}
                <div
                  role="radiogroup"
                  aria-label="Who sees this message"
                  className="grid grid-cols-3 gap-1 rounded-full border border-border bg-muted/40 p-1"
                >
                  {AUDIENCE_OPTIONS.map(({ scope, label, Icon }) => {
                    const checked = messageScope === scope;
                    const disabled = scope === "FREELANCER" && expertOnlyBlocked;
                    return (
                      <button
                        key={scope}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        disabled={disabled || sending}
                        title={disabled ? "This project has no expert yet." : undefined}
                        onClick={() => {
                          setMessageScope(scope);
                          setShowSlashMenu(false);
                        }}
                        className={cn(
                          "flex h-10 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                          checked
                            ? "border border-border bg-card text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <Icon className="hidden size-3.5 shrink-0 sm:block" aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
                <p
                  className={cn("flex items-start gap-1.5 px-1 text-xs font-medium leading-snug", audience.className)}
                  aria-live="polite"
                >
                  <audience.Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>{audience.text}</span>
                </p>

                {/* The file that goes with the next message */}
                {pendingFile ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-border bg-muted/40 px-3 py-2">
                    <span
                      aria-hidden="true"
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                    >
                      {uploading ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : pendingFileIsImage ? (
                        <ImageIcon className="size-4" />
                      ) : (
                        <FileText className="size-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1" role={uploading ? "status" : undefined}>
                      <p className="truncate text-sm font-semibold text-foreground">{pendingFile.file.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {[
                          formatFileSize(pendingFile.file.size),
                          uploading
                            ? "Uploading..."
                            : pendingFile.uploaded
                              ? "Uploaded, sends with your next message"
                              : "Sends with your message",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-10 shrink-0 rounded-full"
                      aria-label={`Remove ${pendingFile.file.name}`}
                      onClick={removePendingFile}
                      disabled={sending}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                ) : null}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={CHAT_FILE_ACCEPT}
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={handleFilePicked}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0 rounded-full border-border bg-background"
                    aria-label="Attach a file"
                    title="Attach a picture, PDF, Word, text or ZIP file (up to 25 MB)"
                    onClick={openFilePicker}
                    disabled={sending}
                  >
                    <Paperclip className="size-4" />
                  </Button>
                  <Input
                    ref={composerInputRef}
                    value={composer}
                    onChange={handleComposerChange}
                    placeholder={composerPlaceholder}
                    aria-label="Message"
                    disabled={sending}
                    className="h-11 min-w-0 flex-1 rounded-full border border-border bg-background px-4 text-sm font-medium text-foreground shadow-xs transition-all placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-primary"
                  />
                  <button
                    type="submit"
                    disabled={!canSend}
                    title={sendBlockedReason || "Send"}
                    aria-label="Send message"
                    className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs transition-all hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>
    </PmShell>
  );
};

export default MessagesPage;
