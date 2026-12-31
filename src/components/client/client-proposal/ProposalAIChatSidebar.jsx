import React, { useState, useEffect, useRef } from "react";
import { Sparkles, Send, X, Key, Bot, User } from "lucide-react/dist/esm/lucide-react";
import Loader from "@/components/common/Loader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import ReactMarkdown from "react-markdown";
import { toast } from "sonner";
import { cn } from "@/shared/lib/utils";
import { useAuth } from "@/shared/context/AuthContext";

const ProposalAIChatSidebar = ({
  open,
  onClose,
  editableProposalDraft,
  onDraftChange,
  onDynamicFieldChange,
  onDynamicSectionChange,
  projectId = null,
}) => {
  const { authFetch } = useAuth();
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const parseAndApplyProposalUpdates = (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText.trim());
      let changesMade = false;
      
      if (parsed.fields && onDynamicFieldChange) {
        Object.keys(parsed.fields).forEach((key) => {
          onDynamicFieldChange(key, String(parsed.fields[key]));
          changesMade = true;
        });
      }
      
      if (parsed.sections && onDynamicSectionChange) {
        parsed.sections.forEach((section) => {
          const textValue = (section.lines || []).join('\n') + (section.list && section.list.length > 0 ? (section.lines && section.lines.length > 0 ? '\n' : '') + section.list.map(i => '- ' + i).join('\n') : '');
          onDynamicSectionChange(section.title, textValue);
          changesMade = true;
        });
      }

      // Fallback for older flat field format if AI ignores structure
      if (!parsed.fields && !parsed.sections) {
         Object.keys(parsed).forEach((key) => {
           if (onDynamicFieldChange && (key === 'budget' || key === 'timeline' || key === 'launchTimeline' || key === 'clientName' || key === 'serviceType' || key === 'projectTitle')) {
              onDynamicFieldChange(key === 'timeline' ? 'launchTimeline' : key === 'title' ? 'projectTitle' : key, String(parsed[key]));
              changesMade = true;
           } else if (editableProposalDraft[key] !== undefined) {
              onDraftChange(key, String(parsed[key]));
              changesMade = true;
           }
         });
      }

      if (changesMade) {
        toast.success("Proposal updated based on your request.");
      }
    } catch (e) {
      console.error("Failed to parse the AI response", e);
      toast.error("Failed to apply updates. The AI gave an invalid response.");
    }
  };

  const handleSend = async () => {
    if (!inputValue.trim() || isLoading) return;

    const userMsg = { role: "user", content: inputValue.trim() };
    setMessages((prev) => [...prev, userMsg]);
    setInputValue("");
    setIsLoading(true);

    try {
      // The server holds the model key and instructions and records the AI usage.
      const response = await authFetch("/ai/proposal-editor-chat", {
        method: "POST",
        body: JSON.stringify({
          projectId: projectId || null,
          proposal: {
            fields: editableProposalDraft.fields || {},
            sections: editableProposalDraft.sections || [],
          },
          messages: [...messages, userMsg].map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.message || "The AI editor could not answer. Please try again.");
      }

      const aiContent = data?.data?.content || "";

      let jsonText = null;
      let displayMessage = aiContent;

      const jsonMatch = aiContent.match(/```(?:json)?\n([\s\S]*?)\n```/);
      if (jsonMatch) {
         jsonText = jsonMatch[1];
         // Remove the JSON block from the chat output
         displayMessage = aiContent.replace(/```(?:json)?\n[\s\S]*?\n```/, "").trim();
      } else {
         const fallbackMatch = aiContent.match(/\{[\s\S]*\}/);
         if (fallbackMatch) {
            try {
               JSON.parse(fallbackMatch[0]); 
               jsonText = fallbackMatch[0];
               displayMessage = aiContent.replace(fallbackMatch[0], "").trim();
            } catch (e) {}
         }
      }

      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: displayMessage || "I have updated the proposal accordingly." },
      ]);

      if (jsonText) {
          parseAndApplyProposalUpdates(jsonText);
      }

    } catch (error) {
      console.error("API Error:", error);
      toast.error(error.message || "An error occurred while communicating with the AI.");
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: `Error: ${error.message}` },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  if (!open) return null;

  return (
    <div className="absolute inset-y-0 right-0 z-50 flex w-full h-full max-h-full overflow-hidden flex-col border-l border-border dark:border-white/10 bg-background/95 backdrop-blur-xl lg:relative lg:w-[400px] shrink-0">
      <div className="flex h-[60px] items-center justify-between border-b border-border dark:border-white/10 px-5 shrink-0">
        <div className="flex items-center gap-2 text-foreground">
          <Sparkles className="h-5 w-5 text-primary" />
          <h3 className="font-semibold tracking-tight">Edit with AI</h3>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 rounded-full text-muted-foreground hover:bg-muted dark:hover:bg-white/10 dark:hover:text-white"
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <ScrollArea className="flex-1 min-h-0 px-4 py-6" ref={scrollRef}>
            <div className="space-y-6">
              {messages.length === 0 ? (
                <div className="text-center mt-10">
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-primary/10">
                    <Sparkles className="h-8 w-8 text-primary" />
                  </div>
                  <h4 className="text-sm font-semibold text-foreground mb-2">How can I help?</h4>
                  <p className="text-xs text-muted-foreground leading-relaxed max-w-[280px] mx-auto">
                    Try asking things like: &quot;Make the timeline 4 weeks shorter&quot; or &quot;Add a section about SEO to the deliverables.&quot;
                  </p>
                </div>
              ) : (
                messages.map((m, i) => (
                  <div
                    key={i}
                    className={cn(
                      "flex gap-3",
                      m.role === "user" ? "flex-row-reverse" : "flex-row"
                    )}
                  >
                    <div className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full mt-1",
                      m.role === "user" ? "bg-[#334155] text-white" : "bg-primary/20 text-primary"
                    )}>
                      {m.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                    </div>
                    <div
                      className={cn(
                        "rounded-2xl px-4 py-2.5 max-w-[80%] text-[13px] leading-relaxed",
                        m.role === "user" 
                          ? "bg-[#334155] text-white rounded-tr-sm" 
                          : "bg-muted border border-border text-foreground dark:bg-white/5 dark:border-white/10 dark:text-slate-200 rounded-tl-sm"
                      )}
                    >
                      <div className="prose prose-sm dark:prose-invert max-w-none">
                        <ReactMarkdown>
                          {m.content}
                        </ReactMarkdown>
                      </div>
                    </div>
                  </div>
                ))
              )}
              {isLoading && (
                <div className="flex gap-3 flex-row">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full mt-1 bg-primary/20 text-primary">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="flex items-center gap-2 rounded-2xl bg-muted border border-border text-foreground dark:bg-white/5 dark:border-white/10 dark:text-slate-200 px-4 py-2.5 rounded-tl-sm">
                    <Loader size="sm" />
                    <span className="text-[13px] text-muted-foreground">Thinking...</span>
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>

          <div className="border-t border-border dark:border-white/10 bg-muted/40 dark:bg-accent/30 p-4 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="relative flex items-end gap-2"
            >
              <Input
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Message AI..."
                className="pr-12 h-[44px] rounded-2xl border-border bg-card text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary/45 focus-visible:ring-primary/20 dark:border-white/10 dark:bg-background/80 dark:text-white"
                disabled={isLoading}
              />
              <Button
                type="submit"
                disabled={!inputValue.trim() || isLoading}
                size="icon"
                className="absolute right-1 bottom-1 h-[36px] w-[36px] rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
              </Button>
            </form>
            <p className="text-center text-[10px] text-muted-foreground mt-3 tracking-wide">
              AI CAN MAKE MISTAKES. REVIEW BEFORE SAVING.
            </p>
          </div>
    </div>
  );
};

export default ProposalAIChatSidebar;
