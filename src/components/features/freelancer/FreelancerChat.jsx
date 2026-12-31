"use client";

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import format from "date-fns/format";
import isToday from "date-fns/isToday";
import isYesterday from "date-fns/isYesterday";
import isSameDay from "date-fns/isSameDay";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { FreelancerTopBar } from "@/components/features/freelancer/FreelancerTopBar";
import SendHorizontal from "lucide-react/dist/esm/icons/send-horizontal";
import Paperclip from "lucide-react/dist/esm/icons/paperclip";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import CalendarIcon from "lucide-react/dist/esm/icons/calendar";
import Clock4 from "lucide-react/dist/esm/icons/clock-4";
import Check from "lucide-react/dist/esm/icons/check";
import CheckCheck from "lucide-react/dist/esm/icons/check-check";
import MoreVertical from "lucide-react/dist/esm/icons/more-vertical";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import Search from "lucide-react/dist/esm/icons/search";
import Smile from "lucide-react/dist/esm/icons/smile";
import X from "lucide-react/dist/esm/icons/x";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left";
import { apiClient, SOCKET_IO_URL, SOCKET_OPTIONS, SOCKET_ENABLED } from "@/shared/lib/api-client";
import { migrateChatConversationStorageKey } from "@/shared/lib/storage-keys";
import { useAuth } from "@/shared/context/AuthContext";
import { useNotifications } from "@/shared/context/NotificationContext";
import { useSearchParams } from "react-router-dom";
import { extractLabeledLineValue } from "@/shared/lib/labeled-fields";
import {
  MARKETPLACE_CHAT_UPDATED_EVENT,
  acceptMarketplaceChatRequest,
  declineMarketplaceChatRequest,
  appendMarketplaceConversationMessage,
  buildMarketplaceConversationFromRequest,
  getMarketplaceConversationMessages,
  readMarketplaceChatRequests,
  removeMarketplaceChatRequest,
  createMarketplaceChatRequest,
  mapMarketplaceNotificationRequest,
} from "@/shared/lib/marketplace-chat-requests";
import { resolveUserDisplayName } from "@/shared/lib/user-display";
import { toast } from "sonner";
import { cn } from "@/shared/lib/utils";
import { isSameSentText } from "@/shared/lib/contact-mask";
import { isUsableMeetingLink } from "@/shared/lib/pm-workspace";
import { chatSenderKind, chatSenderLabel, formatChatDateTime } from "@/shared/lib/chat-labels";
import ContactsHiddenNote from "@/components/common/ContactsHiddenNote";

// PM messages carry a "[SCOPE:CLIENT|FREELANCER|BOTH]" tag for who may see them; never show the tag itself.
const visibleMessageText = (content) => String(content || "").replace(/^\[SCOPE:\w+\]\s*/i, "").trim();
const SERVICE_LABEL = "Project Chat";
const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
const CHAT_EMOJIS = ["😀", "😂", "😊", "😍", "🔥", "👍", "👏", "🙏", "🎉", "✅", "🤝", "💡"];

// The date with the time on each message: "Today, 9:52 PM", "30 Dec, 9:52 PM" (India time).
const formatTime = (value) => formatChatDateTime(value);

const getConversationKey = (conversation) =>
  conversation?.id || conversation?.serviceKey || null;

const sortConversations = (list = []) =>
  [...list].sort((left, right) => (right.lastActivity || 0) - (left.lastActivity || 0));

const getInitials = (value = "") => {
  const parts = String(value)
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();

  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const formatConversationTimestamp = (value) => {
  if (!value) return "";

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  if (isToday(date)) return format(date, "h:mm a");
  if (isYesterday(date)) return "YESTERDAY";

  return format(date, "MMM dd").toUpperCase();
};

const normalizeChatMessages = (items = []) => {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const dedupedMessages = [];
  const seenMessageKeys = new Set();

  for (const message of items) {
    if (!message) {
      continue;
    }

    const messageKey = String(
      message?.id ||
        `${message?.conversationId || ""}:${message?.createdAt || ""}:${message?.content || ""}:${message?.senderId || ""}`,
    );

    if (seenMessageKeys.has(messageKey)) {
      continue;
    }

    seenMessageKeys.add(messageKey);
    dedupedMessages.push(message);
  }

  return dedupedMessages;
};

const formatDayDivider = (value) => {
  if (!value) return "";

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  if (isToday(date)) return "Today";
  if (isYesterday(date)) return "Yesterday";

  return format(date, "MMMM d, yyyy");
};

const formatFileSize = (bytes) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getFirstNonEmptyText = (...values) => {
  for (const value of values.flat()) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }

  return "";
};

const extractLabeledValue = (value = "", labels = []) =>
  extractLabeledLineValue(value, labels);

const normalizeComparableText = (value = "") =>
  String(value || "").trim().toLowerCase();

const normalizeIdentifier = (value = "") =>
  String(value || "").trim().toLowerCase();

const toDisplayTitleCase = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/(^|[\s/-])([a-z])/g, (match, prefix, char) => `${prefix}${char.toUpperCase()}`);

const getDisplayName = (user = {}) => resolveUserDisplayName(user, "Freelancer");

const resolveProjectBusinessName = (project = {}, acceptedProposal = null) =>
  getFirstNonEmptyText(
    project?.businessName,
    project?.companyName,
    project?.owner?.companyName,
    project?.owner?.businessName,
    project?.owner?.brandName,
    acceptedProposal?.businessName,
    acceptedProposal?.companyName,
    extractLabeledValue(project?.description || "", [
      "Business Name",
      "Company Name",
      "Brand Name",
    ]),
    extractLabeledValue(
      acceptedProposal?.coverLetter || acceptedProposal?.description || "",
      ["Business Name", "Company Name", "Brand Name"],
    ),
  );

const resolveProjectServiceType = (project = {}, acceptedProposal = null) => {
  const rawService = getFirstNonEmptyText(
    project?.service,
    project?.serviceName,
    project?.serviceKey,
    project?.category,
    acceptedProposal?.service,
    acceptedProposal?.serviceName,
    acceptedProposal?.serviceKey,
    acceptedProposal?.category,
    extractLabeledValue(project?.description || "", [
      "Service Type",
      "Service",
      "Category",
    ]),
    extractLabeledValue(
      acceptedProposal?.coverLetter || acceptedProposal?.description || "",
      ["Service Type", "Service", "Category"],
    ),
    project?.title,
  );

  if (!rawService) return "";

  const trimmed = String(rawService).trim();
  const lower = trimmed.toLowerCase();

  const mapping = {
    website_uiux: "Website Development",
    creative_design: "Creative & Design",
    web_development: "Website Development",
    website_development: "Website Development",
    social_media: "Social Media Marketing",
    social_media_marketing: "Social Media Marketing",
    digital_marketing: "Digital Marketing",
    seo: "Search Engine Optimization",
    content_writing: "Content Writing",
    copywriting: "Copywriting & Content",
    graphic_design: "Graphic Design",
    logo_design: "Logo Design",
    branding: "Branding & Identity",
  };

  if (mapping[lower]) {
    return mapping[lower];
  }
  if (mapping[trimmed]) {
    return mapping[trimmed];
  }

  if (trimmed.includes("_") || trimmed.includes("-")) {
    return trimmed
      .split(/[_-]+/)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  if (
    lower.includes("web") &&
    (lower.includes("develop") || lower.includes("dev"))
  ) {
    return "Website Development";
  }

  return trimmed;
};

const getConversationDisplayTitle = (conversation = {}) =>
  getFirstNonEmptyText(
    conversation?.businessName,
    conversation?.projectTitle,
    conversation?.label,
    conversation?.name,
    "Project chat",
  );

const getConversationDisplaySubtitle = (conversation = {}) => {
  let rawService = getFirstNonEmptyText(conversation?.serviceType, conversation?.label);
  if (rawService) {
    const normalized = String(rawService).trim().toLowerCase();
    if (
      normalized.includes("web") &&
      (normalized.includes("develop") || normalized.includes("dev"))
    ) {
      rawService = "Website Development";
    }
  }

  const subtitleParts = [
    getFirstNonEmptyText(conversation?.clientName, conversation?.name),
    rawService,
  ].filter(Boolean);

  const uniqueParts = subtitleParts.filter(
    (value, index, list) =>
      list.findIndex(
        (candidate) => normalizeComparableText(candidate) === normalizeComparableText(value),
      ) === index,
  );

  return uniqueParts.join(" • ") || "Project chat";
};

const getConversationMemberLabel = (conversation = {}, currentUser = null) => {
  if (typeof conversation?.memberNamesLabel === "string" && conversation.memberNamesLabel.trim()) {
    return conversation.memberNamesLabel.trim();
  }

  const memberNames = Array.isArray(conversation?.memberNames)
    ? conversation.memberNames
    : [];

  const uniqueMembers = memberNames.filter(
    (value, index, list) =>
      value &&
      list.findIndex(
        (candidate) => normalizeComparableText(candidate) === normalizeComparableText(value),
      ) === index,
  );

  if (uniqueMembers.length > 0) {
    return uniqueMembers.join(", ");
  }

  return getFirstNonEmptyText(
    conversation?.clientName,
    conversation?.name,
    getDisplayName(currentUser),
  );
};

const getMessagePreview = (conversation = {}) => {
  if (typeof conversation?.previewText === "string" && conversation.previewText.trim()) {
    return conversation.previewText.trim();
  }

  return getConversationDisplaySubtitle(conversation);
};

const RequestListItem = ({ request, isActive, onSelect }) => {
  const title = getFirstNonEmptyText(request?.serviceTitle, request?.title, "Marketplace Request");
  const requesterName = getFirstNonEmptyText(request?.clientName, "Client");

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "relative w-full overflow-hidden rounded-[16px] px-4 py-4 text-left transition",
        isActive
          ? "bg-primary/5 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary"
          : "bg-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.03]",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={cn("truncate text-[0.98rem] font-semibold", isActive ? "text-primary" : "text-foreground")}>{title}</p>
          <p className="mt-1 truncate text-sm text-muted-foreground">{requesterName}</p>
        </div>
        <span className="shrink-0 text-[11px] text-muted-foreground/80">
          {formatConversationTimestamp(request?.updatedAt || request?.createdAt)}
        </span>
      </div>

      <p className="mt-3 line-clamp-2 rounded-[12px] bg-black/[0.03] dark:bg-white/[0.03] px-3 py-2 text-sm leading-6 text-muted-foreground">
        {request?.requestMessage || request?.previewText || "New request"}
      </p>
    </button>
  );
};

const RequestDetailsPanel = ({
  request,
  onAccept,
  onReject,
  accepting = false,
  rejecting = false,
  onBack,
}) => {
  if (!request) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-card px-6 py-12 md:py-16">
        <div className="max-w-md text-center">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full border border-border bg-muted text-primary">
            <SendHorizontal className="size-6" />
          </div>
          <h2 className="mt-5 text-2xl font-semibold text-foreground">Select a request</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Review marketplace inquiries, then accept them into your active chats or reject them.
          </p>
        </div>
      </div>
    );
  }

  const memberNames = Array.isArray(request.memberNames) ? request.memberNames.join(", ") : "";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <div className="border-b border-border px-5 py-5 md:px-7">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted/50 text-foreground transition-colors hover:bg-muted lg:hidden"
            >
              <ArrowLeft className="size-4.5" />
            </button>
          )}
          <div className="flex flex-col gap-2">
          <p className="text-[1.2rem] font-semibold tracking-[-0.3px] text-foreground">
            {getFirstNonEmptyText(request.serviceTitle, request.title, "Marketplace Request")}
          </p>
          <p className="text-sm text-foreground/90">{memberNames || request.clientName}</p>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
            {getFirstNonEmptyText(request.serviceType, "Marketplace request")}
          </p>
        </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-5 md:px-6 md:py-6">
        <div className="mx-auto flex w-full max-w-[980px] flex-col gap-5">
          <div className="rounded-[24px] border border-border bg-card p-5 md:p-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-base font-semibold text-foreground">
                  {getFirstNonEmptyText(request.clientName, "Client")}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {request.clientBusinessName || "Marketplace lead"}
                </p>
              </div>
              <span className="text-xs uppercase tracking-[0.16em] text-muted-foreground">
                {formatConversationTimestamp(request.updatedAt || request.createdAt)}
              </span>
            </div>

            <div className="mt-5 rounded-[20px] border border-border bg-muted/30 px-4 py-3 text-sm leading-7 text-foreground/90">
              {request.requestMessage || request.previewText}
            </div>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={onAccept}
                disabled={accepting || rejecting}
                className="inline-flex h-11 items-center justify-center rounded-full bg-[var(--primary)] px-6 text-sm font-semibold text-[#141414] transition hover:bg-primary/80 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {accepting ? "Accepting..." : "Accept"}
              </button>
              <button
                type="button"
                onClick={onReject}
                disabled={accepting || rejecting}
                className="inline-flex h-11 items-center justify-center rounded-full border border-border px-6 text-sm font-semibold text-destructive transition hover:bg-muted hover:text-destructive disabled:cursor-not-allowed disabled:opacity-60"
              >
                {rejecting ? "Rejecting..." : "Reject"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const isOwnMessage = (message, currentUser) => {
  if (message?.pending) {
    return true;
  }

  if (
    message?.senderId &&
    currentUser?.id &&
    String(message.senderId) === String(currentUser.id)
  ) {
    return true;
  }

  return String(message?.senderRole || "").toUpperCase() === "FREELANCER";
};

const formatRoleLabel = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" ");

const getMessageRoleLabel = (message, ownMessage) => {
  if (ownMessage) {
    return "Freelancer";
  }

  const senderRole = String(message?.senderRole || "").toUpperCase();
  if (senderRole === "PROJECT_MANAGER") {
    return "Project Manager";
  }

  if (senderRole === "ADMIN") {
    return "Admin";
  }

  if (senderRole === "CLIENT") {
    return "Client";
  }

  if (senderRole) {
    return formatRoleLabel(senderRole);
  }

  return "Client";
};

const updateConversationDetails = (list, targetKey, updater) =>
  sortConversations(
    list.map((conversation) => {
      const conversationKey = getConversationKey(conversation);
      if (conversationKey !== targetKey) {
        return conversation;
      }

      return {
        ...conversation,
        ...(typeof updater === "function" ? updater(conversation) : updater),
      };
    }),
  );

const ChatIconButton = React.forwardRef(({ className, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    className={cn(
      "flex size-9 items-center justify-center rounded-full text-[#8f96a3] transition hover:bg-muted hover:text-foreground dark:hover:bg-white/[0.03] dark:hover:text-white disabled:pointer-events-none disabled:opacity-50",
      className,
    )}
    {...props}
  >
    {children}
  </button>
));
ChatIconButton.displayName = "ChatIconButton";

const ConversationItem = ({
  conversation,
  isActive,
  onSelect,
  unreadCount = 0,
  showOnline = false,
}) => {
  const displayTitle = getConversationDisplayTitle(conversation);
  const displaySubtitle = getConversationDisplaySubtitle(conversation);
  const memberLabel = getConversationMemberLabel(conversation);

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "relative flex w-full items-center gap-3 overflow-hidden rounded-[16px] px-3 py-3 text-left transition",
        isActive
          ? "bg-primary/5 text-foreground before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary"
          : "bg-transparent text-foreground hover:bg-black/[0.03] dark:hover:bg-white/[0.03]",
      )}
    >
      <div className="relative shrink-0">
        <Avatar className="size-11 border border-border">
          <AvatarImage src={conversation.avatar || undefined} alt={displayTitle} />
          <AvatarFallback className="bg-muted text-sm font-semibold text-foreground">
            {getInitials(displayTitle)}
          </AvatarFallback>
        </Avatar>
        {showOnline ? (
          <span className="absolute bottom-0 right-0 size-3 rounded-full border-2 border-card bg-[#22c55e]" />
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <p className={cn("truncate text-[0.98rem] font-semibold", isActive ? "text-primary" : "text-foreground")}>{displayTitle}</p>
          <span
            className={cn(
              "shrink-0 text-[11px]",
              isActive ? "text-muted-foreground" : "text-muted-foreground/80",
            )}
          >
            {formatConversationTimestamp(conversation.lastActivity)}
          </span>
        </div>

        <p
          className={cn(
            "mt-1 truncate text-[13px]",
            isActive ? "text-foreground/80" : "text-muted-foreground",
          )}
        >
          {memberLabel}
        </p>

        <p
          className={cn(
            "mt-1 truncate text-[13px]",
            isActive ? "text-muted-foreground" : "text-muted-foreground/80",
          )}
        >
          {displaySubtitle}
        </p>
      </div>

      {unreadCount > 0 ? (
        <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#ef4444] px-1 text-[10px] font-bold text-white">
          {unreadCount}
        </span>
      ) : null}
    </button>
  );
};

const ChatArea = ({
  conversation,
  messages,
  messageInput,
  onMessageInputChange,
  onSendMessage,
  sending,
  currentUser,
  typingUsers,
  online,
  onFileUpload,
  onDeleteAttachment,
  onClearChat,
  isClearingChat = false,
  loading = false,
  onBack,
}) => {
  const messagesViewportRef = useRef(null);
  const fileInputRef = useRef(null);
  const messageSearchInputRef = useRef(null);
  const composerInputRef = useRef(null);
  const shouldAutoScrollRef = useRef(true);
  const lastConversationKeyRef = useRef("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [filePreview, setFilePreview] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [messageSearch, setMessageSearch] = useState("");
  const deferredMessageSearch = useDeferredValue(messageSearch);
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const conversationTitle = getConversationDisplayTitle(conversation);
  const conversationSubtitle = getConversationDisplaySubtitle(conversation);
  const conversationMembers = getConversationMemberLabel(conversation, currentUser);
  const conversationAvatarLabel = conversationTitle || "Project chat";



  const visibleMessages = useMemo(() => {
    const scopeAllowed = messages.filter(
      (m) => !String(m?.content || "").includes("[SCOPE:CLIENT]")
    );
    const query = deferredMessageSearch.trim().toLowerCase();
    const filteredMessages = !query
      ? scopeAllowed
      : scopeAllowed.filter((message) => {
          const haystack = [
            message?.content,
            message?.attachment?.name,
            message?.senderName,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();

          return haystack.includes(query);
        });

    const dedupedMessages = [];
    const seenMessageKeys = new Set();

    for (const message of filteredMessages) {
      const messageKey = String(
        message?.id ||
          `${message?.conversationId || ""}:${message?.createdAt || ""}:${message?.content || ""}`,
      );

      if (seenMessageKeys.has(messageKey)) {
        continue;
      }

      seenMessageKeys.add(messageKey);
      dedupedMessages.push(message);
    }

    return dedupedMessages;
  }, [deferredMessageSearch, messages]);

  useEffect(() => {
    const viewport = messagesViewportRef.current;
    const conversationKey = getConversationKey(conversation);
    const conversationChanged = lastConversationKeyRef.current !== conversationKey;

    if (conversationChanged) {
      lastConversationKeyRef.current = conversationKey;
      shouldAutoScrollRef.current = true;
    }

    if (!viewport || !shouldAutoScrollRef.current) {
      return;
    }

    const animationFrame = window.requestAnimationFrame(() => {
      viewport.scrollTo({
        top: viewport.scrollHeight,
        behavior: conversationChanged ? "auto" : "smooth",
      });
    });

    return () => window.cancelAnimationFrame(animationFrame);
  }, [conversation, typingUsers.length, visibleMessages.length]);

  useEffect(() => {
    setSelectedFile(null);
    setFilePreview(null);
    setMessageSearch("");
    setShowMessageSearch(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [conversation?.id, conversation?.serviceKey]);

  useEffect(() => {
    if (showMessageSearch) {
      messageSearchInputRef.current?.focus();
    }
  }, [showMessageSearch]);

  const handleMessagesScroll = useCallback(() => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;

    const distanceFromBottom =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 96;
  }, []);

  const handleKeyPress = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  };

  const handleEmojiSelect = (emoji) => {
    const input = composerInputRef.current;
    const currentValue = messageInput || "";
    const selectionStart = input?.selectionStart ?? currentValue.length;
    const selectionEnd = input?.selectionEnd ?? currentValue.length;
    const nextValue =
      `${currentValue.slice(0, selectionStart)}${emoji}${currentValue.slice(selectionEnd)}`;

    onMessageInputChange(nextValue);
    setEmojiPickerOpen(false);

    requestAnimationFrame(() => {
      const nextCaretPosition = selectionStart + emoji.length;
      input?.focus();
      input?.setSelectionRange(nextCaretPosition, nextCaretPosition);
    });
  };

  const handleFileSelect = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_ATTACHMENT_SIZE) {
      alert("File size must be less than 10MB.");
      return;
    }

    setSelectedFile(file);

    if (file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = (loadEvent) => setFilePreview(loadEvent.target?.result || null);
      reader.readAsDataURL(file);
    } else {
      setFilePreview(null);
    }
  };

  const clearFile = () => {
    setSelectedFile(null);
    setFilePreview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSend = async () => {
    if ((!messageInput.trim() && !selectedFile) || uploading) return;

    let attachment = null;

    if (selectedFile && onFileUpload) {
      setUploading(true);
      try {
        attachment = await onFileUpload(selectedFile);
      } catch (error) {
        console.error("Failed to upload file:", error);
        alert("Failed to upload file. Please try again.");
        setUploading(false);
        return;
      }
      setUploading(false);
      clearFile();
    }

    onSendMessage(attachment);
  };

  const isImageAttachment = (attachment) =>
    Boolean(
      attachment?.url && (
        attachment.type?.startsWith("image/") ||
        attachment.url?.match(/\.(jpg|jpeg|png|gif|webp)$/i)
      ),
    );

  const renderMessageStatus = (message, ownsMessage, tone = "default") => {
    const textTone = ownsMessage
      ? tone === "default"
        ? "text-[#8b6d14]"
        : "text-primary-foreground/70"
      : tone === "default"
        ? "text-[#7f8795]"
        : "text-[#9ba3af]";

    return (
      <div className={cn("flex items-center gap-1.5 text-[11px]", textTone)}>
        <span>{formatTime(message.createdAt)}</span>
        {ownsMessage ? (
          message.pending ? (
            <Loader2 className="ml-0.5 size-3 animate-spin" />
          ) : message.readAt ? (
            <CheckCheck className="ml-0.5 size-3.5" strokeWidth={2.5} />
          ) : (
            <Check className="ml-0.5 size-3.5" strokeWidth={2.3} />
          )
        ) : null}
      </div>
    );
  };

  const renderImageAttachment = (attachment, messageId, ownsMessage) => {
    const handleDelete = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (window.confirm("Are you sure you want to delete this attachment?")) {
        await onDeleteAttachment?.(messageId);
      }
    };

    return (
      <div className="group relative overflow-hidden rounded-[10px]">
        <a href={attachment.url} target="_blank" rel="noopener noreferrer">
          <img
            src={attachment.url}
            alt={attachment.name || "Attachment"}
            className="block max-h-[280px] w-full max-w-[320px] rounded-[10px] object-cover"
          />
        </a>

        {ownsMessage && onDeleteAttachment ? (
          <button
            type="button"
            onClick={handleDelete}
            className="absolute right-3 top-3 flex size-8 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition group-hover:opacity-100"
            title="Delete attachment"
          >
            <Trash2 className="size-4" />
          </button>
        ) : null}
      </div>
    );
  };

  const renderAttachment = (attachment, messageId, ownsMessage) => {
    if (!attachment?.url) return null;

    const handleDelete = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (window.confirm("Are you sure you want to delete this attachment?")) {
        await onDeleteAttachment?.(messageId);
      }
    };

    if (isImageAttachment(attachment)) {
      return renderImageAttachment(attachment, messageId, ownsMessage);
    }

    return (
      <div className="group relative mt-3">
        <a
          href={attachment.url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "flex items-center gap-3 rounded-2xl border px-4 py-3 transition hover:border-white/15",
            ownsMessage
              ? "border-black/10 bg-black/10 text-black/80"
              : "border-white/[0.06] bg-white/[0.03] text-[#f1f5f9]",
          )}
        >
          <Paperclip className="size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {attachment.name || "File attachment"}
            </p>
            {attachment.size ? (
              <p className={cn("text-[11px]", ownsMessage ? "text-black/60" : "text-[#8f96a3]")}>
                {formatFileSize(attachment.size)}
              </p>
            ) : null}
          </div>
        </a>

        {ownsMessage && onDeleteAttachment ? (
          <button
            type="button"
            onClick={handleDelete}
            className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition group-hover:opacity-100"
            title="Delete attachment"
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-card">
      <div className="flex items-center justify-between gap-4 border-b border-border bg-card px-5 py-4 md:px-7">
        <div className="flex min-w-0 items-center gap-4">
          {onBack && (
            <button
              onClick={onBack}
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted/50 text-foreground transition-colors hover:bg-muted lg:hidden"
            >
              <ArrowLeft className="size-4.5" />
            </button>
          )}
          <div className={cn("relative shrink-0", showMessageSearch && "hidden sm:block")}>
            <Avatar className="size-12 border border-border">
              <AvatarImage src={conversation?.avatar || undefined} alt={conversationAvatarLabel} />
              <AvatarFallback className="bg-muted text-sm font-semibold text-foreground">
                {getInitials(conversationAvatarLabel)}
              </AvatarFallback>
            </Avatar>
            <span
              className={cn(
                "absolute bottom-0 right-0 size-3 rounded-full border-2 border-card",
                online ? "bg-[#22c55e]" : "bg-muted-foreground",
              )}
            />
          </div>

          <div className={cn("min-w-0", showMessageSearch && "hidden sm:block")}>
            <p className="truncate text-[1.15rem] font-semibold tracking-[-0.3px] text-foreground">
              {conversationTitle}
            </p>
            <p className={cn("truncate text-xs font-medium uppercase tracking-[0.16em]", online ? "text-[var(--primary)]" : "text-muted-foreground")}>
              {online ? `${conversationSubtitle} • Online` : conversationSubtitle}
            </p>
          </div>
        </div>

        <div className={cn("flex shrink-0 items-center gap-2", showMessageSearch && "flex-1")}>
          {showMessageSearch ? (
            <Input
              ref={messageSearchInputRef}
              value={messageSearch}
              onChange={(event) => setMessageSearch(event.target.value)}
              placeholder="Search in chat..."
              className="h-9 w-full rounded-[14px] border-border bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-0 sm:w-[220px]"
            />
          ) : null}

          <ChatIconButton
            aria-label="Search messages"
            onClick={() => {
              if (showMessageSearch && !messageSearch) {
                setShowMessageSearch(false);
                return;
              }

              setShowMessageSearch(true);
            }}
          >
            <Search className="size-4.5" />
          </ChatIconButton>

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition hover:bg-black/[0.05] dark:hover:bg-white/[0.05] hover:text-foreground"
              aria-label="More actions"
            >
              <MoreVertical className="size-4.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-44 rounded-[16px] border-border bg-card p-1.5 text-foreground"
            >
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault();
                  void onClearChat?.();
                }}
                disabled={isClearingChat}
                className="rounded-[12px] px-3 py-2 text-sm text-[#fca5a5] focus:bg-white/[0.05] focus:text-[#fecaca] data-[disabled]:opacity-50"
              >
                {isClearingChat ? "Clearing..." : "Clear chat"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div
        ref={messagesViewportRef}
        onScroll={handleMessagesScroll}
        className="min-h-0 flex-1 overflow-y-auto bg-card px-2 py-6 md:px-2.5 lg:px-3 [scrollbar-color:rgba(255,255,255,0.18)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/[0.16] [&::-webkit-scrollbar-track]:bg-transparent"
      >
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4 pb-4">
          {loading ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 py-12 text-center">
              <Loader2 className="size-8 animate-spin text-[var(--primary)] opacity-85" />
              <p className="text-sm font-medium text-muted-foreground">Loading messages...</p>
            </div>
          ) : null}

          {visibleMessages.map((message, index) => {
            const ownMessage = isOwnMessage(message, currentUser);
            const deleted = message.deleted || message.isDeleted;
            const imageAttachment = isImageAttachment(message.attachment);
            const previousMessage = visibleMessages[index - 1];
            const previousOwnMessage = previousMessage
              ? isOwnMessage(previousMessage, currentUser)
              : null;
            const messageDate = message.createdAt ? new Date(message.createdAt) : new Date();
            const previousDate = previousMessage?.createdAt
              ? new Date(previousMessage.createdAt)
              : null;
            const showDateDivider = !previousDate || !isSameDay(messageDate, previousDate);
            const roleLabel = getMessageRoleLabel(message, ownMessage);
            const previousRoleLabel = previousMessage
              ? getMessageRoleLabel(previousMessage, previousOwnMessage)
              : "";
            const projectManagerName =
              conversation?.projectManagerName || conversation?.projectManager?.fullName || conversation?.projectManager?.name || conversation?.managerName || conversation?.pmName || "";
            // Someone else's message always says who wrote it: "AI project manager", "Project manager (name)",
            // "Client" (by account id from the server; a live message uses its role until the next load).
            const senderKind = ownMessage ? "" : chatSenderKind(message);
            const otherLabel = ownMessage
              ? ""
              : senderKind === "OTHER"
                ? roleLabel
                : chatSenderLabel(message, { pmName: projectManagerName });
            const avatarKind =
              senderKind === "OTHER"
                ? roleLabel.toUpperCase() === "PROJECT MANAGER"
                  ? "PM"
                  : roleLabel.toUpperCase() === "ADMIN"
                    ? "STAFF"
                    : "OTHER"
                : senderKind;
            const showRoleLabel =
              !ownMessage ||
              showDateDivider ||
              !previousMessage ||
              ownMessage !== previousOwnMessage ||
              roleLabel !== previousRoleLabel;

            return (
              <React.Fragment key={message.id || `${message.createdAt || index}-${index}`}>
                {showDateDivider ? (
                  <div className="flex justify-center py-2">
                    <span className="rounded-full border border-border bg-muted px-4 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                      {formatDayDivider(messageDate)}
                    </span>
                  </div>
                ) : null}

                <div className={cn("flex items-end gap-3", ownMessage ? "justify-end" : "justify-start")}>
                  {!ownMessage ? (
                    <Avatar className="hidden size-8 shrink-0 self-end border border-border sm:flex">
                      {avatarKind === "AI" || avatarKind === "PM" ? (
                        <AvatarFallback className="bg-blue-100 text-[11px] font-semibold text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                          {avatarKind === "AI" ? "AI" : "P"}
                        </AvatarFallback>
                      ) : avatarKind === "STAFF" ? (
                        <AvatarFallback className="bg-rose-100 text-[11px] font-semibold text-rose-700 dark:bg-rose-900/30 dark:text-rose-400">
                          A
                        </AvatarFallback>
                      ) : (
                        <>
                          <AvatarImage src={message?.avatar || conversation?.avatar || undefined} alt={message?.senderName || conversationAvatarLabel} />
                          <AvatarFallback className="bg-muted text-[11px] font-semibold text-foreground">
                            {getInitials(message?.senderName || conversationAvatarLabel)}
                          </AvatarFallback>
                        </>
                      )}
                    </Avatar>
                  ) : null}

                  <div
                    className={cn(
                      "flex max-w-[88%] flex-col md:max-w-[74%]",
                      ownMessage ? "items-end" : "items-start",
                    )}
                  >
                    {showRoleLabel ? (() => {
                      if (!ownMessage) {
                        // The client's name after their label ("Client • Rohit"); the AI and PM labels already say who.
                        const partyName = ["CLIENT", "EXPERT", "OTHER"].includes(senderKind) ? String(message?.senderName || "").trim() : "";
                        const showPartyName =
                          partyName &&
                          !["project manager", "catalance ai pm", otherLabel.toLowerCase()].includes(partyName.toLowerCase());
                        return (
                          <p className="mb-1.5 px-1 text-left text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                            {otherLabel}{showPartyName ? ` • ${partyName}` : ""}
                          </p>
                        );
                      }
                      let displaySenderName = message?.senderName || "";
                      if (roleLabel?.toUpperCase() === "PROJECT MANAGER" && displaySenderName.toUpperCase() === "PROJECT MANAGER") {
                        displaySenderName = projectManagerName || displaySenderName;
                      }
                      if (displaySenderName.toUpperCase() === roleLabel?.toUpperCase()) {
                        displaySenderName = "";
                      }
                      return (
                        <p
                          className={cn(
                            "mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.16em]",
                            ownMessage ? "text-right text-[var(--primary)]" : "text-left text-muted-foreground",
                          )}
                        >
                          {roleLabel}{displaySenderName ? ` • ${displaySenderName}` : ""}
                        </p>
                      );
                    })() : null}

                    <div className="flex max-w-full flex-col gap-3">
                      {deleted ? (
                        <div
                          className={cn(
                            "w-fit max-w-full rounded-[20px] px-6 py-4 shadow-[0_18px_45px_-38px_rgba(0,0,0,0.8)]",
                            ownMessage
                              ? "min-w-[96px] rounded-[14px] rounded-br-none bg-primary text-primary-foreground"
                              : "min-w-[96px] rounded-[14px] rounded-bl-none border border-border bg-muted text-foreground/80",
                          )}
                        >
                          <div className="flex items-start gap-2 text-sm italic">
                            <Clock4 className="mt-0.5 size-4 shrink-0 opacity-70" />
                            <span>
                              {ownMessage
                                ? "You deleted this message."
                                : "This message was deleted."}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <>
                          {imageAttachment ? (
                            <div
                              className={cn(
                                "w-fit max-w-full overflow-hidden rounded-[14px] p-1.5 shadow-[0_18px_45px_-38px_rgba(0,0,0,0.8)]",
                                ownMessage
                                  ? "rounded-br-none bg-primary text-primary-foreground"
                                  : "rounded-bl-none border border-border bg-muted",
                              )}
                            >
                              {renderImageAttachment(message.attachment, message.id, ownMessage)}

                              <div
                                className={cn(
                                  "flex items-end gap-2 px-1 pb-0 pt-1.5",
                                  visibleMessageText(message.content) ? "justify-between" : "justify-end",
                                )}
                              >
                                {visibleMessageText(message.content) ? (
                                  <p
                                    className={cn(
                                      "min-w-0 flex-1 whitespace-pre-wrap text-[0.98rem] leading-7",
                                      ownMessage ? "text-primary-foreground" : "text-foreground",
                                    )}
                                    style={{
                                      overflowWrap: "break-word",
                                      wordBreak: "break-word",
                                    }}
                                  >
                                    {(() => {
                                      const text = String(message.content || "").replace(/^\[SCOPE:\w+\]\s*/i, "").replace(/^\[System\]/i, "[Project Manager]").trim();
                                      const isMeeting = /meeting/i.test(text) && (text.includes("scheduled") || text.includes("Invitation") || text.includes("Join"));

                                      if (isMeeting) {
                                        const titleMatch = text.match(/"([^"]+)"/);
                                        const title = titleMatch ? titleMatch[1] : "Project Sync";
                                        const linkMatch = text.match(/https?:\/\/[^\s]+/);
                                        const linkCandidate = linkMatch ? linkMatch[0].replace(/[.,;)]+$/, "") : "";
                                        // Join button only for a real http(s) room link (not the old made-up ones).
                                        const link = isUsableMeetingLink(linkCandidate) ? linkCandidate : null;
                                        const timeMatch = text.match(/scheduled for ([^\n.]+)/i);
                                        const timeStr = timeMatch ? timeMatch[1].replace(/\.?\s*Join Meeting.*$/i, "").trim() : "";

                                        return (
                                          <div className="space-y-2.5 min-w-[220px]">
                                            <div className="flex items-center gap-2 border-b border-current/20 pb-2">
                                              <div className="h-7 w-7 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                                                <CalendarIcon className="h-4 w-4" />
                                              </div>
                                              <div className="min-w-0">
                                                <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">Meeting Scheduled</p>
                                                <p className="text-xs font-semibold truncate">{title}</p>
                                              </div>
                                            </div>
                                            {timeStr && (
                                              <p className="text-[11px] font-medium opacity-90">
                                                📅 {timeStr}
                                              </p>
                                            )}
                                            {link ? (
                                              <div className="pt-1">
                                                <a
                                                  href={link}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  className="inline-flex items-center justify-center gap-1.5 h-8 px-4 rounded-full bg-white text-primary text-xs font-bold shadow-xs hover:bg-white/90 transition-colors"
                                                >
                                                  <span>Join Meeting</span>
                                                  <ExternalLink className="h-3.5 w-3.5" />
                                                </a>
                                              </div>
                                            ) : null}
                                          </div>
                                        );
                                      }

                                      return text;
                                    })()}
                                  </p>
                                ) : null}

                                {renderMessageStatus(message, ownMessage, "inline")}
                              </div>
                            </div>
                          ) : null}

                          {visibleMessageText(message.content) && !imageAttachment ? (
                            <div
                              className={cn(
                                "w-fit max-w-full shadow-[0_18px_45px_-38px_rgba(0,0,0,0.8)]",
                                ownMessage
                                  ? "min-w-[96px] rounded-[12px] rounded-br-none bg-primary px-2.5 py-2 text-primary-foreground"
                                  : "min-w-[96px] rounded-[12px] rounded-bl-none border border-border bg-muted px-2.5 py-2 text-foreground",
                              )}
                            >
                              <div className="flex max-w-full items-end gap-2">
                                <p
                                  className="min-w-0 whitespace-pre-wrap text-[0.96rem] leading-5.5"
                                  style={{
                                    overflowWrap: "break-word",
                                    wordBreak: "break-word",
                                  }}
                                >
                                  {(() => {
                                    const text = visibleMessageText(message.content).replace(/^\[System\]/i, "[Project Manager]").trim();
                                    const isMeeting = /meeting/i.test(text) && (text.includes("scheduled") || text.includes("Invitation") || text.includes("Join"));

                                    if (isMeeting) {
                                      const titleMatch = text.match(/"([^"]+)"/);
                                      const title = titleMatch ? titleMatch[1] : "Project Sync";
                                      const linkMatch = text.match(/https?:\/\/[^\s]+/);
                                      const link = linkMatch ? linkMatch[0] : "https://meet.google.com/cat-sync";
                                      const timeMatch = text.match(/scheduled for ([^\n.]+)/i);
                                      const timeStr = timeMatch ? timeMatch[1].replace(/\.?\s*Join Meeting.*$/i, "").trim() : "";

                                      return (
                                        <div className="space-y-2.5 min-w-[220px]">
                                          <div className="flex items-center gap-2 border-b border-current/20 pb-2">
                                            <div className="h-7 w-7 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                                              <CalendarIcon className="h-4 w-4" />
                                            </div>
                                            <div className="min-w-0">
                                              <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">Meeting Scheduled</p>
                                              <p className="text-xs font-semibold truncate">{title}</p>
                                            </div>
                                          </div>
                                          {timeStr && (
                                            <p className="text-[11px] font-medium opacity-90">
                                              📅 {timeStr}
                                            </p>
                                          )}
                                          <div className="pt-1">
                                            <a
                                              href={link}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center justify-center gap-1.5 h-8 px-4 rounded-full bg-white text-primary text-xs font-bold shadow-xs hover:bg-white/90 transition-colors"
                                            >
                                              <span>Join Meeting</span>
                                              <ExternalLink className="h-3.5 w-3.5" />
                                            </a>
                                          </div>
                                        </div>
                                      );
                                    }

                                    return text;
                                  })()}
                                </p>
                                <div className="shrink-0 self-end">
                                  {renderMessageStatus(message, ownMessage, "inline")}
                                </div>
                              </div>
                            </div>
                          ) : null}

                          {message.attachment && !imageAttachment
                            ? renderAttachment(message.attachment, message.id, ownMessage)
                            : null}
                        </>
                      )}
                    </div>

                    {(deleted || (message.attachment && !visibleMessageText(message.content) && !imageAttachment)) ? (
                      <div className={cn("mt-1.5 px-1", ownMessage ? "flex justify-end" : "")}>
                        {renderMessageStatus(message, ownMessage)}
                      </div>
                    ) : null}
                    <ContactsHiddenNote message={message} own={ownMessage} />
                  </div>
                </div>
              </React.Fragment>
            );
          })}

          {typingUsers.length > 0 && !deferredMessageSearch.trim() ? (
            <div className="flex justify-start">
              <div className="rounded-[20px] border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
                {typingUsers[0]} {typingUsers.length > 1 ? "and others are" : "is"} typing...
              </div>
            </div>
          ) : null}

          {deferredMessageSearch.trim() && visibleMessages.length === 0 ? (
            <div className="flex min-h-[220px] items-center justify-center">
              <div className="text-center">
                <p className="text-sm font-semibold text-foreground">No matching messages</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Try a different search term in this conversation.
                </p>
              </div>
            </div>
          ) : null}

          {!loading && visibleMessages.length === 0 && !deferredMessageSearch.trim() ? (
            <div className="flex h-full items-center justify-center p-6">
              <div className="flex w-full max-w-2xl flex-col items-center justify-center rounded-3xl border-2 border-dashed border-border bg-card px-6 py-20 text-center">
                <div className="mb-6 flex size-16 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <MessageSquare className="size-8" />
                </div>
                <h3 className="text-2xl font-semibold text-foreground">No active messages</h3>
                <p className="mt-2 text-base text-muted-foreground">
                  Start a conversation with {conversationTitle} to discuss project requirements, timelines, and deliverables.
                </p>
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => {
                      onMessageInputChange("Hi, I'm ready to discuss the project requirements and timelines with you.");
                      setTimeout(() => composerInputRef.current?.focus(), 0);
                    }}
                    className="rounded-full bg-[var(--primary)] px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--primary)]/90"
                  >
                    Start a conversation
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="border-t border-border bg-card px-4 py-4 md:px-6">
        {selectedFile ? (
          <div className="mb-4 flex items-center gap-3 rounded-[22px] border border-border bg-card px-4 py-3">
            {filePreview ? (
              <img
                src={filePreview}
                alt="Preview"
                className="size-14 rounded-2xl object-cover"
              />
            ) : (
              <div className="flex size-14 items-center justify-center rounded-2xl bg-white/[0.04] text-[var(--primary)]">
                <Paperclip className="size-5" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{selectedFile.name}</p>
              <p className="text-xs text-muted-foreground">{formatFileSize(selectedFile.size)}</p>
            </div>

            <button
              type="button"
              onClick={clearFile}
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground transition hover:border-muted-foreground hover:text-foreground"
            >
              Remove
            </button>
          </div>
        ) : null}

        <div className="flex items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={handleFileSelect}
            accept="image/*,.pdf,.doc,.docx,.txt,.zip"
          />

          <Popover open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen}>
            <PopoverTrigger asChild>
              <ChatIconButton
                aria-label="Emoji picker"
                disabled={sending || uploading}
              >
                <Smile className="size-5" />
              </ChatIconButton>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              side="top"
              sideOffset={12}
              className="w-[240px] rounded-[18px] border-border bg-card p-3 text-foreground"
            >
              <div className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Insert emoji
              </div>
              <div className="grid grid-cols-6 gap-2">
                {CHAT_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => handleEmojiSelect(emoji)}
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-lg transition hover:scale-110 hover:bg-accent hover:text-accent-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background"
                    aria-label={`Insert ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          <ChatIconButton
            aria-label="Attach file"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending || uploading}
          >
            <Paperclip className="size-5" />
          </ChatIconButton>

          <div className="flex min-h-[52px] flex-1 items-center gap-3 rounded-[22px] border border-border bg-transparent px-4">
            <Input
              ref={composerInputRef}
              value={messageInput}
              onChange={(event) => onMessageInputChange(event.target.value)}
              onKeyDown={handleKeyPress}
              placeholder="Type your message..."
              className="h-12 rounded-none border-0 bg-transparent px-0 text-[15px] text-foreground shadow-none placeholder:text-muted-foreground focus-visible:ring-0 dark:bg-transparent"
              disabled={sending || uploading}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              void handleSend();
            }}
            className="flex size-12 items-center justify-center rounded-full bg-[var(--primary)] text-white transition hover:bg-primary/80 disabled:cursor-not-allowed disabled:bg-[var(--primary)]/60"
            disabled={(sending || uploading) || (!messageInput.trim() && !selectedFile)}
            aria-label="Send message"
          >
            {uploading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <SendHorizontal className="size-5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

const FreelancerChatContent = () => {
  const { user, authFetch, token } = useAuth();
  const { socket: notificationSocket, refreshNotifications, allNotifications = [] } = useNotifications();
  const [searchParams] = useSearchParams();
  const currentFreelancerName = useMemo(() => getDisplayName(user), [user]);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageInput, setMessageInput] = useState("");
  const [sending, setSending] = useState(false);
  const [clearingChat, setClearingChat] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [useSocket, setUseSocket] = useState(SOCKET_ENABLED);
  const [activeTab, setActiveTab] = useState("messages");
  const [conversationSearch, setConversationSearch] = useState("");
  const [requestSearch, setRequestSearch] = useState("");
  const [pendingRequests, setPendingRequests] = useState([]);
  const [selectedRequestId, setSelectedRequestId] = useState(null);
  const [requestAction, setRequestAction] = useState(null);
  const socketRef = useRef(null);
  const pollRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const drafts = useRef({});
  const [typingUsers, setTypingUsers] = useState([]);
  const [online, setOnline] = useState(false);
  const deferredConversationSearch = useDeferredValue(conversationSearch);
  const deferredRequestSearch = useDeferredValue(requestSearch);
  const selectedConversationKey = useMemo(
    () => getConversationKey(selectedConversation),
    [selectedConversation],
  );
  const selectedRequest = useMemo(
    () =>
      pendingRequests.find((request) => String(request.id) === String(selectedRequestId)) ||
      pendingRequests[0] ||
      null,
    [pendingRequests, selectedRequestId],
  );

  const syncMarketplaceRequests = useCallback(() => {
    const currentUserId = normalizeIdentifier(user?.id || user?.sub || user?.userId);
    const currentFreelancerLabel = normalizeComparableText(resolveUserDisplayName(user, ""));
    const storageRequests = readMarketplaceChatRequests();
    
    const notificationRequests = (Array.isArray(allNotifications) ? allNotifications : [])
      .filter((notification) => {
        const type = String(notification?.type || "").toLowerCase();
        return type === "marketplace_request" || type === "marketplace_request_accepted";
      })
      .map(mapMarketplaceNotificationRequest);

    const rawAllRequests = [...storageRequests, ...notificationRequests];
    const allRequests = rawAllRequests.filter(
      (request, index, self) =>
        index === self.findIndex((r) => String(r.requestId || r.id) === String(request.requestId || request.id))
    );
    const matchesFreelancer = (request) => {
      const requestFreelancerId = normalizeIdentifier(
        request?.freelancerId || request?.requestedFreelancerId,
      );
      if (requestFreelancerId && currentUserId) {
        return requestFreelancerId === currentUserId;
      }

      if (!requestFreelancerId && currentFreelancerLabel) {
        return (
          normalizeComparableText(
            request?.freelancerName || request?.requestedFreelancerName || "",
          ) === currentFreelancerLabel
        );
      }

      return false;
    };

    const nextPendingRequests = allRequests.filter(
      (request) =>
        request.status === "pending" &&
        matchesFreelancer(request),
    );
    const acceptedRequestConversations = allRequests
      .filter(
        (request) =>
          request.status === "accepted" &&
          matchesFreelancer(request),
      )
      .map((request) => buildMarketplaceConversationFromRequest(request, "freelancer"));

    setPendingRequests(nextPendingRequests);
    setConversations((previous) => {
      const nonMarketplaceConversations = previous.filter(
        (conversation) => !(conversation.serviceKey && conversation.serviceKey.startsWith("MARKETPLACE_REQUEST:"))
      );

      const dedupedMarketplace = acceptedRequestConversations.filter(mc => {
         const isDuplicate = nonMarketplaceConversations.some(pc => {
            const sameClient = String(pc.clientId) === String(mc.clientId);
            const sameService = String(pc.projectTitle || pc.serviceType || pc.label || "").toLowerCase() === 
                                String(mc.serviceTitle || mc.title || mc.serviceType || mc.label || "").toLowerCase();
            return sameClient && sameService;
         });
         return !isDuplicate;
      });

      return sortConversations([
        ...nonMarketplaceConversations,
        ...dedupedMarketplace,
      ]);
    });
  }, [user?.email, user?.fullName, user?.id, user?.name, user?.sub, user?.userId, allNotifications]);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const fetchMessages = useCallback(async () => {
    if (!conversationId) return;
    try {
      const response = await authFetch(`/chat/conversations/${conversationId}/messages`, {
        method: "GET",
        skipLogoutOn401: true
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch messages (status ${response.status})`);
      }
      const payload = await response.json().catch(() => null);
      const nextMessages =
        payload?.data?.messages || payload?.messages || [];
      const normalized = normalizeChatMessages(nextMessages);
      
      let finalMessages = normalized;
      const conversationKey = selectedConversationKeyRef.current;
      if (conversationKey && conversationKey.startsWith("MARKETPLACE_REQUEST:")) {
        const localMessages = normalizeChatMessages(getMarketplaceConversationMessages(conversationKey));
        const existingIds = new Set(normalized.map(m => String(m.id)));
        const missingLocal = localMessages.filter(m => !existingIds.has(String(m.id)));
        finalMessages = [...missingLocal, ...normalized].sort(
          (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
        );
      }
      if (finalMessages.length > 0) {
        const lastMsg = finalMessages[finalMessages.length - 1];
        if (lastMsg && lastMsg.createdAt) {
          const lastActivityTime = new Date(lastMsg.createdAt).getTime();
          setConversations((prev) => {
            const updated = prev.map((conv) => {
              if (getConversationKey(conv) === selectedConversationKeyRef.current) {
                // Only update if the new time is strictly greater (or it's the first time)
                if (!conv.lastActivity || lastActivityTime > conv.lastActivity) {
                  return { ...conv, lastActivity: lastActivityTime };
                }
              }
              return conv;
            });
            // We can sort if we want, but usually fetching messages doesn't change order if it's already selected
            // But let's sort just in case
            return sortConversations(updated);
          });
        }
      }

      // Only update state if messages actually changed to avoid re-render flicker
      setMessages((prev) => {
        // Skip update if the message count and last message ID match (common poll case)
        if (
          prev.length === finalMessages.length &&
          prev.length > 0 &&
          prev[prev.length - 1]?.id === finalMessages[finalMessages.length - 1]?.id &&
          !prev.some((m) => m.pending)
        ) {
          return prev;
        }
        return finalMessages;
      });
    } catch (error) {
      console.error("Failed to fetch messages:", error);
    } finally {
      setMessagesLoading(false);
    }
  }, [authFetch, conversationId]);

  const emitTyping = () => {
    if (!useSocket || !socketRef.current || !conversationId) return;
    const payload = {
      conversationId,
      typing: true,
      userId: user?.id || socketRef.current.id,
      userName: resolveUserDisplayName(user, "Someone")
    };
    socketRef.current.emit("chat:typing", payload);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => {
      socketRef.current?.emit("chat:typing", {
        ...payload,
        typing: false
      });
    }, 1500);
  };

  const startPolling = useCallback(() => {
    stopPolling();
    fetchMessages();
    pollRef.current = setInterval(fetchMessages, 5000);
  }, [fetchMessages, stopPolling]);

  // Track the active conversation by key so metadata-only updates
  // (e.g. lastActivity bump on send) don't wipe and reload messages.
  const selectedConversationKeyRef = useRef(null);

  useEffect(() => {
    const currentKey = getConversationKey(selectedConversation);
    if (currentKey === selectedConversationKeyRef.current) {
      // Same conversation – nothing to reset.
      return;
    }
    selectedConversationKeyRef.current = currentKey;
    setConversationId(null);
    if (!selectedConversation) {
      setMessages([]);
      setMessagesLoading(false);
      return;
    }
    setMessages([]);
    setMessagesLoading(true);
  }, [selectedConversationKey, selectedConversation]);

  useEffect(() => {
    syncMarketplaceRequests();
  }, [syncMarketplaceRequests]);

  const selectedConversationRef = useRef(selectedConversation);
  useEffect(() => {
    selectedConversationRef.current = selectedConversation;
  }, [selectedConversation]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const handleMarketplaceChatUpdated = () => {
      syncMarketplaceRequests();
    };

    window.addEventListener(MARKETPLACE_CHAT_UPDATED_EVENT, handleMarketplaceChatUpdated);
    window.addEventListener("storage", handleMarketplaceChatUpdated);

    return () => {
      window.removeEventListener(
        MARKETPLACE_CHAT_UPDATED_EVENT,
        handleMarketplaceChatUpdated,
      );
      window.removeEventListener("storage", handleMarketplaceChatUpdated);
    };
  }, [syncMarketplaceRequests]);

  useEffect(() => {
    if (!pendingRequests.length) {
      setSelectedRequestId(null);
      return;
    }

    if (!pendingRequests.some((request) => String(request.id) === String(selectedRequestId))) {
      if (typeof window !== "undefined" && window.innerWidth >= 1024) {
        setSelectedRequestId(pendingRequests[0].id);
      }
    }
  }, [pendingRequests, selectedRequestId]);

  useEffect(() => {
    const currentKey = getConversationKey(selectedConversation);

    if (!currentKey) {
      if (!selectedConversation && conversations.length > 0 && activeTab === "messages") {
        if (typeof window !== "undefined" && window.innerWidth >= 1024) {
          setSelectedConversation(conversations[0]);
        }
      }
      return;
    }

    const matchedConversation = conversations.find(
      (conversation) => getConversationKey(conversation) === currentKey,
    );

    if (!matchedConversation) {
      setSelectedConversation(conversations[0] || null);
      return;
    }

    // Only update if the conversation key actually changed.
    // Metadata-only changes (e.g. lastActivity) should NOT reset
    // the selected conversation and trigger a full message reload.
  }, [activeTab, conversations, selectedConversation]);

  // Load clients that have sent proposals/own projects for this freelancer
  useEffect(() => {
    let cancelled = false;
    const loadConversations = async () => {
      if (!authFetch) {
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        const response = await authFetch("/proposals?as=freelancer");
        const payload = await response.json().catch(() => null);
        const items = Array.isArray(payload?.data) ? payload.data : [];

        const uniq = [];
        const seen = new Set();
        for (const item of items) {
          // Filter: Only show accepted proposals (active projects)
          if (item.status !== "ACCEPTED") continue;
          const projectStatus = (item.project?.status || "").toUpperCase();
          const spentAmount = Number(item.project?.spent || 0);
          const isPaymentPending =
            projectStatus === "AWAITING_PAYMENT" || spentAmount <= 0;
          if (isPaymentPending) continue;

          const owner = item.project?.owner;
          if (!owner?.id) continue;
          
          const projectId = item.project?.id;
          if (!projectId) continue;

          // Create unique key PER PROJECT (not per client)
          // Format: CHAT:PROJECT_ID:CLIENT_ID:FREELANCER_ID
          const sharedKey = `CHAT:${projectId}:${owner.id}:${user?.id || "freelancer"}`;
          
          // Dedupe by project (not by client)
          if (seen.has(sharedKey)) continue;
          seen.add(sharedKey);
          const clientName = resolveUserDisplayName(owner, "Client");
          const businessName = resolveProjectBusinessName(item.project, item);
          const serviceType = resolveProjectServiceType(item.project, item) || SERVICE_LABEL;
          const displayBusinessName = businessName ? toDisplayTitleCase(businessName) : "";

          uniq.push({
            id: projectId, // Use projectId as the conversation id
            clientId: owner.id,
            name: clientName,
            clientName,
            avatar: owner.avatar,
            businessName: displayBusinessName,
            label: serviceType,
            serviceType,
            serviceKey: sharedKey,
            projectTitle: displayBusinessName || item.project?.title || serviceType || "Client Project",
            // Add timestamp for sorting - use backend provided lastActivity if available
            lastActivity: new Date(item.lastActivity || item.updatedAt || item.createdAt || 0).getTime(),
            unreadCount: 0
          });
        }

        const finalList = sortConversations(uniq);
        if (!cancelled) {
          setConversations((previous) => {
            const marketplaceConversations = previous.filter(
              (c) => c.serviceKey && c.serviceKey.startsWith("MARKETPLACE_REQUEST:")
            );
            
            // Deduplicate: If a real project chat already exists for this client and service, 
            // hide the temporary marketplace request conversation.
            const dedupedMarketplace = marketplaceConversations.filter(mc => {
               const isDuplicate = finalList.some(pc => {
                  const sameClient = String(pc.clientId) === String(mc.clientId);
                  const sameService = String(pc.projectTitle || pc.serviceType || pc.label || "").toLowerCase() === 
                                      String(mc.serviceTitle || mc.title || mc.serviceType || mc.label || "").toLowerCase();
                  return sameClient && sameService;
               });
               return !isDuplicate;
            });

            const nextConversations = sortConversations([...finalList, ...dedupedMarketplace]);

            // If we have conversations, select the requested thread first.
            // Otherwise, select null so we show the "empty state".
            if (nextConversations.length > 0) {
              const paramProjectId = searchParams.get("projectId");
              const paramRequestId = searchParams.get("requestId");
              const currentSelectedKey = getConversationKey(selectedConversation);
              let target = null;

              if (paramRequestId) {
                target = nextConversations.find(
                  (conversation) =>
                    String(conversation.id) === String(paramRequestId) ||
                    String(conversation.requestId || "") === String(paramRequestId),
                );

                if (!target && currentSelectedKey) {
                  const selectedConversationRecord = nextConversations.find(
                    (conversation) => getConversationKey(conversation) === currentSelectedKey,
                  );

                  if (
                    selectedConversationRecord &&
                    String(selectedConversationRecord.requestId || selectedConversationRecord.id) ===
                      String(paramRequestId)
                  ) {
                    target = selectedConversationRecord;
                  }
                }

                if (!target) {
                  setSelectedConversation(null);
                  return nextConversations;
                }
              }

              if (!target && !paramRequestId && paramProjectId) {
                target = nextConversations.find((c) => String(c.id) === String(paramProjectId));
              }

              if (!target && !paramRequestId) {
                if (typeof window !== "undefined" && window.innerWidth >= 1024) {
                  target = nextConversations[0];
                }
              }

              if (target) {
                setSelectedConversation(target);
              }
            } else {
              setSelectedConversation(null);
            }

            return nextConversations;
          });
        }
      } catch (error) {
        console.error("Failed to load conversations:", error);
        // Preserve marketplace conversations on error — only clear project-based ones
        if (!cancelled) {
          setConversations((previous) =>
            previous.filter(
              (c) => c.serviceKey && c.serviceKey.startsWith("MARKETPLACE_REQUEST:")
            )
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadConversations();
    return () => {
      cancelled = true;
    };
  }, [authFetch, searchParams, user?.id]);

  useEffect(() => {
    if (!selectedConversation) return;
    let cancelled = false;

    const ensureConversation = async () => {
      const storageKey = migrateChatConversationStorageKey(
        selectedConversation.serviceKey || selectedConversation.id,
      );
      try {
        const stored =
          typeof window !== "undefined" ? window.localStorage.getItem(storageKey) : null;
        if (stored) {
          setConversationId(stored);
          return;
        }
        if (!authFetch || !token) {
          setMessagesLoading(false);
          return;
        }
        const response = await authFetch("/chat/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service: selectedConversation.serviceKey || selectedConversation.label || SERVICE_LABEL,
            projectTitle: selectedConversation.projectTitle || selectedConversation.label || "Project Chat"
          }),
          skipLogoutOn401: true
        });
        if (!response.ok) {
          throw new Error(`Failed to start conversation (status ${response.status})`);
        }
        const payload = await response.json().catch(() => null);
        const conversation = payload?.data || payload;
        if (!cancelled && conversation?.id) {
          setConversationId(conversation.id);
          if (typeof window !== "undefined") {
            window.localStorage.setItem(storageKey, conversation.id);
          }
        } else if (!cancelled) {
          setMessagesLoading(false);
        }
      } catch (error) {
        console.error("Failed to start chat conversation:", error);
        if (!cancelled) {
          setMessagesLoading(false);
        }
      }
    };
    ensureConversation();

    return () => {
      cancelled = true;
    };
  }, [authFetch, selectedConversation, token]);

  useEffect(() => {
    if (!conversationId || !selectedConversation) {
      return undefined;
    }

    const storageKey = migrateChatConversationStorageKey(
      selectedConversation.serviceKey || selectedConversation.id,
    );
    const socket = useSocket && SOCKET_IO_URL ? io(SOCKET_IO_URL, SOCKET_OPTIONS) : null;
    socketRef.current = socket;

    if (!socket) {
      startPolling();
      return () => stopPolling();
    }

    socket.emit("chat:join", {
      conversationId,
      service: selectedConversation.serviceKey || selectedConversation.label || SERVICE_LABEL,
      senderId: user?.id || null
    });

    socket.on("chat:joined", (payload) => {
      if (payload?.conversationId) {
        setConversationId(payload.conversationId);
        // Mark as read immediately upon joining
        socket.emit("chat:read", { conversationId: payload.conversationId, userId: user?.id });
        if (typeof window !== "undefined") {
          window.localStorage.setItem(storageKey, payload.conversationId);
        }
      }
    });

    socket.on("chat:read_receipt", ({ conversationId: cid, readAt }) => {
       if (cid !== conversationId) return;
       setMessages(prev => prev.map(msg => {
         // Mark all messages sent by ME (or as 'user') as read if reader is someone else
         // Simplification: just mark anything unread as read if it's not the reader's own message
         if (String(msg.senderId) === String(user?.id) || msg.senderRole === "FREELANCER") { 
             return { ...msg, readAt: readAt || new Date().toISOString() };
         }
         return msg;
       }));
    });

    socket.on("chat:history", (history = []) => {
      const sorted = [...history].sort(
        (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
      );
      setMessages(sorted);
      setMessagesLoading(false);
    });

    socket.on("chat:message", (message) => {
      setSending(false);
      setMessages((prev) => {
        const filtered = prev.filter(
          (msg) =>
            !msg.pending ||
            // The server's copy may have contact details hidden ("[hidden]").
            !isSameSentText(msg.content, message?.content) ||
            msg.role !== message?.role
        );
        return [...filtered, message];
      });
      
      // Move this conversation to the top (like WhatsApp)
      setConversations((prev) => {
        const updated = prev.map((conv) => {
          if (getConversationKey(conv) === selectedConversationKeyRef.current) {
            return { ...conv, lastActivity: Date.now() };
          }
          return conv;
        });
        return sortConversations(updated);
      });

      // If we are viewing this conversation, mark the new message as read immediately
      if (message.conversationId === conversationId && String(message.senderId) !== String(user?.id)) {
         socket.emit("chat:read", { conversationId, userId: user?.id });
      }
    });

    socket.on("chat:error", (payload) => {
      console.error("Socket error:", payload);
      setSending(false);
      setMessagesLoading(false);
    });

    socket.on("chat:typing", ({ conversationId: cid, typing, userId: uid, userName }) => {
      if (!cid || cid !== conversationId) return;
      if (uid && user?.id && uid === user.id) return;
      setTypingUsers((prev) => {
        const existing = new Map(prev.map((u) => [u.id, u.name]));
        if (typing) {
          existing.set(uid || userName || "unknown", userName || "Someone");
        } else {
          existing.delete(uid || userName || "unknown");
        }
        return Array.from(existing.entries()).map(([id, name]) => ({
          id,
          name
        }));
      });
    });

    socket.on("chat:presence", ({ conversationId: cid, online: list = [] }) => {
      if (!cid || cid !== conversationId) return;
      setOnline(Array.isArray(list) && list.length > 0);
    });

    socket.on("connect_error", (error) => {
      console.error("Socket connection error:", error?.message || error);
      setUseSocket(false);
      stopPolling();
      startPolling();
      socket.disconnect();
    });

    return () => {
      stopPolling();
      if (socket) {
        socket.disconnect();
      }
      socketRef.current = null;
    };
  }, [conversationId, selectedConversation, startPolling, stopPolling, useSocket, user?.id]);

  // Separate effect for global notifications (sorting and unread counts)
  useEffect(() => {
    if (!notificationSocket) return;

    const handleNotification = (data) => {
      console.log("[FreelancerChat] Notification received:", data); // Debug log
      if (data.type === "chat" && data.data) {
         const { service, senderId } = data.data;
         
         setConversations((prev) => {
           console.log("[FreelancerChat] Updating conversations for service:", service, "Sender:", senderId);
           const updated = prev.map(c => {
             const cKey = getConversationKey(c);
             const isMatch = (cKey && cKey === service) || (c.serviceKey && c.serviceKey === service);
             
             if (isMatch) {
               console.log("[FreelancerChat] Matched conversation:", c.name || c.title || cKey);
               // Check if this conversation is currently selected
               const isSelected = cKey === selectedConversationKeyRef.current;
               return { 
                 ...c, 
                 lastActivity: Date.now(),
                 unreadCount: isSelected ? 0 : (c.unreadCount || 0) + 1
               };
             }
             return c;
           });
           
           return sortConversations(updated);
         });
      }
    };
    
    notificationSocket.on("notification:new", handleNotification);
    return () => {
      notificationSocket.off("notification:new", handleNotification);
    };
  }, [notificationSocket, selectedConversation]);

  // Upload file to server and return attachment metadata
  const uploadChatFile = async (file) => {
    const formData = new FormData();
    formData.append("file", file);
    
    const response = await authFetch("/upload/chat", {
      method: "POST",
      body: formData,
      skipLogoutOn401: true
    });
    
    if (!response.ok) {
      throw new Error("Upload failed");
    }
    
    const result = await response.json();
    return {
      name: file.name,
      size: file.size,
      type: file.type,
      url: result.data?.url || result.url
    };
  };

  // Delete attachment from server and update local state
  const deleteAttachment = async (messageId) => {
    try {
      const response = await authFetch(`/upload/chat/${messageId}`, {
        method: "DELETE",
        skipLogoutOn401: true
      });
      
      if (!response.ok) {
        throw new Error("Delete failed");
      }
      
      const result = await response.json();
      
      // Update local messages state - mark as deleted if no content, or just remove attachment
      setMessages((prev) => prev.map((msg) => {
        if (msg.id === messageId) {
          return result.deleted 
            ? { ...msg, attachment: null, deleted: true, content: null }
            : { ...msg, attachment: null };
        }
        return msg;
      }));
    } catch (error) {
      console.error("Failed to delete attachment:", error);
      alert("Failed to delete attachment. Please try again.");
    }
  };

  const handleClearChat = useCallback(async () => {
    if (!conversationId) return;

    const confirmed = window.confirm(
      "Clear all messages in this conversation? This cannot be undone.",
    );

    if (!confirmed) {
      return;
    }

    setClearingChat(true);

    try {
      const response = await authFetch(`/chat/conversations/${conversationId}/messages`, {
        method: "DELETE",
        skipLogoutOn401: true,
      });

      if (!response.ok) {
        throw new Error(`Clear chat failed (status ${response.status})`);
      }

      setMessages([]);
      setTypingUsers([]);

      if (selectedConversationKey) {
        setConversations((previous) =>
          updateConversationDetails(previous, selectedConversationKey, {
            previewText: "No messages yet",
            unreadCount: 0,
          }),
        );
      }
    } catch (error) {
      console.error("Failed to clear chat:", error);
      alert("Failed to clear chat. Please try again.");
    } finally {
      setClearingChat(false);
    }
  }, [authFetch, conversationId, selectedConversationKey]);

  const handleSendMessage = (attachment = null) => {
    const trimmedMessage = messageInput.trim();

    if (!trimmedMessage && !attachment) return;


    const payload = {
      content: trimmedMessage,
      service: selectedConversation?.serviceKey || selectedConversation?.label || SERVICE_LABEL,
      senderId: user?.id || null,
      senderRole: "FREELANCER",
      senderName: currentFreelancerName,
      skipAssistant: true,
      attachment: attachment || undefined,
      conversationId
    };

    setMessages((prev) => [
      ...prev,
      { ...payload, role: "user", pending: true }
    ]);
    setMessageInput("");
    setSending(true);
    
    // Move this conversation to the top immediately when sending (like WhatsApp)
    setConversations((prev) => {
      const updated = prev.map((conv) => {
        if (getConversationKey(conv) === selectedConversationKeyRef.current) {
          return { ...conv, lastActivity: Date.now() };
        }
        return conv;
      });
      return updated.sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
    });
    
    if (useSocket && socketRef.current) {
      socketRef.current.emit("chat:message", payload);
    } else {
      const sender = authFetch
        ? authFetch(`/chat/conversations/${conversationId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            skipLogoutOn401: true
          }).then(async (response) => {
            if (!response.ok) {
              throw new Error(`Send failed (status ${response.status})`);
            }
            const resPayload = await response.json().catch(() => null);
            return resPayload?.data?.message || resPayload?.message || payload;
          })
        : apiClient
            .sendChatMessage({ ...payload, conversationId })
            .then((response) => response?.data?.message || response?.message || payload);

      sender
        .then((userMsg) => {
          setMessages((prev) => {
            const filtered = prev.filter(
              (msg) =>
                !msg.pending ||
                msg.content !== payload.content ||
                msg.role !== "user"
            );
            return [...filtered, userMsg];
          });
        })
        .catch((error) => {
          console.error("Failed to send message via HTTP:", error);
        })
        .finally(() => setSending(false));
    }
  };

  const handleInputChange = (value) => {
    setMessageInput(value);
    emitTyping();
  };

  const handleAcceptRequest = useCallback(async () => {
    if (!selectedRequest || !authFetch) {
      return;
    }

    const requestId = String(selectedRequest?.requestId || selectedRequest?.id || "").trim();
    if (!requestId) {
      return;
    }

    setRequestAction(`accept:${requestId}`);

    try {
      if (selectedConversationKey) {
        drafts.current[selectedConversationKey] = messageInput;
      }

      const response = await authFetch(
        `/notifications/marketplace-request/${encodeURIComponent(requestId)}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "accepted" }),
        },
      );

      if (!response.ok) {
        throw new Error(`Failed to accept request (status ${response.status})`);
      }

      createMarketplaceChatRequest({
        ...selectedRequest,
        id: requestId,
        requestId: requestId,
        status: "accepted",
        requestStatus: "accepted",
        requestSource: selectedRequest.requestSource || "marketplace",
        previewText: selectedRequest.requestMessage || selectedRequest.previewText || "",
        updatedAt: new Date().toISOString(),
      });

      const acceptedRequest = acceptMarketplaceChatRequest(requestId);
      if (!acceptedRequest) {
        return;
      }

      const acceptedConversation = buildMarketplaceConversationFromRequest(
        acceptedRequest,
        "freelancer",
      );

      setActiveTab("messages");
      setSelectedConversation(acceptedConversation);
      setMessageInput(drafts.current[acceptedConversation.serviceKey] || "");
      setMessages(normalizeChatMessages(getMarketplaceConversationMessages(acceptedConversation.serviceKey)));
      setConversations((previous) =>
        sortConversations([
          acceptedConversation,
          ...previous.filter(
            (conversation) =>
              getConversationKey(conversation) !== acceptedConversation.serviceKey,
          ),
        ]),
      );
      await refreshNotifications?.();
    } catch (error) {
      console.error("Failed to accept marketplace request:", error);
      toast.error("Unable to accept this request right now.");
    } finally {
      setRequestAction(null);
    }
  }, [authFetch, messageInput, refreshNotifications, selectedConversationKey, selectedRequest]);

  const handleRejectRequest = useCallback(async () => {
    if (!selectedRequest || !authFetch) {
      return;
    }

    const requestId = String(selectedRequest?.requestId || selectedRequest?.id || "").trim();
    if (!requestId) {
      return;
    }

    setRequestAction('reject:' + requestId);

    try {
      const response = await authFetch(
        `/notifications/marketplace-request/${encodeURIComponent(requestId)}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "declined" }),
        },
      );

      if (!response.ok) {
        throw new Error(`Failed to decline request (status ${response.status})`);
      }

      removeMarketplaceChatRequest(requestId);
      setSelectedRequestId((current) =>
        String(current) === String(requestId) ? null : current,
      );
      toast.success("Request declined.");
      await refreshNotifications?.();
    } catch (error) {
      console.error("Failed to reject marketplace request:", error);
      toast.error("Unable to decline this request right now.");
    } finally {
      setRequestAction(null);
    }
  }, [authFetch, refreshNotifications, selectedRequest]);
  const activeMessages = useMemo(() => messages, [messages]);
  const filteredConversations = useMemo(() => {
    const query = deferredConversationSearch.trim().toLowerCase();

    if (!query) {
      return conversations;
    }

    return conversations.filter((conversation) => {
      const haystack = [
        conversation.name,
        conversation.clientName,
        conversation.businessName,
        conversation.serviceType,
        conversation.projectTitle,
        conversation.label,
        getConversationDisplaySubtitle(conversation),
        getConversationMemberLabel(conversation, user),
        getMessagePreview(conversation),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [conversations, deferredConversationSearch, user]);

  const filteredRequests = useMemo(() => {
    const query = deferredRequestSearch.trim().toLowerCase();

    if (!query) {
      return pendingRequests;
    }

    return pendingRequests.filter((request) => {
      const haystack = [
        request.clientName,
        request.clientBusinessName,
        request.serviceTitle,
        request.serviceType,
        request.requestMessage,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [deferredRequestSearch, pendingRequests]);
  const activeRequest = useMemo(
    () =>
      filteredRequests.find((request) => String(request.id) === String(selectedRequestId)) ||
      filteredRequests[0] ||
      null,
    [filteredRequests, selectedRequestId],
  );

  return (
    <div className="flex-1 flex flex-col relative min-h-screen overflow-hidden bg-background transition-colors duration-300">
      <FreelancerTopBar />

      <main className="flex-1 overflow-y-auto p-4 md:p-8 lg:p-12 z-10 relative scroll-smooth">
        <div className="max-w-[1600px] mx-auto min-h-full">
          <section className="mt-2 md:mt-5 lg:mt-7 flex flex-col gap-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <h1 className="text-[22px] font-semibold tracking-[-0.04em] text-foreground sm:text-4xl md:text-[3.4rem]">
                  Messages
                </h1>
              </div>

              <div className="flex items-center justify-start md:justify-end">
                <div className="inline-flex items-center rounded-full border border-border bg-background p-1 shadow-[0_4px_12px_rgba(0,0,0,0.02)]">
                  <button
                    type="button"
                    onClick={() => setActiveTab("messages")}
                    className={cn(
                      "rounded-full px-6 py-2 text-[0.95rem] font-semibold transition-colors",
                      activeTab === "messages"
                        ? "bg-[var(--primary)] text-white dark:text-[#141414]"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Messages ({conversations.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("requests")}
                    className={cn(
                      "rounded-full px-6 py-2 text-[0.95rem] font-semibold transition-colors",
                      activeTab === "requests"
                        ? "bg-[var(--primary)] text-white dark:text-[#141414]"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Requests ({pendingRequests.length})
                  </button>
                </div>
              </div>
            </div>

            <div className="flex h-[calc(100dvh-14.5rem)] min-h-[500px] w-full flex-col overflow-hidden rounded-[28px] border border-border bg-card lg:h-[calc(100vh-13.5rem)] lg:min-h-[680px] lg:flex-row">
              <aside className={cn(
                "flex w-full shrink-0 flex-col border-b border-border bg-card lg:w-[360px] lg:border-b-0 lg:border-r",
                (selectedConversationKey || selectedRequestId) ? "hidden lg:flex" : "flex"
              )}>
                <div className="px-4 pb-5 pt-5 md:px-6 md:pt-6">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-[#6b7280]" />
                    <Input
                      value={activeTab === "messages" ? conversationSearch : requestSearch}
                      onChange={(event) =>
                        activeTab === "messages"
                          ? setConversationSearch(event.target.value)
                          : setRequestSearch(event.target.value)
                      }
                      placeholder={
                        activeTab === "messages"
                          ? "Search chats..."
                          : "Search requests..."
                      }
                      className="h-11 rounded-[16px] border-border bg-muted/50 pl-11 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-0"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 [scrollbar-color:rgba(255,255,255,0.16)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/[0.14] [&::-webkit-scrollbar-track]:bg-transparent">
                  {loading ? (
                    <div className="flex h-full min-h-[280px] items-center justify-center gap-3 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" />
                      <span>Loading chats...</span>
                    </div>
                  ) : activeTab === "messages" ? (
                    filteredConversations.length > 0 ? (
                      <div className="space-y-2">
                        {filteredConversations.map((conversation) => {
                          const conversationKey = getConversationKey(conversation);
                          const isActive = conversationKey === selectedConversationKey;

                          return (
                            <ConversationItem
                              key={conversationKey}
                              conversation={conversation}
                              isActive={isActive}
                              unreadCount={conversation.unreadCount}
                              showOnline={isActive && online}
                              onSelect={() => {
                                if (selectedConversationKey) {
                                  drafts.current[selectedConversationKey] = messageInput;
                                }

                                const nextKey = getConversationKey(conversation);
                                setActiveTab("messages");
                                setMessageInput(drafts.current[nextKey] || "");
                                setMessages([]);
                                setConversationId(null);
                                setSelectedConversation(conversation);
                                setConversations((prev) =>
                                  prev.map((item) =>
                                    getConversationKey(item) === nextKey
                                      ? { ...item, unreadCount: 0 }
                                      : item,
                                  ),
                                );
                              }}
                            />
                          );
                        })}
                      </div>
                    ) : conversations.length > 0 ? (
                      <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 text-center">
                        <div className="rounded-full border border-border bg-muted p-4 text-primary">
                          <Search className="size-5" />
                        </div>
                        <p className="mt-4 text-base font-semibold text-foreground">
                          No matching conversations
                        </p>
                        <p className="mt-2 text-sm text-muted-foreground">
                          Try a different client name, member name, or service type.
                        </p>
                      </div>
                    ) : (
                      <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 text-center">
                        <div className="rounded-full border border-border bg-muted p-4 text-primary">
                          <SendHorizontal className="size-5" />
                        </div>
                        <p className="mt-4 text-base font-semibold text-foreground">
                          No conversations yet
                        </p>
                        <p className="mt-2 text-sm text-muted-foreground">
                          Accepted project collaborations and accepted marketplace requests will appear here automatically.
                        </p>
                      </div>
                    )
                  ) : filteredRequests.length > 0 ? (
                    <div className="space-y-3">
                      {filteredRequests.map((request) => (
                        <RequestListItem
                          key={request.id}
                          request={request}
                          isActive={String(request.id) === String(activeRequest?.id)}
                          onSelect={() => setSelectedRequestId(request.id)}
                        />
                      ))}
                    </div>
                  ) : pendingRequests.length > 0 ? (
                    <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 text-center">
                      <div className="rounded-full border border-border bg-muted p-4 text-primary">
                        <Search className="size-5" />
                      </div>
                      <p className="mt-4 text-base font-semibold text-foreground">
                        No matching requests
                      </p>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Try a different requester name or service title.
                      </p>
                    </div>
                  ) : (
                    <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 text-center">
                      <div className="rounded-full border border-border bg-muted p-4 text-primary">
                        <X className="size-5" />
                      </div>
                      <p className="mt-4 text-base font-semibold text-foreground">
                        No pending requests
                      </p>
                      <p className="mt-2 text-sm text-muted-foreground">
                        New client requests from the marketplace will land here for review.
                      </p>
                    </div>
                  )}
                </div>
              </aside>

              <div className={cn(
                "min-h-0 min-w-0 flex-1 flex-col",
                (selectedConversationKey || selectedRequestId) ? "flex" : "hidden lg:flex"
              )}>
                {loading ? (
                  <div className="flex h-full min-h-0 items-center justify-center bg-card px-6 py-12 md:py-16">
                    <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
                      <Loader2 className="size-6 animate-spin text-primary" />
                      <span>Loading chat...</span>
                    </div>
                  </div>
                ) : activeTab === "requests" ? (
                  <RequestDetailsPanel
                    request={activeRequest}
                    onAccept={handleAcceptRequest}
                    onReject={handleRejectRequest}
                    accepting={requestAction === `accept:${activeRequest?.id}`}
                    rejecting={requestAction === `reject:${activeRequest?.id}`}
                    onBack={() => setSelectedRequestId(null)}
                  />
                ) : selectedConversation ? (
                  <ChatArea
                    conversation={selectedConversation}
                    messages={activeMessages}
                    messageInput={messageInput}
                    onMessageInputChange={handleInputChange}
                    onSendMessage={handleSendMessage}
                    onFileUpload={uploadChatFile}
                    onDeleteAttachment={deleteAttachment}
                    sending={sending}
                    currentUser={user}
                    typingUsers={typingUsers.map((u) => u.name)}
                    online={online}
                    onClearChat={handleClearChat}
                    isClearingChat={clearingChat}
                    loading={messagesLoading}
                    onBack={() => setSelectedConversation(null)}
                  />
                ) : (
                  <div className="flex h-full min-h-0 items-center justify-center bg-card px-6 py-12 md:py-16">
                    <div className="max-w-md text-center">
                      <div className="mx-auto flex size-16 items-center justify-center rounded-full border border-border bg-muted text-primary">
                        <SendHorizontal className="size-6" />
                      </div>
                      <h2 className="mt-5 text-2xl font-semibold text-foreground">
                        Select a conversation
                      </h2>
                      <p className="mt-3 text-sm leading-6 text-muted-foreground">
                        Pick a project thread from the left to review updates, reply to clients, and keep delivery moving.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};

const FreelancerChat = () => <FreelancerChatContent />;

export default FreelancerChat;











