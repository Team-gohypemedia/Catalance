import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_INPUT_DUE_DAYS } from "./sop-client-fields";

// WS-B2: what one SOP step needs from the client (logo, photos, page text, page access). When "Needs the
// client" is on, the AI PM asks the client for it directly with a date, reminds them, and tells a
// Catalance project manager only when it does not come. Saved with the SOP (sop-library.js fields
// needsClientInput, clientLabel, clientAsk, inputDueDays). Running projects pick up a change on their
// next morning run. Round 5 (P4): clientProvides, "The client provides it (no expert work)": the step goes
// only to the client and is done when it arrives (a step named "Get ... from the client" starts ticked).

const LABEL = "text-[10px] font-black uppercase tracking-widest text-slate-500";

export default function SopStepClientFields({ step, onChange }) {
  const on = step?.needsClientInput === true;
  return (
    <div className="space-y-2 border-t border-border/60 pt-2 md:col-span-4">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <Switch checked={on} onCheckedChange={(checked) => onChange({ needsClientInput: checked })} aria-label="Needs the client" />
        <span className="font-medium">Needs the client</span>
        <span className="text-xs text-muted-foreground">
          {on ? "The AI asks the client for this with a date, then reminds them." : "Turn on when the client must send something for this step."}
        </span>
      </label>
      {/* Every step: the short name the client reads instead of the team's step name. */}
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-1">
          <p className={LABEL}>Client label</p>
          <Input
            value={step.clientLabel || ""}
            maxLength={80}
            onChange={(e) => onChange({ clientLabel: e.target.value })}
            placeholder={on ? "Logo and photos" : "Sitemap (list of pages)"}
            className="h-9"
            aria-label="Client label"
          />
        </div>
        <p className="self-end pb-2 text-xs text-muted-foreground">
          The short name the client sees for this step in updates and approvals, for example &quot;Sitemap&quot; instead of
          &quot;Agree the sitemap with the client&quot;. Empty: the step name is used.
        </p>
      </div>
      {on ? (
        <>
          {/* Round 5 (P4): a collection step (getting the logo or photos IS the step) goes only to the client. */}
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <Checkbox
              checked={step.clientProvides === true}
              onCheckedChange={(checked) => onChange({ clientProvides: checked === true })}
              aria-label="The client provides it (no expert work)"
            />
            <span className="font-medium">The client provides it (no expert work)</span>
            <span className="text-xs text-muted-foreground">
              {step.clientProvides === true
                ? "Only the client gets this step. It is done when the client sends it, and the expert goes on with the next step."
                : "The expert works on this step once the client has sent it."}
            </span>
          </label>
          <div className="grid gap-2 md:grid-cols-[minmax(0,1.4fr)_120px]">
            <div className="space-y-1">
              <p className={LABEL}>What to ask the client</p>
              <Input
                value={step.clientAsk || ""}
                maxLength={300}
                onChange={(e) => onChange({ clientAsk: e.target.value })}
                placeholder="your logo and 5 to 10 photos of the shop"
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <p className={LABEL}>Days to send it</p>
              <Input
                type="number"
                min={1}
                max={10}
                value={step.inputDueDays ?? DEFAULT_INPUT_DUE_DAYS}
                onChange={(e) => onChange({ inputDueDays: e.target.value === "" ? "" : Number(e.target.value) })}
                className="h-9"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            The client reads: &quot;Please share {String(step.clientAsk || "").trim() || "your logo and 5 to 10 photos"} by Wednesday.&quot; Never
            ask for money, prices or passwords here.
          </p>
        </>
      ) : null}
    </div>
  );
}
