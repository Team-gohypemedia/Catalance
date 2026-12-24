import { useState } from "react";
import { toast } from "sonner";
import Send from "lucide-react/dist/esm/icons/send";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import CircleX from "lucide-react/dist/esm/icons/circle-x";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/** Plain-words result of one channel of the test message. */
const explain = (delivery, result) => {
  const error = String(delivery?.error || "");
  if (delivery?.channel === "WHATSAPP") {
    if (delivery.ok && result.whatsappDryRun) {
      return { ok: false, text: "Not really sent: the server is in test mode (AI_PM_WHATSAPP_DRY_RUN=true), so WhatsApp messages are only written to the log." };
    }
    if (delivery.ok && delivery.mode === "template") {
      return {
        ok: true,
        text: `Sent to ${result.phone} as Catalance's notification message, because you haven't written to the business number in the last 24 hours (the same happens for experts). It should arrive within a minute.`,
      };
    }
    if (delivery.ok) return { ok: true, text: `Sent to ${result.phone} as a normal WhatsApp message (you wrote to the business number in the last 24 hours).` };
    if (error.includes("no_phone")) return { ok: false, text: "Your account has no phone number. Add it to your profile and try again." };
    if (error.includes("missing_config")) return { ok: false, text: "WhatsApp is not set up on this server (the WhatsApp settings are missing)." };
    return { ok: false, text: `Not sent: ${error || "unknown error"}` };
  }
  if (delivery?.ok) return { ok: true, text: `Sent to ${result.email}. Check the inbox and the spam folder.` };
  if (error.includes("no_email")) return { ok: false, text: "Your account has no email address." };
  return { ok: false, text: `Not sent (${error || "unknown error"}). Check the server's email settings.` };
};

const LABELS = { WHATSAPP: "WhatsApp", EMAIL: "Email" };

/**
 * "Send me a test message": the AI project manager's WhatsApp and email reach the signed-in admin or
 * project manager the same way they reach experts. Shows what happened on each channel.
 */
export const AiPmTestCard = ({ authFetch }) => {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState(null);

  const sendTest = async () => {
    if (sending) return;
    setSending(true);
    setFailure(null);
    try {
      const data = await aiPmApi.sendTestMessage(authFetch);
      setResult(data);
      toast.success("Test message sent. Check your phone and email.");
    } catch (error) {
      setResult(null);
      setFailure(error?.message || "Could not send the test message.");
      toast.error(error?.message || "Could not send the test message.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Send className="h-4 w-4 text-primary" />
          Test the messages
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Sends a test message to your own phone and email, the same way the AI sends tasks to experts. Nobody else
          gets it.
        </p>
        <Button className="h-9 rounded-full px-4 text-xs font-semibold" onClick={sendTest} disabled={sending}>
          <Send className="mr-1.5 h-3.5 w-3.5" />
          {sending ? "Sending..." : "Send me a test message"}
        </Button>
        {failure ? <p className="text-sm text-rose-600">{failure}</p> : null}
        {result ? (
          <div className="space-y-2">
            {(result.deliveries || []).map((delivery) => {
              const line = explain(delivery, result);
              return (
                <div key={delivery.channel} className="flex items-start gap-2 rounded-xl border border-border/60 bg-muted/20 p-3 text-sm">
                  {line.ok ? (
                    <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  )}
                  <p>
                    <span className="font-semibold text-foreground">{LABELS[delivery.channel] || delivery.channel}: </span>
                    <span className="text-muted-foreground">{line.text}</span>
                  </p>
                </div>
              );
            })}
            <p className="text-xs text-muted-foreground">
              Reply to the WhatsApp message, then send another test: it should now come as a normal WhatsApp message.
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
};

export default AiPmTestCard;
