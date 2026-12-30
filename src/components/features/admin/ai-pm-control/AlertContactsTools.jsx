import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Send, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/shared/context/AuthContext";
import { TRAINING_API } from "./control-utils";

// WS-A: under Rules → Alert contacts. "Send test alert" sends one test alert to the default project
// manager and every team number and email of the rules on screen (unsaved edits included), through
// the same code as real alerts, and shows what happened per channel. Plus where the WhatsApp Sales
// Bot's own alerts are set.

export default function AlertContactsTools({ settings }) {
  const { authFetch } = useAuth();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const sendTest = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await authFetch(`${TRAINING_API}/alerts/test`, {
        method: "POST",
        body: JSON.stringify({
          settings: {
            alertDefaultPmId: settings?.alertDefaultPmId || "",
            alertTeamPhones: Array.isArray(settings?.alertTeamPhones) ? settings.alertTeamPhones : [],
            alertTeamEmails: Array.isArray(settings?.alertTeamEmails) ? settings.alertTeamEmails : [],
          },
        }),
        suppressToast: true,
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) throw new Error(json?.message || `The test alert could not be sent (${res.status}).`);
      setResult(json?.data || { results: [] });
      const results = Array.isArray(json?.data?.results) ? json.data.results : [];
      if (results.length && results.every((entry) => entry.ok)) toast.success("Test alert sent.");
      else if (results.some((entry) => entry.ok)) toast.warning("Some test alerts did not go out. See the results below.");
      else toast.error("The test alert did not reach anyone. See the results below.");
    } catch (error) {
      toast.error(error?.message || "The test alert could not be sent.");
    } finally {
      setBusy(false);
    }
  };

  const results = Array.isArray(result?.results) ? result.results : [];

  return (
    <div className="space-y-3 rounded-2xl border border-dashed p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-medium">Check that alerts arrive</p>
          <p className="text-sm text-muted-foreground">
            Sends one test alert to the default project manager and to every team number and email above, as they are on screen now.
          </p>
        </div>
        <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={sendTest} disabled={busy}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />}
          Send test alert
        </Button>
      </div>

      {result ? (
        <div className="space-y-1.5" aria-live="polite">
          {result.whatsappDryRun ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">WhatsApp is in test mode on this server, so WhatsApp messages are only logged, not sent.</p>
          ) : null}
          {results.length ? (
            <ul className="space-y-1">
              {results.map((entry, index) => (
                <li key={`${entry.channel}-${entry.to || index}`} className="flex items-start gap-2 text-sm">
                  {entry.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  )}
                  <span>{entry.text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing was sent.</p>
          )}
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        The WhatsApp Sales Bot has its own alerts (new leads, payments, talk to a human). Set them in{" "}
        <Link to="/admin/whatsapp-bot" className="font-medium text-primary hover:underline">
          Admin → WhatsApp Sales Bot
        </Link>
        , under alert routes.
      </p>
    </div>
  );
}
