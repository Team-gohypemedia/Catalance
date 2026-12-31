import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import Search from "lucide-react/dist/esm/icons/search";
import Send from "lucide-react/dist/esm/icons/send";
import Phone from "lucide-react/dist/esm/icons/phone";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import TrendingUp from "lucide-react/dist/esm/icons/trending-up";
import User from "lucide-react/dist/esm/icons/user";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import CheckCheck from "lucide-react/dist/esm/icons/check-check";
import ShieldAlert from "lucide-react/dist/esm/icons/shield-alert";
import Hand from "lucide-react/dist/esm/icons/hand";
import Bot from "lucide-react/dist/esm/icons/bot";
import PanelRight from "lucide-react/dist/esm/icons/panel-right";
import Archive from "lucide-react/dist/esm/icons/archive";
import { toast } from "sonner";
import InboxLeadPanel from "./whatsapp-bot/InboxLeadPanel";

export default function AdminWhatsappInbox() {
  const { authFetch } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState([]);
  const [selectedPhone, setSelectedPhone] = useState(null);
  const selectedPhoneRef = useRef(null);

  useEffect(() => {
    selectedPhoneRef.current = selectedPhone;
  }, [selectedPhone]);

  const [messages, setMessages] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [replyText, setReplyText] = useState("");
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef(null);
  // The lead beside the chat (proposal and payment) and taking the chat over from the bot.
  const [lead, setLead] = useState(null);
  const [leadLoading, setLeadLoading] = useState(false);
  const [leadError, setLeadError] = useState("");
  const [showLead, setShowLead] = useState(false);
  const [takeoverBusy, setTakeoverBusy] = useState(false);
  // round 4 (B2): archived chats (hidden from the list and the numbers) are listed with the Archived filter.
  const [showArchived, setShowArchived] = useState(false);
  const showArchivedRef = useRef(false);

  const fetchConversations = async (silent = false) => {
    if (!silent) setLoadingConvs(true);
    try {
      const res = await authFetch(`/admin/whatsapp/conversations${showArchivedRef.current ? "?archived=1" : ""}`);
      const data = await res.json();
      if (data?.success) {
        setConversations(data.conversations || []);
        if (!selectedPhoneRef.current && data.conversations?.length > 0) {
          setSelectedPhone(data.conversations[0].phone);
          selectedPhoneRef.current = data.conversations[0].phone;
        }
      }
    } catch (err) {
      if (!silent) toast.error("Failed to load WhatsApp conversations");
    } finally {
      if (!silent) setLoadingConvs(false);
    }
  };

  useEffect(() => {
    fetchConversations();
    const interval = setInterval(() => {
      fetchConversations(true);
    }, 12000);
    return () => clearInterval(interval);
  }, []);


  const fetchMessages = async (phone) => {
    if (!phone) return;
    setLoadingMsgs(true);
    try {
      const res = await authFetch(`/admin/whatsapp/conversations/${phone}`);
      const data = await res.json();
      if (data?.success) {
        setMessages(data.messages || []);
      }
    } catch (err) {
      toast.error("Failed to load message thread");
    } finally {
      setLoadingMsgs(false);
    }
  };

  const fetchLead = async (phone) => {
    if (!phone) return;
    setLeadLoading(true);
    setLeadError("");
    try {
      const res = await authFetch(`/admin/whatsapp/conversations/${phone}/lead`);
      const data = await res.json().catch(() => null);
      if (phone !== selectedPhoneRef.current) return;
      if (!res.ok || !data?.success) throw new Error(data?.message || "Could not load the lead.");
      setLead(data.data || null);
    } catch (err) {
      if (phone === selectedPhoneRef.current) setLeadError(err.message || "Could not load the lead.");
    } finally {
      if (phone === selectedPhoneRef.current) setLeadLoading(false);
    }
  };

  useEffect(() => {
    if (selectedPhone) {
      fetchMessages(selectedPhone);
      setLead(null);
      fetchLead(selectedPhone);
    }
  }, [selectedPhone]);

  /** Take over: the bot sends nothing to this chat (either engine) until it is handed back. */
  const setTakeover = async (takeOver) => {
    if (!selectedPhone || takeoverBusy) return;
    setTakeoverBusy(true);
    try {
      const res = takeOver
        ? await authFetch("/admin/whatsapp/takeovers", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ phone: selectedPhone }),
          })
        : await authFetch(`/admin/whatsapp/takeovers/${selectedPhone}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.message || "Could not change who answers this chat.");
      toast.success(takeOver ? "You have taken over this chat. The bot stays quiet until you hand it back." : "Handed back. The bot answers from the client's next message.");
      await Promise.all([fetchConversations(true), fetchLead(selectedPhone)]);
    } catch (err) {
      toast.error(err.message || "Could not change who answers this chat.");
    } finally {
      setTakeoverBusy(false);
    }
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!selectedPhone || !replyText.trim()) return;

    setSending(true);
    try {
      const res = await authFetch("/admin/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toPhone: selectedPhone,
          message: replyText.trim()
        })
      });

      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to send message");
      }

      setReplyText("");
      toast.success("WhatsApp message sent!");

      if (data.message) {
        setMessages((prev) => [...prev, data.message]);
      } else {
        fetchMessages(selectedPhone);
      }
      fetchConversations(true);
    } catch (err) {
      toast.error(err.message || "Failed to send message");
    } finally {
      setSending(false);
    }
  };


  const clearSelection = () => {
    setSelectedPhone(null);
    selectedPhoneRef.current = null;
    setLead(null);
    setMessages([]);
  };

  const toggleArchived = () => {
    const next = !showArchivedRef.current;
    showArchivedRef.current = next;
    setShowArchived(next);
    setConversations([]);
    clearSelection();
    void fetchConversations();
  };

  /** After Archive / Restore the chat moves to the other list; after Reset the lead is gone. */
  const handleNumberChanged = (change = {}) => {
    if (typeof change.archived === "boolean") {
      clearSelection();
      void fetchConversations(true);
      return;
    }
    void fetchConversations(true);
    if (selectedPhoneRef.current) void fetchLead(selectedPhoneRef.current);
  };

  const filteredConversations = conversations.filter(
    (c) =>
      c.phone.includes(searchQuery) ||
      (c.senderName && c.senderName.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (c.lastMessage && c.lastMessage.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const selectedConv = conversations.find((c) => c.phone === selectedPhone);
  // The lead is reloaded for each chat (and after a take over), so it is the fresher of the two.
  const takenOver = (lead ? lead.takeover : selectedConv?.takenOver) || null;

  return (
    <AdminLayout>
      <div className="flex h-full flex-col gap-4 p-4 md:p-6">
        <AdminTopBar label="WhatsApp Inbox (+91 8882855425)" />

        {/* Header & Navigation Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-card p-4 rounded-xl border shadow-sm">
          <div>
            <h2 className="text-lg font-bold">WhatsApp Business Conversations</h2>
            <p className="text-xs text-muted-foreground">Manage customer queries & view notification analytics</p>
          </div>

          <div className="flex items-center gap-2 bg-muted/60 p-1 rounded-xl border shrink-0">
            <Button
              variant="default"
              size="sm"
              className="text-xs gap-1.5 h-8 font-semibold shadow-sm"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Conversations Inbox
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/admin/whatsapp-analytics")}
              className="text-xs gap-1.5 h-8 font-medium"
            >
              <TrendingUp className="h-3.5 w-3.5" />
              Analytics & Spend
            </Button>
          </div>
        </div>

        <div className="grid h-[calc(100vh-210px)] min-h-[550px] grid-cols-1 overflow-hidden rounded-xl border border-border bg-card shadow-sm md:grid-cols-12">
          
          {/* Left Panel: Conversation List */}
          <div className="flex flex-col border-b border-border md:col-span-4 xl:col-span-3 md:border-b-0 md:border-r min-h-0">
            <div className="flex items-center justify-between border-b p-3 shrink-0">
              <div className="flex items-center gap-2 font-semibold">
                <div className="flex size-8 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
                  <MessageSquare className="size-4" />
                </div>
                <span>{showArchived ? "Archived chats" : "Conversations"}</span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={() => fetchConversations()}
              >
                <RefreshCw className={`size-4 ${loadingConvs ? "animate-spin" : ""}`} />
              </Button>
            </div>

            {/* Search input */}
            <div className="flex items-center gap-2 p-3 shrink-0">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input
                  type="text"
                  placeholder="Search phone or message..."
                  className="pl-9 text-sm"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <Button
                variant={showArchived ? "secondary" : "outline"}
                size="sm"
                className="h-9 shrink-0 gap-1 text-xs"
                onClick={toggleArchived}
                title={showArchived ? "Back to the chat list" : "Archived chats: hidden from the list, the leads list and the funnel"}
              >
                <Archive className="size-3.5" />
                {showArchived ? "Back" : "Archived"}
              </Button>
            </div>

            {/* Conversation list stream */}
            <div className="flex-1 overflow-y-auto min-h-0">
              {loadingConvs && conversations.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-8 text-muted-foreground">
                  <Loader2 className="mb-2 size-6 animate-spin" />
                  <p className="text-sm">Loading chats...</p>
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
                  <MessageSquare className="mb-2 size-8 opacity-30" />
                  <p className="text-sm font-medium">{showArchived ? "No archived chats" : "No messages yet"}</p>
                  <p className="mt-1 text-xs">
                    {showArchived
                      ? "Archive a chat from the lead panel to hide it from the list and the numbers."
                      : "Messages sent to +91 8882855425 will appear here automatically."}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {filteredConversations.map((conv) => {
                    const isSelected = conv.phone === selectedPhone;
                    return (
                      <button
                        key={conv.phone}
                        onClick={() => {
                          setSelectedPhone(conv.phone);
                          selectedPhoneRef.current = conv.phone;
                        }}
                        className={`flex w-full items-start gap-3 p-3.5 text-left transition hover:bg-muted/50 ${
                          isSelected ? "bg-muted/80 font-medium" : ""
                        }`}
                      >
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 font-bold text-emerald-700">
                          {conv.senderName ? conv.senderName.charAt(0).toUpperCase() : <User className="size-5" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between">
                            <h4 className="truncate text-sm font-semibold">
                              {conv.senderName || `+${conv.phone}`}
                            </h4>
                            <span className="text-[10px] text-muted-foreground">
                              {new Date(conv.updatedAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit"
                              })}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground truncate">
                            +{conv.phone}
                          </p>
                          {conv.takenOver ? (
                            <Badge variant="outline" className="mt-1 gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-700">
                              <Hand className="size-3" />
                              Taken over by {conv.takenOver.byName}
                            </Badge>
                          ) : null}
                          <p className="mt-1 line-clamp-1 text-xs text-foreground/80">
                            {conv.direction === "OUTBOUND" ? "Outbound: " : ""}
                            {conv.lastMessage || "[Media/Attachment]"}
                          </p>
                        </div>
                        {conv.unreadCount > 0 && (
                          <Badge className="shrink-0 bg-emerald-600 px-1.5 text-[10px] font-bold text-white">
                            {conv.unreadCount}
                          </Badge>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Active Chat Room */}
          <div className="flex flex-col bg-muted/20 md:col-span-8 xl:col-span-6 min-h-0">
            {selectedConv ? (
              <>
                {/* Chat Header */}
                <div className="flex items-center justify-between border-b border-border bg-card p-3.5 shadow-sm shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="flex size-10 items-center justify-center rounded-full bg-emerald-500/10 font-bold text-emerald-700">
                      {selectedConv.senderName ? selectedConv.senderName.charAt(0).toUpperCase() : <User className="size-5" />}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold">
                        {selectedConv.senderName || `WhatsApp Contact`}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Phone className="size-3 text-emerald-600" />
                        <span>+{selectedConv.phone}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {takenOver ? (
                      <Badge variant="outline" className="gap-1 border-amber-500/40 bg-amber-500/10 text-xs text-amber-700" title={takenOver.at ? `Since ${new Date(takenOver.at).toLocaleString()}` : undefined}>
                        <Hand className="size-3" />
                        Taken over by {takenOver.byName}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-600">
                        <Bot className="size-3" />
                        Bot can reply
                      </Badge>
                    )}
                    {takenOver ? (
                      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setTakeover(false)} disabled={takeoverBusy}>
                        {takeoverBusy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Bot className="mr-1.5 size-3.5" />}
                        Hand back
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setTakeover(true)} disabled={takeoverBusy}>
                        {takeoverBusy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Hand className="mr-1.5 size-3.5" />}
                        Take over
                      </Button>
                    )}
                    <Button
                      size="icon"
                      variant={showLead ? "secondary" : "ghost"}
                      className="h-8 w-8 xl:hidden"
                      onClick={() => setShowLead((open) => !open)}
                      aria-label="Show the lead"
                    >
                      <PanelRight className="size-4" />
                    </Button>
                  </div>
                </div>

                {showLead ? (
                  <InboxLeadPanel
                    className="max-h-72 shrink-0 border-b xl:hidden"
                    lead={lead}
                    loading={leadLoading}
                    error={leadError}
                    onRefresh={() => fetchLead(selectedPhone)}
                    archived={showArchived}
                    onNumberChanged={handleNumberChanged}
                  />
                ) : null}

                {/* Messages Feed */}
                <div className="flex-1 overflow-y-auto min-h-0 p-4">
                  {loadingMsgs && messages.length === 0 ? (
                    <div className="flex h-full items-center justify-center p-8">
                      <Loader2 className="size-6 animate-spin text-muted-foreground" />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="flex h-64 flex-col items-center justify-center text-muted-foreground">
                      <p className="text-sm">No messages in this chat yet.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {messages.map((msg) => {
                        const isOutbound = msg.direction === "OUTBOUND";
                        const isAdminReply = msg.status === "ADMIN_SENT";

                        return (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${
                              isOutbound ? "items-end" : "items-start"
                            }`}
                          >
                            {/* AI / Admin Badge */}
                            {isOutbound && (
                              <span className="mb-1 text-[10px] font-medium text-muted-foreground flex items-center gap-1">
                                {isAdminReply ? "👤 Admin Reply" : "🤖 AI Bot Assistant"}
                              </span>
                            )}

                            <div
                              className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                                isOutbound
                                  ? isAdminReply
                                    ? "bg-emerald-700 text-white rounded-br-none"
                                    : "bg-emerald-600 text-white rounded-br-none"
                                  : "bg-card border border-border text-foreground rounded-bl-none"
                              }`}
                            >
                              <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                              <div
                                className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                                  isOutbound ? "text-emerald-100" : "text-muted-foreground"
                                }`}
                              >
                                <span>
                                  {new Date(msg.createdAt).toLocaleTimeString([], {
                                    hour: "2-digit",
                                    minute: "2-digit"
                                  })}
                                </span>
                                {isOutbound && <CheckCheck className="size-3" />}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                {/* Reply Form */}
                <form
                  onSubmit={handleSendReply}
                  className="flex items-center gap-2 border-t border-border bg-card p-3 shrink-0"
                >

                  <Input
                    type="text"
                    placeholder={takenOver ? `You are answering +${selectedPhone}: the bot is quiet...` : `Reply to +${selectedPhone}...`}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    disabled={sending}
                    className="flex-1 text-sm focus-visible:ring-emerald-500"
                  />
                  <Button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {sending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <>
                        <Send className="mr-1.5 size-4" />
                        Send
                      </>
                    )}
                  </Button>
                </form>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-muted-foreground">
                <div className="flex size-16 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 mb-3">
                  <MessageSquare className="size-8" />
                </div>
                <h3 className="text-base font-semibold">WhatsApp Business Inbox</h3>
                <p className="mt-1 max-w-sm text-xs">
                  Select a conversation from the left menu to view incoming messages or reply to clients directly on WhatsApp.
                </p>
              </div>
            )}
          </div>

          {/* Lead: the proposal and the payment of the selected chat */}
          <div className="hidden min-h-0 border-l border-border xl:col-span-3 xl:flex xl:flex-col">
            {selectedConv ? (
              <InboxLeadPanel
                className="flex-1"
                lead={lead}
                loading={leadLoading}
                error={leadError}
                onRefresh={() => fetchLead(selectedPhone)}
                archived={showArchived}
                onNumberChanged={handleNumberChanged}
              />
            ) : null}
          </div>

        </div>
      </div>
    </AdminLayout>
  );
}
