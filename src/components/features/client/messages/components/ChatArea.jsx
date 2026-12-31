import React, {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import Check from "lucide-react/dist/esm/icons/check";
import CheckCheck from "lucide-react/dist/esm/icons/check-check";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import Clock4 from "lucide-react/dist/esm/icons/clock-4";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import MoreVertical from "lucide-react/dist/esm/icons/more-vertical";
import Paperclip from "lucide-react/dist/esm/icons/paperclip";
import Search from "lucide-react/dist/esm/icons/search";
import SendHorizontal from "lucide-react/dist/esm/icons/send-horizontal";
import Smile from "lucide-react/dist/esm/icons/smile";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import CalendarIcon from "lucide-react/dist/esm/icons/calendar";
import { cn } from "@/shared/lib/utils";
import { isUsableMeetingLink } from "@/shared/lib/pm-workspace";
import { chatSenderKind, chatSenderLabel } from "@/shared/lib/chat-labels";
import ContactsHiddenNote from "@/components/common/ContactsHiddenNote";
import {
  CHAT_EMOJIS,
  formatDayDivider,
  formatFileSize,
  formatTime,
  getConversationDisplaySubtitle,
  getConversationDisplayTitle,
  getConversationKey,
  getConversationMemberLabel,
  getInitials,
  getMessageRoleLabel,
  isOwnMessage,
  MAX_ATTACHMENT_SIZE,
  PDF_FILE_REGEX,
} from "../utils";

const PdfAttachmentPreview = lazy(() => import("./PdfAttachmentPreview"));

const PREVIEWABLE_IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "bmp",
  "avif",
  "svg",
]);

// PM messages carry a "[SCOPE:CLIENT|FREELANCER|BOTH]" tag for who may see them; never show the tag itself.
const visibleMessageText = (content) => String(content || "").replace(/^\[SCOPE:\w+\]\s*/i, "").trim();
const getFileExtension = (value = "") => {
  const match = String(value).toLowerCase().match(/\.([a-z0-9]+)(?:[?#].*)?$/);
  return match?.[1] || "";
};

const isTiffFile = (file) => {
  const mimeType = String(file?.type || "").toLowerCase();
  const extension = getFileExtension(file?.name || file?.url || "");
  return mimeType.includes("image/tiff") || extension === "tif" || extension === "tiff";
};

const isPreviewableImageFile = (file) => {
  if (!file) return false;

  const mimeType = String(file.type || "").toLowerCase();
  const extension = getFileExtension(file.name || file.url || "");

  if (isTiffFile(file)) {
    return false;
  }

  return mimeType.startsWith("image/") || PREVIEWABLE_IMAGE_EXTENSIONS.has(extension);
};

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

const ChatArea = React.memo(function ChatArea({
  conversation,
  messages,
  loadingMessages,
  onSendMessage,
  sending,
  currentUser,
  typingUsers,
  online,
  onTyping,
  onFileUpload,
  onDeleteAttachment,
  onClearChat,
  isClearingChat = false,
  chatUnlocked = false,
  drafts,
  mobileView = false,
  onBack,
}) {
  const messagesViewportRef = useRef(null);
  const fileInputRef = useRef(null);
  const messageSearchInputRef = useRef(null);
  const composerInputRef = useRef(null);
  const shouldAutoScrollRef = useRef(true);
  const lastConversationKeyRef = useRef("");
  const conversationKey = getConversationKey(conversation);
  const [messageInput, setMessageInput] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [filePreview, setFilePreview] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [messageSearch, setMessageSearch] = useState("");
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const deferredMessageSearch = useDeferredValue(messageSearch);

  const conversationTitle = getConversationDisplayTitle(conversation);
  const conversationSubtitle = getConversationDisplaySubtitle(
    conversation,
    currentUser,
  );
  // Names a human PM whose live message carries no real name ("Project manager (name)").
  const projectManagerName =
    conversation?.projectManagerName ||
    conversation?.projectManager?.fullName ||
    conversation?.projectManager?.name ||
    conversation?.managerName ||
    conversation?.pmName ||
    "";

  const visibleMessages = useMemo(() => {
    const scopeAllowed = messages.filter(
      (m) => !String(m?.content || "").includes("[SCOPE:FREELANCER]")
    );
    const query = deferredMessageSearch.trim().toLowerCase();
    const filteredMessages = !query
      ? scopeAllowed
      : scopeAllowed.filter((message) =>
          [message?.content, message?.attachment?.name, message?.senderName]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(query),
        );

    const dedupedMessages = [];
    const seenMessageKeys = new Set();
    for (const message of filteredMessages) {
      const messageKey = String(
        message?.id || `${message?.conversationId || ""}:${message?.createdAt || ""}:${message?.content || ""}`,
      );
      if (seenMessageKeys.has(messageKey)) {
        continue;
      }
      seenMessageKeys.add(messageKey);
      dedupedMessages.push(message);
    }

    if (
      dedupedMessages.length > 0 ||
      query ||
      !conversation?.isMarketplaceRequestChat
    ) {
      return dedupedMessages;
    }

    const fallbackContent =
      conversation?.previewText || conversation?.requestMessage || "";

    if (!String(fallbackContent || "").trim()) {
      return filteredMessages;
    }

    return [
      {
        id: String(conversationKey || "marketplace") + ":seeded-request",
        conversationId: conversationKey || conversation?.conversationId || null,
        content: fallbackContent,
        senderId: conversation?.clientId || null,
        senderRole: "CLIENT",
        senderName: conversation?.clientName || conversationTitle,
        createdAt: conversation?.createdAt || new Date().toISOString(),
      },
    ];
  }, [
    conversation,
    conversationKey,
    conversationTitle,
    currentUser?.displayName,
    currentUser?.fullName,
    currentUser?.id,
    currentUser?.name,
    deferredMessageSearch,
    messages,
  ]);

  useEffect(() => {
    setMessageInput(drafts?.getDraft?.(conversationKey) || "");
    setSelectedFile(null);
    setFilePreview(null);
    setMessageSearch("");
    setShowMessageSearch(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [conversationKey, drafts]);
  useEffect(() => {
    if (!selectedFile) {
      setFilePreview(null);
      return undefined;
    }

    if (!isPreviewableImageFile(selectedFile)) {
      setFilePreview(null);
      return undefined;
    }

    const objectUrl = URL.createObjectURL(selectedFile);
    setFilePreview(objectUrl);

    return () => URL.revokeObjectURL(objectUrl);
  }, [selectedFile]);

  useEffect(() => {
    if (showMessageSearch) {
      messageSearchInputRef.current?.focus();
    }
  }, [showMessageSearch]);

  useEffect(() => {
    const viewport = messagesViewportRef.current;
    const conversationChanged = lastConversationKeyRef.current !== conversationKey;

    if (conversationChanged) {
      lastConversationKeyRef.current = conversationKey;
      shouldAutoScrollRef.current = true;
    }

    if (!viewport || !shouldAutoScrollRef.current) {
      return undefined;
    }

    const frame = window.requestAnimationFrame(() => {
      viewport.scrollTo({
        top: viewport.scrollHeight,
        behavior: conversationChanged ? "auto" : "smooth",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [conversationKey, typingUsers.length, visibleMessages.length]);

  const handleMessagesScroll = useCallback(() => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;

    const distanceFromBottom =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 96;
  }, []);

  const handleInputChange = useCallback(
    (value) => {
      setMessageInput(value);
      drafts?.setDraft?.(conversationKey, value);
      onTyping?.();
    },
    [conversationKey, drafts, onTyping],
  );

  const clearFile = useCallback(() => {
    setSelectedFile(null);
    setFilePreview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  const handleSend = useCallback(async () => {
    if (!chatUnlocked || (!messageInput.trim() && !selectedFile) || uploading) {
      return;
    }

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
    }

    const sent = await onSendMessage?.({
      text: messageInput,
      attachment,
    });

    if (sent !== false) {
      clearFile();
      handleInputChange("");
    }
  }, [
    chatUnlocked,
    clearFile,
    handleInputChange,
    messageInput,
    onFileUpload,
    onSendMessage,
    selectedFile,
    uploading,
  ]);

  const isImageAttachment = useCallback(
    (attachment) => Boolean(attachment?.url && isPreviewableImageFile(attachment)),
    [],
  );
  const isPdfAttachment = useCallback(
    (attachment) =>
      Boolean(
        attachment?.url &&
          (String(attachment.type || "").toLowerCase().includes("application/pdf") ||
            PDF_FILE_REGEX.test(String(attachment.name || "")) ||
            PDF_FILE_REGEX.test(String(attachment.url || ""))),
      ),
    [],
  );

  const handleFileSelect = useCallback(
    (event) => {
      if (!chatUnlocked) return;
      const file = event.target.files?.[0];
      if (!file) return;
      if (file.size > MAX_ATTACHMENT_SIZE) {
        alert("File size must be less than 10MB.");
        return;
      }

      setSelectedFile(file);

    },
    [chatUnlocked],
  );

  const renderStatus = useCallback((message, ownsMessage) => {
    return (
      <div
        className={cn(
          "flex items-center gap-1.5 text-[11px]",
          ownsMessage ? "text-primary-foreground/70" : "text-[#8f96a3]",
        )}
      >
        <span>{formatTime(message.createdAt)}</span>
        {ownsMessage ? (
          message.pending ? (
            <Loader2 className="size-3 animate-spin" />
          ) : message.readAt ? (
            <CheckCheck className="size-3.5" strokeWidth={2.5} />
          ) : (
            <Check className="size-3.5" strokeWidth={2.3} />
          )
        ) : null}
      </div>
    );
  }, []);

  const renderAttachmentBlock = useCallback(
    (message, ownsMessage) => {
      const attachment = message?.attachment;
      if (!attachment?.url) return null;

      const handleDelete = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (window.confirm("Are you sure you want to delete this attachment?")) {
          await onDeleteAttachment?.(message.id);
        }
      };

      if (isImageAttachment(attachment)) {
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
              >
                <Trash2 className="size-4" />
              </button>
            ) : null}
          </div>
        );
      }

      if (isTiffFile(attachment)) {
        return (
          <div className="group relative max-w-[180px] overflow-hidden rounded-[10px] p-0">
            <a href={attachment.url} target="_blank" rel="noopener noreferrer" className="block">
              <div className="flex items-center gap-2 rounded-[8px] bg-white px-2 py-2 text-left">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[8px] font-bold tracking-[0.16em] text-white">
                  TIF
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-semibold leading-4 text-slate-900">
                    TIFF file
                  </p>
                  <p className="truncate text-[10px] leading-4 text-slate-600">
                    {attachment.name || "Preview unavailable"}
                  </p>
                </div>
              </div>
            </a>
            {ownsMessage && onDeleteAttachment ? (
              <button
                type="button"
                onClick={handleDelete}
                className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition group-hover:opacity-100"
              >
                <Trash2 className="size-3" />
              </button>
            ) : null}
          </div>
        );
      }

      if (isPdfAttachment(attachment)) {
        return (
          <div className="group relative max-w-[340px] overflow-hidden rounded-[12px] border border-border bg-muted/50 dark:border-white/[0.06] dark:bg-[#1d1d1d] p-1.5">
            <a href={attachment.url} target="_blank" rel="noopener noreferrer">
              <Suspense
                fallback={
                  <div className="flex h-[168px] items-center justify-center rounded-[8px] bg-white">
                    <Loader2 className="size-4 animate-spin text-[#14532d]" />
                  </div>
                }
              >
                <PdfAttachmentPreview attachment={attachment} />
              </Suspense>
            </a>
            {ownsMessage && onDeleteAttachment ? (
              <button
                type="button"
                onClick={handleDelete}
                className="absolute right-4 top-4 flex size-8 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition group-hover:opacity-100"
              >
                <Trash2 className="size-4" />
              </button>
            ) : null}
            <div className="flex items-center gap-3 px-2 py-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[#e11d48] text-[10px] font-bold tracking-[0.18em] text-white">
                PDF
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground dark:text-[#f8fafc]">
                  {attachment.name || "PDF attachment"}
                </p>
                <p className="text-xs text-muted-foreground dark:text-[#cbd5e1]">
                  {["PDF", formatFileSize(attachment.size)].filter(Boolean).join(" • ")}
                </p>
              </div>
            </div>
          </div>
        );
      }

      return (
        <div className="group relative">
          <a
            href={attachment.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "flex items-center gap-3 rounded-2xl border px-4 py-3",
              ownsMessage
                ? "border-black/10 bg-black/10 text-black/80"
                : "border-border bg-muted text-foreground dark:border-white/[0.06] dark:bg-white/[0.03] dark:text-[#f1f5f9]",
            )}
          >
            <Paperclip className="size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {attachment.name || "File attachment"}
              </p>
              {attachment.size ? (
                <p className="text-[11px] text-[#8f96a3]">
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
            >
              <Trash2 className="size-3.5" />
            </button>
          ) : null}
        </div>
      );
    },
    [isImageAttachment, isPdfAttachment, onDeleteAttachment],
  );
  const selectedFileIsTiff = selectedFile ? isTiffFile(selectedFile) : false;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-card">
      <div
        className={cn(
          "sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-card dark:border-white/[0.06]",
          mobileView ? "px-4 py-3" : "px-5 py-4 md:px-7",
        )}
      >
        <div className="flex min-w-0 items-center gap-3 md:gap-4">
          {mobileView ? (
            <button
              type="button"
              onClick={onBack}
              className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-foreground transition hover:bg-accent dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white dark:hover:bg-white/[0.06]"
              aria-label="Back to conversations"
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : null}
          <div className="relative shrink-0">
            <Avatar className={cn("border border-border dark:border-white/10", mobileView ? "size-11" : "size-12")}>
              <AvatarImage src={conversation?.avatar || undefined} alt={conversationTitle} />
              <AvatarFallback className="bg-muted text-sm font-semibold text-foreground dark:bg-[#2b2b31] dark:text-white">
                {getInitials(conversationTitle)}
              </AvatarFallback>
            </Avatar>
            <span
              className={cn(
                "absolute bottom-0 right-0 size-3 rounded-full border-2 border-card",
                online ? "bg-[#22c55e]" : "bg-[#6b7280]",
              )}
            />
          </div>
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "truncate font-semibold tracking-[-0.3px] text-foreground dark:text-white",
                mobileView ? "text-[1rem]" : "text-[1.15rem]",
              )}
            >
              {conversationTitle}
            </p>
            <p className="truncate text-[13px] text-muted-foreground">
              {conversationSubtitle || "Project chat"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {showMessageSearch ? (
            <Input
              ref={messageSearchInputRef}
              value={messageSearch}
              onChange={(event) => setMessageSearch(event.target.value)}
              placeholder="Search in chat..."
              className={cn(
                "h-9 rounded-[14px] border-border bg-muted px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-0 dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-white",
                mobileView
                  ? "w-[38vw] min-w-[116px] max-w-[180px]"
                  : "w-[220px]",
              )}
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
            <DropdownMenuTrigger className="flex size-9 items-center justify-center rounded-full text-[#8f96a3] transition hover:bg-muted hover:text-foreground dark:hover:bg-white/[0.03] dark:hover:text-white">
              <MoreVertical className="size-4.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-44 rounded-[16px] border-border bg-popover p-1.5 text-foreground dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:text-white"
            >
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault();
                  void onClearChat?.();
                }}
                disabled={isClearingChat}
                className="rounded-[12px] px-3 py-2 text-sm text-destructive focus:bg-destructive/10 focus:text-destructive dark:text-[#fca5a5] dark:focus:bg-white/[0.05] dark:focus:text-[#fecaca] data-[disabled]:opacity-50"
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
        className="relative min-h-0 flex-1 overflow-y-scroll bg-card px-3 py-6 [scrollbar-gutter:stable] [scrollbar-color:rgba(0,0,0,0.15)_transparent] dark:[scrollbar-color:rgba(255,255,255,0.18)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/[0.12] dark:[&::-webkit-scrollbar-thumb]:bg-white/[0.16] [&::-webkit-scrollbar-track]:bg-transparent"
      >
        {loadingMessages ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center py-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-muted/95 px-4 py-1.5 text-xs text-muted-foreground backdrop-blur dark:border-white/[0.06] dark:bg-[#1a1a1a]/95 dark:text-[#cbd5e1]">
              <Loader2 className="size-3.5 animate-spin" />
              Loading conversation...
            </div>
          </div>
        ) : null}
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4 pb-4">
          {visibleMessages.map((message, index) => {
            const ownsMessage = isOwnMessage(message, currentUser, conversation);
            const previousMessage = visibleMessages[index - 1];
            const previousOwnMessage = previousMessage
              ? isOwnMessage(previousMessage, currentUser, conversation)
              : null;
            const messageDate = message.createdAt ? new Date(message.createdAt) : new Date();
            const previousDate = previousMessage?.createdAt ? new Date(previousMessage.createdAt) : null;
            const showDateDivider =
              !previousDate || messageDate.toDateString() !== previousDate.toDateString();
            const roleLabel = getMessageRoleLabel(message, ownsMessage, conversation);
            const previousRoleLabel = previousMessage
              ? getMessageRoleLabel(previousMessage, previousOwnMessage, conversation)
              : "";
            // Someone else's message always says who wrote it: "AI project manager", "Project manager (name)",
            // "Expert" (by account id from the server; a live message uses its role until the next load).
            const senderKind = ownsMessage ? "" : chatSenderKind(message);
            const otherLabel = ownsMessage
              ? ""
              : senderKind === "OTHER"
                ? roleLabel.replace(/^Freelancer$/i, "Expert")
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
              !ownsMessage ||
              showDateDivider ||
              !previousMessage ||
              ownsMessage !== previousOwnMessage ||
              roleLabel !== previousRoleLabel;

            return (
              <React.Fragment key={message.id || `${message.createdAt || index}-${index}`}>
                {showDateDivider ? (
                  <div className="flex justify-center py-2">
                    <span className="inline-flex h-7 items-center justify-center rounded-full border border-border bg-muted px-4 text-center text-[11px] font-semibold uppercase leading-none tracking-[0.18em] text-muted-foreground dark:border-white/[0.06] dark:bg-[#1a1a1a]">
                      {formatDayDivider(messageDate)}
                    </span>
                  </div>
                ) : null}
                <div className={cn("flex items-end gap-3", ownsMessage ? "justify-end" : "justify-start")}>
                  {!ownsMessage ? (
                    <Avatar className="hidden size-8 shrink-0 self-end border border-border dark:border-white/10 sm:flex">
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
                          <AvatarImage src={message?.avatar || conversation?.avatar || undefined} alt={message?.senderName || conversationTitle} />
                          <AvatarFallback className="bg-muted text-[11px] font-semibold text-foreground dark:bg-[#2b2b31] dark:text-white">
                            {getInitials(message?.senderName || conversationTitle)}
                          </AvatarFallback>
                        </>
                      )}
                    </Avatar>
                  ) : null}
                  <div className={cn("flex max-w-[88%] flex-col md:max-w-[74%]", ownsMessage ? "items-end" : "items-start")}>
                    {showRoleLabel ? (() => {
                      if (!ownsMessage) {
                        // The client's or the expert's name after their label ("Expert • Ravi"); the AI and PM labels already say who.
                        const partyName = ["CLIENT", "EXPERT", "OTHER"].includes(senderKind) ? String(message?.senderName || "").trim() : "";
                        const showPartyName =
                          partyName &&
                          !["project manager", "catalance ai pm", otherLabel.toLowerCase()].includes(partyName.toLowerCase());
                        return (
                          <p className="mb-1.5 px-1 text-left text-[10px] font-semibold uppercase tracking-[0.16em] text-[#94a3b8]">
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
                        <p className={cn("mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.16em]", ownsMessage ? "text-right text-[var(--primary)]" : "text-left text-[#94a3b8]")}>
                          {roleLabel}{displaySenderName ? ` • ${displaySenderName}` : ""}
                        </p>
                      );
                    })() : null}
                    {message.deleted || message.isDeleted ? (
                      <div className={cn("rounded-[14px] border px-4 py-3 text-sm italic", ownsMessage ? "border-black/10 bg-primary text-primary-foreground" : "border-border bg-muted text-muted-foreground dark:border-white/[0.06] dark:bg-[#1d1d1d] dark:text-[#8f96a3]")}>
                        <div className="flex items-start gap-2">
                          <Clock4 className="mt-0.5 size-4 shrink-0 opacity-70" />
                          <span>{ownsMessage ? "You deleted this message." : "This message was deleted."}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex max-w-full flex-col gap-3">
                        {message.attachment ? (
                          <div className={cn(
                            "w-fit max-w-full overflow-hidden rounded-[14px] p-1.5 shadow-[0_18px_45px_-38px_rgba(0,0,0,0.8)]",
                            ownsMessage
                              ? "rounded-br-none bg-primary text-primary-foreground"
                              : "rounded-bl-none border border-border bg-muted dark:border-white/[0.06] dark:bg-[#1d1d1d]",
                          )}>
                            {renderAttachmentBlock(message, ownsMessage)}
                            {visibleMessageText(message.content) ? (
                              <div className={cn(
                                "flex items-end gap-2 px-1 pb-0 pt-1.5",
                                visibleMessageText(message.content) ? "justify-between" : "justify-end",
                              )}>
                                <p
                                  className={cn(
                                    "min-w-0 flex-1 whitespace-pre-wrap text-[0.96rem] leading-6",
                                    ownsMessage ? "text-primary-foreground" : "text-foreground dark:text-[#f1f5f9]",
                                  )}
                                  style={{ overflowWrap: "break-word", wordBreak: "break-word" }}
                                >
                                  {visibleMessageText(message.content).replace(/^\[System\]/i, "[Project Manager]")}
                                </p>
                                {renderStatus(message, ownsMessage, "inline")}
                              </div>
                            ) : (
                              <div className="flex justify-end px-1 pt-1">
                                {renderStatus(message, ownsMessage, "inline")}
                              </div>
                            )}
                          </div>
                        ) : null}

                        {message.content && !message.attachment ? (
                          <div
                            className={cn(
                              "w-fit max-w-full shadow-[0_18px_45px_-38px_rgba(0,0,0,0.8)]",
                              ownsMessage
                                ? "min-w-[96px] rounded-[12px] rounded-br-none bg-primary px-2.5 py-2 text-primary-foreground"
                                : "min-w-[96px] rounded-[12px] rounded-bl-none border border-border bg-muted px-2.5 py-2 text-foreground dark:border-white/[0.06] dark:bg-[#1d1d1d] dark:text-[#f1f5f9]",
                            )}
                          >
                            <div className="flex max-w-full items-end gap-2">
                              <div className="min-w-0 flex-1">
                                {(() => {
                                  const raw = String(message.content || "");
                                  const text = raw.replace(/^\[SCOPE:\w+\]\s*/i, "").replace(/^\[System\]/i, "[Project Manager]").trim();
                                  const isMeeting = /meeting/i.test(text) && (text.includes("scheduled") || text.includes("Invitation") || text.includes("Join") || text.includes("Project Sync"));

                                  if (isMeeting) {
                                    const titleMatch = text.match(/"([^"]+)"/);
                                    const title = titleMatch ? titleMatch[1] : "Project Sync";
                                    const linkMatch = text.match(/https?:\/\/[^\s]+/);
                                    const linkCandidate = linkMatch ? linkMatch[0].replace(/[.,;)]+$/, "") : "";
                                    // Join button only for a real http(s) room link (not the old made-up ones).
                                    const link = isUsableMeetingLink(linkCandidate) ? linkCandidate : null;
                                    const timeMatch = text.match(/scheduled for ([^\n.]+)/i);
                                    let timeStr = timeMatch ? timeMatch[1].replace(/\.?\s*Join Meeting.*$/i, "").trim() : "";

                                    if (!timeStr) {
                                      const fallbackTime = text.match(/\b\d{1,2}\/\d{1,2}\/\d{4}[^.]*/);
                                      if (fallbackTime) {
                                        timeStr = fallbackTime[0].trim();
                                      }
                                    }

                                    return (
                                      <div className="space-y-2.5 min-w-[220px] p-0.5">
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

                                  return (
                                    <p
                                      className="whitespace-pre-wrap text-[0.96rem] leading-5.5"
                                      style={{ overflowWrap: "break-word", wordBreak: "break-word" }}
                                    >
                                      {text}
                                    </p>
                                  );
                                })()}
                              </div>
                              <div className="shrink-0 self-end">
                                {renderStatus(message, ownsMessage, "inline")}
                              </div>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )}
                    <ContactsHiddenNote message={message} own={ownsMessage} />
                  </div>
                </div>
              </React.Fragment>
            );
          })}

          {typingUsers.length > 0 && !deferredMessageSearch.trim() ? (
            <div className="flex justify-start">
              <div className="rounded-[20px] border border-border bg-muted px-4 py-3 text-sm text-muted-foreground dark:border-white/[0.06] dark:bg-[#1d1d1d] dark:text-[#8f96a3]">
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

          {visibleMessages.length === 0 && !deferredMessageSearch.trim() ? (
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
                      handleInputChange("Hi, I'd like to discuss the project requirements and timelines with you.");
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

      <div
        className={cn(
          "border-t border-border bg-card py-4 md:px-6 dark:border-white/[0.06]",
          mobileView ? "px-3" : "px-4",
        )}
      >
        {!chatUnlocked ? (
          <div className="mb-4 rounded-[18px] border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:border-[#5a3b0d] dark:bg-[#2f1e05] dark:text-[#f4d37c]">
            Chat will unlock after the first payment is completed.
          </div>
        ) : null}
        {selectedFile ? (
          <div className="mb-4 flex items-center gap-3 rounded-[22px] border border-border bg-muted/30 px-4 py-3 dark:border-white/[0.06] dark:bg-card">
            {filePreview ? (
              <img src={filePreview} alt="Preview" className="size-14 rounded-2xl object-cover" />
            ) : (
              <div className="flex size-14 items-center justify-center rounded-2xl bg-muted text-[var(--primary)] dark:bg-white/[0.04]">
                {selectedFileIsTiff ? (
                  <span className="text-[10px] font-bold tracking-[0.18em]">TIF</span>
                ) : (
                  <Paperclip className="size-5" />
                )}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground dark:text-white">{selectedFile.name}</p>
              <p className="text-xs text-muted-foreground">
                {selectedFileIsTiff ? "TIFF preview unavailable in browser" : formatFileSize(selectedFile.size)}
              </p>
            </div>
            <button
              type="button"
              onClick={clearFile}
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground transition hover:border-border/80 hover:text-foreground dark:border-white/10 dark:hover:border-white/20 dark:hover:text-white"
            >
              Remove
            </button>
          </div>
        ) : null}
        <div className={cn("flex items-center", mobileView ? "gap-1" : "gap-3")}>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={handleFileSelect}
            accept="image/*,.tif,.tiff,.pdf,.doc,.docx,.txt,.zip"
          />
          <Popover open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen}>
            <PopoverTrigger asChild>
              <ChatIconButton
                aria-label="Emoji picker"
                disabled={!chatUnlocked || sending || uploading}
                className={mobileView ? "size-7" : "size-9"}
              >
                <Smile className={mobileView ? "size-4.5" : "size-5"} />
              </ChatIconButton>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              side="top"
              sideOffset={12}
              className="w-[240px] rounded-[18px] border-border bg-popover p-3 text-foreground dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:text-white"
            >
              <div className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Insert emoji
              </div>
              <div className="grid grid-cols-6 gap-2">
                {CHAT_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      const input = composerInputRef.current;
                      const currentValue = messageInput || "";
                      const selectionStart = input?.selectionStart ?? currentValue.length;
                      const selectionEnd = input?.selectionEnd ?? currentValue.length;
                      const nextValue = `${currentValue.slice(0, selectionStart)}${emoji}${currentValue.slice(selectionEnd)}`;
                      handleInputChange(nextValue);
                      setEmojiPickerOpen(false);
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-lg transition hover:scale-110 hover:bg-muted dark:hover:bg-white/[0.06]"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          {!mobileView ? (
            <ChatIconButton
              aria-label="Attach file"
              onClick={() => fileInputRef.current?.click()}
              disabled={!chatUnlocked || sending || uploading}
              className="size-9 !text-muted-foreground"
            >
              <Paperclip className="size-5" />
            </ChatIconButton>
          ) : null}
          <div
            className={cn(
              "flex min-w-0 flex-1 items-center rounded-[22px] border border-border bg-card dark:border-white/[0.08]",
              mobileView ? "h-11 gap-1 px-2" : "h-12 gap-3 px-4",
            )}
          >
            {mobileView ? (
              <button
                type="button"
                aria-label="Attach file"
                onClick={() => fileInputRef.current?.click()}
                disabled={!chatUnlocked || sending || uploading}
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground dark:hover:bg-white/[0.03] dark:hover:text-white disabled:pointer-events-none disabled:opacity-50"
              >
                <Paperclip className="size-4.5" />
              </button>
            ) : null}
            <Input
              ref={composerInputRef}
              value={messageInput}
              onChange={(event) => handleInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={chatUnlocked ? "Type your message..." : "Chat unlocks after the first payment."}
              className={cn(
                "min-w-0 h-full flex-1 rounded-none border-0 bg-transparent px-0 text-[15px] text-foreground dark:text-white shadow-none placeholder:text-muted-foreground focus-visible:ring-0 dark:bg-transparent",
              )}
              disabled={!chatUnlocked || sending || uploading}
            />
          </div>
          <button
            type="button"
            onClick={() => {
              void handleSend();
            }}
            className={cn(
              "flex items-center justify-center rounded-full bg-[var(--primary)] text-white transition hover:bg-primary/80 disabled:cursor-not-allowed disabled:bg-[var(--primary)]/60",
              mobileView ? "size-11" : "size-12",
            )}
            disabled={!chatUnlocked || sending || uploading || (!messageInput.trim() && !selectedFile)}
          >
            {uploading ? (
              <Loader2 className={cn("animate-spin", mobileView ? "size-4.5" : "size-5")} />
            ) : (
              <SendHorizontal className={mobileView ? "size-4.5" : "size-5"} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
});

export default ChatArea;








